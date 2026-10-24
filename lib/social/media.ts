import "server-only";

import type { Db } from "./db";
import { keys, storage } from "./storage";

/**
 * Image validation and derivatives.
 *
 * Files are identified by their bytes, never their name or declared type.
 * Derivatives are built with sharp (libvips): EXIF orientation is applied,
 * colour converted to sRGB, and all metadata — GPS included — is dropped,
 * because sharp writes none unless asked. The original is stored untouched
 * and can still carry its camera metadata; it is what "full quality" means.
 *
 * HEIC: the sharp build that ships on Vercel decodes AVIF but not HEIC
 * (HEVC is patent-encumbered and left out). HEIC therefore needs a separate
 * conversion path; until it exists, a HEIC file fails processing with that
 * reason rather than being silently dropped. See docs/social/ARCHITECTURE.md.
 */

export type Kind = "jpeg" | "png" | "webp" | "heic";

export const LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  maxPixels: 80_000_000, // ~ a 12,000 × 6,700 panorama; beyond that is refused
  maxEdge: 16_000,
  minEdge: 200,
};

export const MIME: Record<Kind, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
};

export const EXT: Record<Kind, string> = { jpeg: "jpg", png: "png", webp: "webp", heic: "heic" };

export function sniff(b: Uint8Array): Kind | null {
  if (b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a) return "png";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (ascii(4, 8) === "ftyp" && ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"].includes(ascii(8, 12))) {
    return "heic";
  }
  return null;
}

export class MediaError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export type Built = {
  width: number;
  height: number;
  preview: { bytes: Uint8Array; width: number; height: number; type: string; ext: string };
  thumb: { bytes: Uint8Array; width: number; height: number; type: string; ext: string };
};

const THUMB_WIDTH = 640;
const PREVIEW_EDGE = 2048;

export async function buildDerivatives(input: Uint8Array): Promise<Built> {
  const kind = sniff(input);
  if (!kind) throw new MediaError("unsupported_type", "Not a JPEG, PNG, WebP or HEIC image.");
  if (input.byteLength > LIMITS.maxBytes) throw new MediaError("too_large", "File is larger than the limit.");

  const { default: sharp } = await import("sharp");
  const base =
    kind === "heic"
      ? await heicSource(input, sharp)
      : () => sharp(input, { limitInputPixels: LIMITS.maxPixels, failOn: "error", animated: false });

  let meta;
  try {
    meta = await base().metadata();
  } catch {
    throw new MediaError("malformed", "The image could not be read.");
  }
  if (!meta.width || !meta.height) throw new MediaError("malformed", "The image has no dimensions.");
  // Orientations 5–8 swap width and height.
  const swap = (meta.orientation ?? 1) >= 5;
  const width = swap ? meta.height : meta.width;
  const height = swap ? meta.width : meta.height;
  if (Math.max(width, height) > LIMITS.maxEdge || Math.min(width, height) < LIMITS.minEdge) {
    throw new MediaError("bad_dimensions", "Image dimensions are outside the allowed range.");
  }

  const render = async (resize: { width?: number; height?: number }, quality: number) => {
    const { data, info } = await base()
      .rotate()
      .resize({ ...resize, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .webp({ quality, effort: 4, smartSubsample: true })
      .toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), width: info.width, height: info.height, type: "image/webp", ext: "webp" };
  };

  try {
    let thumb = await render({ width: THUMB_WIDTH }, 72);
    if (thumb.bytes.byteLength > 110_000) thumb = await render({ width: THUMB_WIDTH }, 58);

    const edge = width >= height ? { width: PREVIEW_EDGE } : { height: PREVIEW_EDGE };
    let preview = await render(edge, 82);
    if (preview.bytes.byteLength > 850_000) preview = await render(edge, 72);
    if (preview.bytes.byteLength > 850_000) {
      preview = await render(width >= height ? { width: 1600 } : { height: 1600 }, 70);
    }
    return { width, height, preview, thumb };
  } catch (err) {
    if (err instanceof MediaError) throw err;
    throw new MediaError("decode_failed", "The image could not be processed.");
  }
}

/**
 * HEIC: decoded with libheif compiled to WebAssembly (heic-decode, pinned to
 * libheif-js 1.19.8), which applies the file's own rotation. The size is read
 * from the header first, so an oversized image is refused before any pixels
 * are decoded. Pixels come out as plain RGBA: the wide-gamut (Display P3)
 * profile iPhones attach is not carried over, so previews can look slightly
 * less saturated than the original. The original file itself is untouched.
 */
