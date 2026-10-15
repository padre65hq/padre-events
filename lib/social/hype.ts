/**
 * Hype Index — the launch formula from the brief, as a pure function.
 *
 *   R = wL·L + wC·C + wD·D + wV·V          raw engagement (distinct actors)
 *   E = editorial percentile, 0–100        unranked photos sit at 50
 *   G = 100 · ln(1+R) / ln(1+max R)        0 when nobody has engaged
 *   α = maxAlpha · min(1, U / fullAt)      U = distinct eligible participants
 *   H = (1−α)·E + α·G
 *
 * Ordering: H desc, then editorial rank, then publication time, then id —
 * fully deterministic. Views alone cannot move α, because U counts only
 * people who liked, commented or requested an original.
 *
 * No server imports, so it is tested directly (hype.test.ts).
 */

export type HypeConfig = {
  weights: { like: number; comment: number; download: number; view: number };
  fullAt: number;
  maxAlpha: number;
};

export const DEFAULT_HYPE: HypeConfig = {
  weights: { like: 5, comment: 3, download: 2, view: 0.1 },
  fullAt: 30,
  maxAlpha: 0.85,
};

export type HypePhoto = {
  id: string;
  editorialRank: number | null;
  publishedAt: number;
  likes: number;
  commenters: number;
  downloaders: number;
  viewers: number;
};

export type HypeScore = {
  id: string;
  e: number;
  r: number;
  g: number;
  alpha: number;
  h: number;
  rank: number;
};

export function editorialScores(photos: Pick<HypePhoto, "id" | "editorialRank" | "publishedAt">[]): Map<string, number> {
  const ranked = photos
    .filter((p) => p.editorialRank != null)
    .sort((a, b) => a.editorialRank! - b.editorialRank! || a.publishedAt - b.publishedAt || a.id.localeCompare(b.id));
  const out = new Map<string, number>();
  const n = ranked.length;
  ranked.forEach((p, i) => out.set(p.id, n === 1 ? 100 : (100 * (n - 1 - i)) / (n - 1)));
  for (const p of photos) if (!out.has(p.id)) out.set(p.id, 50);
  return out;
}

export function computeHype(photos: HypePhoto[], participants: number, cfg: HypeConfig = DEFAULT_HYPE): HypeScore[] {
  const w = cfg.weights;
  const e = editorialScores(photos);
  const raw = new Map(
    photos.map((p) => [p.id, w.like * p.likes + w.comment * p.commenters + w.download * p.downloaders + w.view * p.viewers]),
  );
  const maxR = Math.max(0, ...raw.values());
  const alpha = cfg.fullAt > 0 ? cfg.maxAlpha * Math.min(1, Math.max(0, participants) / cfg.fullAt) : cfg.maxAlpha;

  const scored = photos.map((p) => {
    const r = raw.get(p.id)!;
    const g = maxR > 0 ? (100 * Math.log1p(r)) / Math.log1p(maxR) : 0;
    const ep = e.get(p.id)!;
    return { p, e: ep, r, g, alpha, h: (1 - alpha) * ep + alpha * g };
  });

  scored.sort(
    (a, b) =>
      b.h - a.h ||
      (a.p.editorialRank ?? Number.MAX_SAFE_INTEGER) - (b.p.editorialRank ?? Number.MAX_SAFE_INTEGER) ||
      a.p.publishedAt - b.p.publishedAt ||
      a.p.id.localeCompare(b.p.id),
  );

  return scored.map((s, i) => ({ id: s.p.id, e: s.e, r: s.r, g: s.g, alpha: s.alpha, h: s.h, rank: i + 1 }));
}
