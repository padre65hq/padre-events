// Run: npm run social:test
import assert from "node:assert/strict";
import { test } from "node:test";

import { computeLabels, nameKey } from "./names.ts";

const labels = (people: [string, string, string?][]) =>
  computeLabels(people.map(([f, l, o], i) => ({ id: String(i), firstName: f, lastName: l, override: o ?? null })));

test("single first name stands alone", () => {
  assert.deepEqual(labels([["Alex", "Brown"], ["Sam", "Lee"]]).map((l) => l.label), ["Alex", "Sam"]);
});

test("shortest distinguishing surname prefix", () => {
  assert.deepEqual(labels([["Alex", "Brown"], ["Alex", "Smith"]]).map((l) => l.label), ["Alex B", "Alex S"]);
  assert.deepEqual(labels([["Alex", "Brown"], ["Alex", "Bryant"]]).map((l) => l.label), ["Alex Bro", "Alex Bry"]);
  assert.deepEqual(
    labels([["Alex", "Brown"], ["Alex", "Bryant"], ["Alex", "Smith"]]).map((l) => l.label),
    ["Alex Bro", "Alex Bry", "Alex S"],
  );
});

test("case, accents and spacing do not split a group", () => {
  const out = labels([["Zoë", "Ávila"], ["  zoe ", "Smith"]]);
  assert.deepEqual(out.map((l) => l.label), ["Zoë Á", "zoe S"]);
  assert.equal(nameKey("  Zoë  "), "zoe");
});

test("identical full names are flagged with provisional ordinals", () => {
  const out = labels([["Alex", "Brown"], ["Alex", "Brown"]]);
  assert.deepEqual(out.map((l) => l.label), ["Alex B (1)", "Alex B (2)"]);
  assert.ok(out.every((l) => l.conflict));
});

test("admin override wins and resolves the conflict", () => {
  const out = labels([["Alex", "Brown", "Alex B (Leeds)"], ["Alex", "Brown"]]);
  assert.equal(out[0].label, "Alex B (Leeds)");
  assert.equal(out[0].conflict, false);
  assert.equal(out[1].label, "Alex");
});

test("missing surname", () => {
  assert.deepEqual(labels([["Alex", ""], ["Alex", "Brown"]]).map((l) => l.label), ["Alex", "Alex B"]);
  const both = labels([["Alex", ""], ["Alex", ""]]);
  assert.ok(both.every((l) => l.conflict));
});