async function heicSource(input: Uint8Array, sharp: (typeof import("sharp"))["default"]) {
  const { default: decode } = await import("heic-decode");
  let images;
  try {
    images = await decode.all({ buffer: input });
  } catch {
    throw new MediaError("malformed", "The HEIC file could not be read.");
  }
  const primary = images[0];
  let pixels;
  try {
    if (!primary) throw new MediaError("malformed", "The HEIC file has no image in it.");
    if (primary.width * primary.height > LIMITS.maxPixels) throw new MediaError("bad_dimensions", "Image is too large.");
    pixels = await primary.decode();
  } catch (err) {
    if (err instanceof MediaError) throw err;
    throw new MediaError("decode_failed", "The HEIC file could not be decoded.");
  } finally {
    // The decoder lives in WebAssembly memory, which is not garbage-collected.
    images.dispose();
  }
  const raw = Buffer.from(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  return () => sharp(raw, { raw: { width: primary.width, height: primary.height, channels: 4 }, limitInputPixels: LIMITS.maxPixels });
}

/**
 * Stores an original and its derivatives and records them. Used by the seed
 * and the official-photo importer now, and by the upload pipeline in stage 3.
 */
export async function storePhotoMedia(d: Db, photoId: string, original: Uint8Array, keyId = photoId) {
  const kind = sniff(original);
  if (!kind) throw new MediaError("unsupported_type", "Not a supported image.");
  const built = await buildDerivatives(original);
  const s = await storage();
  const variants = [
    { v: "original", key: keys.original(keyId, EXT[kind]), bytes: original, type: MIME[kind], w: built.width, h: built.height },
    { v: "preview", key: keys.preview(keyId, built.preview.ext), bytes: built.preview.bytes, type: built.preview.type, w: built.preview.width, h: built.preview.height },
    { v: "thumb", key: keys.thumb(keyId, built.thumb.ext), bytes: built.thumb.bytes, type: built.thumb.type, w: built.thumb.width, h: built.thumb.height },
  ] as const;
  for (const x of variants) await s.put(x.key, x.bytes, x.type);
  for (const x of variants) {
    await d.query(
      `insert into social.media_variants (photo_id, variant, object_key, content_type, bytes, width, height)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (photo_id, variant) do update set object_key = excluded.object_key,
         content_type = excluded.content_type, bytes = excluded.bytes, width = excluded.width, height = excluded.height`,
      [photoId, x.v, x.key, x.type, x.bytes.byteLength, x.w, x.h],
    );
  }
  await d.query(
    `update social.photos set width = $2, height = $3, processing = 'ready', updated_at = now() where id = $1`,
    [photoId, built.width, built.height],
  );
  return built;
}

/**
 * The original turned a quarter turn (90 clockwise, -90 anticlockwise), for
 * photos that arrive sideways. The file is re-encoded at high quality in its
 * own format (HEIC becomes JPEG, which sharp can write), its EXIF rotation is
 * applied first, and only the colour profile is kept: no camera metadata.
 */
export async function rotateOriginal(input: Uint8Array, degrees: 90 | -90): Promise<Uint8Array> {
  const kind = sniff(input);
  if (!kind) throw new MediaError("unsupported_type", "Not a supported image.");
  const { default: sharp } = await import("sharp");
  // HEIC pixels arrive already upright from libheif; others apply EXIF first.
  const turned = (
    kind === "heic"
      ? (await heicSource(input, sharp))()
      : sharp(input, { limitInputPixels: LIMITS.maxPixels, failOn: "error", animated: false }).keepIccProfile().autoOrient()
  ).rotate(degrees);
  const out =
    kind === "png"
      ? turned.png()
      : kind === "webp"
        ? turned.webp({ quality: 95 })
        : turned.jpeg({ quality: 95, mozjpeg: true, chromaSubsampling: "4:4:4" });
  return new Uint8Array(await out.toBuffer());
}

/**
 * The JPEG handed to the phone's share sheet (Instagram, Save Image) and to
 * "Save image". JPEG because every share target and the Photos app accept
 * it; WebP and HEIC are not reliably accepted. Made from the preview the
 * first time it's asked for, then stored and reused. No metadata, sRGB.
 */
export async function shareJpeg(d: Db, photoId: string): Promise<Uint8Array> {
  const s = await storage();
  const [have] = await d.query<{ object_key: string }>(
    `select object_key from social.media_variants where photo_id = $1 and variant = 'share'`,
    [photoId],
  );
  if (have) {
    try {
      return await s.get(have.object_key);
    } catch {
      // Missing from storage: fall through and make it again.
    }
  }
  const [preview] = await d.query<{ object_key: string }>(
    `select object_key from social.media_variants where photo_id = $1 and variant = 'preview'`,
    [photoId],
  );
  if (!preview) throw new MediaError("no_preview", "This photo has no preview yet.");
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(await s.get(preview.object_key))
    .toColourspace("srgb")
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const bytes = new Uint8Array(data);
  const key = `shares/${photoId}.jpg`;
  await s.put(key, bytes, "image/jpeg");
  await d.query(
    `insert into social.media_variants (photo_id, variant, object_key, content_type, bytes, width, height)
     values ($1, 'share', $2, 'image/jpeg', $3, $4, $5)
     on conflict (photo_id, variant) do update set object_key = excluded.object_key, bytes = excluded.bytes`,
    [photoId, key, bytes.byteLength, info.width, info.height],
  );
  return bytes;
}
