import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { LIMITS, MediaError, sniff, storePhotoMedia } from "./media";
import { randomId } from "./secrets";
import { audit } from "./session";
import { keys, storage } from "./storage";

/**
 * Upload pipeline.
 *
 *   1. authorise  The server checks each file's name, type and size, creates a
 *                 draft photo and a job, and returns a 15-minute signed URL to
 *                 a private staging key. Asking twice for the same file (same
 *                 client id) returns the same job, so a retry never duplicates.
 *   2. PUT        The browser sends the bytes straight to storage. Image bytes
 *                 never pass through our server on the way in.
 *   3. finalise   The server confirms the object arrived at the declared size,
 *                 reads it, checks its real type from its bytes, builds the
 *                 derivatives, stores them and deletes the staged copy. The job
 *                 row is claimed atomically, so two calls can't process twice,
 *                 and a failure leaves a reason and can simply be retried.
 *
 * Nothing becomes visible to guests here: an uploaded photo is a draft until
 * an admin publishes it.
 */

export const MAX_BATCH = 200;
const ACCEPT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heic",
};

export type FileIn = { clientId: string; name: string; size: number; type: string };

function quotaBytes() {
  const gb = Number(process.env.SOCIAL_STORAGE_QUOTA_GB ?? 8);
  return (Number.isFinite(gb) && gb > 0 ? gb : 8) * 1024 ** 3;
}

/** Stored media plus anything authorised but not yet finished, so abandoned uploads count too. */
export async function storageUsed(d: Db): Promise<number> {
  const [row] = await d.query<{ n: string }>(
    `select (coalesce((select sum(bytes) from social.media_variants), 0)
           + coalesce((select sum(declared_bytes) from social.upload_jobs where state in ('authorised', 'uploaded', 'processing')), 0))::text as n`,
  );
  return Number(row.n);
}

/**
 * Who is uploading. Admin uploads are official photos and land as drafts.
 * Guest uploads land as "waiting for approval": only the guest and admins can
 * see them until an admin publishes them.
 */
export type Uploader = { kind: "admin"; id: string } | { kind: "guest"; id: string };

export const GUEST_BATCH = 20;
const GUEST_PER_DAY = 60;

export async function authorise(d: Db, who: Uploader, files: FileIn[]) {
  if (!files.length) throw new HttpError(400, "none", "Choose some photos first.");
  const batch = who.kind === "guest" ? GUEST_BATCH : MAX_BATCH;
  if (files.length > batch) throw new HttpError(400, "too_many", `Upload up to ${batch} photos at a time.`);

  if (who.kind === "guest") {
    const [{ n }] = await d.query<{ n: number }>(
      `select count(*)::int as n from social.photos where uploader_guest_id = $1 and created_at > now() - interval '24 hours'`,
      [who.id],
    );
    if (n + files.length > GUEST_PER_DAY) {
      throw new HttpError(429, "daily_limit", `You can upload up to ${GUEST_PER_DAY} photos a day. Try again tomorrow.`);
    }
  }

  const used = await storageUsed(d);
  const incoming = files.reduce((n, f) => n + f.size, 0);
  if (used + incoming > quotaBytes()) {
    throw new HttpError(507, "quota", "The storage limit has been reached. Delete some photos or raise the limit before uploading more.");
  }

  const s = await storage();
  const out = [];
  for (const f of files) {
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    const type = ACCEPT[ext];
    if (!type) {
      out.push({ clientId: f.clientId, error: "Only JPEG, PNG, WebP and HEIC photos can be uploaded." });
      continue;
    }
    if (f.size <= 0 || f.size > LIMITS.maxBytes) {
      out.push({ clientId: f.clientId, error: `Photos can be up to ${LIMITS.maxBytes / 1024 / 1024} MB.` });
      continue;
    }
    const idem = `${who.kind}:${who.id}:${f.clientId}`;
    const [existing] = await d.query<{ id: string; photo_id: string; staged_key: string; declared_type: string; state: string }>(
      `select id, photo_id, staged_key, declared_type, state from social.upload_jobs where idempotency_key = $1`,
      [idem],
    );
    if (existing) {
      out.push({
        clientId: f.clientId,
        jobId: existing.id,
        photoId: existing.photo_id,
        state: existing.state,
        url: existing.state === "authorised" ? await s.signedPut(existing.staged_key, existing.declared_type, f.size) : null,
        contentType: existing.declared_type,
      });
      continue;
    }
    const photoId = randomId();
    const jobId = randomId();
    const staged = keys.staged(jobId);
    await d.tx(async (t) => {
      await t.query(
        `insert into social.photos (id, kind, status, processing, uploader_admin_id, uploader_guest_id, original_filename)
         values ($1, $2, 'uploading', 'waiting', $3, $4, $5)`,
        [
          photoId,
          who.kind === "admin" ? "official" : "guest",
          who.kind === "admin" ? who.id : null,
          who.kind === "guest" ? who.id : null,
          f.name.slice(0, 200),
        ],
      );
      await t.query(
        `insert into social.upload_jobs (id, photo_id, idempotency_key, staged_key, declared_type, declared_bytes)
         values ($1, $2, $3, $4, $5, $6)`,
        [jobId, photoId, idem, staged, type, f.size],
      );
    });
    out.push({ clientId: f.clientId, jobId, photoId, state: "authorised", url: await s.signedPut(staged, type, f.size), contentType: type });
  }
  return out;
}

