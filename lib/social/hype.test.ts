// Run: npm run social:test
import assert from "node:assert/strict";
import { test } from "node:test";

import { computeHype, DEFAULT_HYPE, type HypePhoto } from "./hype.ts";

const photo = (id: string, rank: number | null, eng: Partial<HypePhoto> = {}): HypePhoto => ({
  id,
  editorialRank: rank,
  publishedAt: 0,
  likes: 0,
  commenters: 0,
  downloaders: 0,
  viewers: 0,
  ...eng,
});

test("no activity keeps editorial order exactly", () => {
  const out = computeHype([photo("c", 3), photo("a", 1), photo("b", 2), photo("u", null)], 0);
  assert.deepEqual(out.map((s) => s.id), ["a", "b", "u", "c"]);
  assert.ok(out.every((s) => s.alpha === 0 && s.g === 0));
  assert.equal(out[0].e, 100);
  assert.equal(out.find((s) => s.id === "u")!.e, 50);
});

test("engagement has no effect until participants arrive", () => {
  const out = computeHype([photo("a", 1), photo("b", 2, { likes: 50 })], 0);
  assert.deepEqual(out.map((s) => s.id), ["a", "b"]);
});

test("thirty participants hands engagement 85% of the weight", () => {
  const out = computeHype([photo("a", 1), photo("b", 2, { likes: 10 })], 30);
  assert.equal(out[0].alpha, 0.85);
  assert.equal(out[0].id, "b");
  // b: E=0, G=100 → 85. a: E=100, G=0 → 15.
  assert.ok(Math.abs(out[0].h - 85) < 1e-9);
  assert.ok(Math.abs(out[1].h - 15) < 1e-9);
});

test("transition is linear and capped", () => {
  assert.equal(computeHype([photo("a", 1)], 15)[0].alpha, 0.425);
  assert.equal(computeHype([photo("a", 1)], 300)[0].alpha, 0.85);
  assert.equal(computeHype([photo("a", 1)], -4)[0].alpha, 0);
});

test("views alone are weighted lightly", () => {
  const out = computeHype([photo("a", 1, { viewers: 20 }), photo("b", 2, { likes: 1 })], 30);
  assert.equal(out.find((s) => s.id === "a")!.r, 2);
  assert.equal(out.find((s) => s.id === "b")!.r, 5);
  assert.equal(out[0].id, "b");
});

test("ties break by editorial rank, then publication, then id", () => {
  const out = computeHype(
    [photo("z", null, { publishedAt: 5 }), photo("y", null, { publishedAt: 1 }), photo("x", null, { publishedAt: 1 })],
    0,
  );
  assert.deepEqual(out.map((s) => s.id), ["x", "y", "z"]);
});

test("weights come from config", () => {
  const cfg = { ...DEFAULT_HYPE, weights: { like: 0, comment: 10, download: 0, view: 0 } };
  const out = computeHype([photo("a", 1, { likes: 9 }), photo("b", 2, { commenters: 1 })], 30, cfg);
  assert.equal(out[0].id, "b");
});
