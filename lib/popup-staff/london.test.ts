import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, isYmd, londonDate, nextLondonDay } from "./london.ts";

test("London date, not UTC: 23:30 UTC in summer is already the next day in London", () => {
  assert.equal(londonDate(new Date("2026-07-14T23:30:00Z")), "2026-07-15");
  assert.equal(nextLondonDay(new Date("2026-07-14T23:30:00Z")), "2026-07-16");
});

test("winter: London is UTC", () => {
  assert.equal(londonDate(new Date("2026-11-17T23:30:00Z")), "2026-11-17");
  assert.equal(nextLondonDay(new Date("2026-11-17T23:30:00Z")), "2026-11-18");
});

test("across the clocks going back (25-hour day, 25 Oct 2026)", () => {
  // 00:30 BST on the 25th = 23:30 UTC on the 24th
  assert.equal(nextLondonDay(new Date("2026-10-24T23:30:00Z")), "2026-10-26");
  // 23:30 GMT on the 25th
  assert.equal(nextLondonDay(new Date("2026-10-25T23:30:00Z")), "2026-10-26");
});

test("across the clocks going forward (23-hour day, 29 Mar 2026)", () => {
  assert.equal(nextLondonDay(new Date("2026-03-28T23:30:00Z")), "2026-03-29");
  assert.equal(nextLondonDay(new Date("2026-03-29T22:30:00Z")), "2026-03-30");
});

test("month and year ends, validation", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.ok(isYmd("2026-11-18"));
  assert.ok(!isYmd("2026-02-30"));
  assert.ok(!isYmd("18/11/2026"));
});