type JobRow = {
  id: string;
  photo_id: string;
  staged_key: string;
  declared_bytes: string;
  state: string;
  last_error: string | null;
};

/** A guest may only touch their own uploads; admins may touch any. */
async function jobFor(d: Db, jobId: string, guestId: string | null) {
  const [job] = await d.query<JobRow>(
    `select j.id, j.photo_id, j.staged_key, j.declared_bytes, j.state, j.last_error
       from social.upload_jobs j join social.photos p on p.id = j.photo_id
      where j.id = $1 and ($2::uuid is null or p.uploader_guest_id = $2::uuid)`,
    [jobId, guestId],
  );
  return job ?? null;
}

export async function finalise(d: Db, jobId: string, guestId: string | null = null) {
  const job = await jobFor(d, jobId, guestId);
  if (!job) throw new HttpError(404, "not_found", "Upload not found.");
  if (job.state === "done") return { state: "done" as const, photoId: job.photo_id };
  if (job.state === "cancelled") throw new HttpError(410, "cancelled", "This upload was cancelled.");

  // Claim it. A second caller (a retry, a double click) finds nothing to claim.
  const claimed = await d.query(
    `update social.upload_jobs set state = 'processing', attempts = attempts + 1, locked_until = now() + interval '4 minutes',
       updated_at = now()
     where id = $1 and (state in ('authorised', 'uploaded', 'failed') or (state = 'processing' and locked_until < now()))
     returning id`,
    [jobId],
  );
  if (!claimed.length) return { state: "processing" as const, photoId: job.photo_id };
  await d.query(`update social.photos set processing = 'processing', updated_at = now() where id = $1`, [job.photo_id]);

  const s = await storage();
  try {
    const head = await s.head(job.staged_key);
    if (!head) throw new MediaError("not_uploaded", "The file didn’t arrive. Try uploading it again.");
    if (head.size !== Number(job.declared_bytes)) {
      throw new MediaError("size_mismatch", "The file that arrived isn’t the size expected. Try uploading it again.");
    }
    if (head.size > LIMITS.maxBytes) throw new MediaError("too_large", "File is larger than the limit.");
    const bytes = await s.get(job.staged_key);
    if (!sniff(bytes)) throw new MediaError("unsupported_type", "That file isn’t a JPEG, PNG, WebP or HEIC photo.");

    await storePhotoMedia(d, job.photo_id, bytes);
    await d.tx(async (t) => {
      await t.query(`update social.photos set status = 'pending_review', updated_at = now() where id = $1 and status = 'uploading'`, [
        job.photo_id,
      ]);
      await t.query(`update social.upload_jobs set state = 'done', last_error = null, locked_until = null, updated_at = now() where id = $1`, [
        jobId,
      ]);
    });
    await s.remove(job.staged_key).catch(() => {});
    return { state: "done" as const, photoId: job.photo_id };
  } catch (err) {
    const message = err instanceof MediaError ? err.message : "Processing failed. Try again.";
    if (!(err instanceof MediaError)) console.error("[social] processing", err instanceof Error ? err.message : "unknown");
    await d.query(`update social.upload_jobs set state = 'failed', last_error = $2, locked_until = null, updated_at = now() where id = $1`, [
      jobId,
      message,
    ]);
    await d.query(`update social.photos set processing = 'failed', updated_at = now() where id = $1`, [job.photo_id]);
    throw new HttpError(422, err instanceof MediaError ? err.code : "processing_failed", message);
  }
}

/** Abandons an upload that hasn't finished. Finished photos are deleted from the Photos page instead. */
export async function cancel(d: Db, jobId: string, guestId: string | null = null) {
  const job = await jobFor(d, jobId, guestId);
  if (!job) return;
  if (job.state === "done") throw new HttpError(409, "done", "This photo has already been uploaded. Delete it from Photos instead.");
  await (await storage()).remove(job.staged_key).catch(() => {});
  await d.query(`delete from social.photos where id = $1 and status = 'uploading'`, [job.photo_id]);
}

/**
 * Cleanup for uploads that were started and never finished (a closed tab, a
 * lost connection): removes their staged objects and draft rows. Run from
 * the Photos page; there is no always-on scheduler on this plan.
 */
export async function cleanupAbandoned(d: Db, adminId: string, olderThanHours = 6) {
  const jobs = await d.query<{ id: string; photo_id: string; staged_key: string }>(
    `select j.id, j.photo_id, j.staged_key from social.upload_jobs j join social.photos p on p.id = j.photo_id
      where j.state in ('authorised', 'uploaded', 'failed', 'processing') and p.status = 'uploading'
        and j.updated_at < now() - make_interval(hours => $1::int)`,
    [olderThanHours],
  );
  const s = await storage();
  for (const j of jobs) {
    await s.remove(j.staged_key).catch(() => {});
    await d.query(`delete from social.photos where id = $1`, [j.photo_id]);
  }
  await audit(d, adminId, "uploads_cleaned", "photo", null, { count: jobs.length });
  return jobs.length;
}

// ---------------------------------------------------------------------------
// A guest's own uploads
// ---------------------------------------------------------------------------

export type MyUpload = {
  id: string;
  filename: string | null;
  state: "uploading" | "processing" | "pending" | "published" | "rejected" | "failed";
  reason: string | null;
  error: string | null;
  thumb: string | null;
  createdAt: string;
};

/** Everything this guest has uploaded, in any state. Their own photos only. */
export async function myUploads(d: Db, guestId: string): Promise<MyUpload[]> {
  const rows = await d.query<{
    id: string;
    original_filename: string | null;
    status: string;
    processing: string;
    reject_reason: string | null;
    last_error: string | null;
    thumb_key: string | null;
    created_at: string;
  }>(
    `select p.id, p.original_filename, p.status, p.processing, p.reject_reason, j.last_error, v.object_key as thumb_key, p.created_at
       from social.photos p
       left join social.upload_jobs j on j.photo_id = p.id
       left join social.media_variants v on v.photo_id = p.id and v.variant = 'thumb'
      where p.uploader_guest_id = $1 and p.status not in ('deleted', 'withdrawn')
      order by p.created_at desc limit 200`,
    [guestId],
  );
  const s = await storage();
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      filename: r.original_filename,
      state:
        r.processing === "failed"
          ? ("failed" as const)
          : r.status === "uploading"
            ? r.processing === "processing"
              ? ("processing" as const)
              : ("uploading" as const)
            : r.status === "published"
              ? ("published" as const)
              : r.status === "rejected"
                ? ("rejected" as const)
                : ("pending" as const),
      reason: r.status === "rejected" ? r.reject_reason : null,
      error: r.processing === "failed" ? r.last_error : null,
      thumb: r.thumb_key ? await s.signedGet(r.thumb_key) : null,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  );
}

/**
 * A guest withdraws a photo that hasn't been published (waiting, rejected or
 * failed). Every stored copy is deleted. A published photo can't be pulled
 * back this way: they ask an admin, as the brief requires.
 */
export async function withdraw(d: Db, guestId: string, photoId: string) {
  const [p] = await d.query<{ status: string }>(`select status from social.photos where id = $1 and uploader_guest_id = $2`, [photoId, guestId]);
  if (!p) throw new HttpError(404, "not_found", "Photo not found.");
  if (p.status === "published") {
    throw new HttpError(409, "published", "This photo is already published. Ask an admin to take it down.");
  }
  const s = await storage();
  const variants = await d.query<{ object_key: string }>(`select object_key from social.media_variants where photo_id = $1`, [photoId]);
  const jobs = await d.query<{ staged_key: string }>(`select staged_key from social.upload_jobs where photo_id = $1`, [photoId]);
  for (const k of [...variants.map((v) => v.object_key), ...jobs.map((j) => j.staged_key)]) await s.remove(k).catch(() => {});
  await d.query(`delete from social.photos where id = $1`, [photoId]);
}
