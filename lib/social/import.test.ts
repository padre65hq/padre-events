// Run: npm run social:test
import assert from "node:assert/strict";
import { test } from "node:test";

import { analyse, guessMapping, parseCsv } from "./import.ts";

test("parses quotes, commas, newlines, CRLF and a BOM", () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\n"line\nbreak",\n\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'he said "hi"'], ["line\nbreak", ""]]);
});

test("guesses mappings from common headers", () => {
  assert.deepEqual(guessMapping(["Guest ID", "First name", "Surname", "E-mail", "Notes"]), {
    guest_id: 0,
    first_name: 1,
    last_name: 2,
    email: 3,
    contact_note: 4,
  });
  assert.deepEqual(guessMapping(["Name", "Email"]), { full_name: 0, email: 1 });
});

const existing = [
  { id: "11111111-1111-4111-8111-111111111111", firstName: "Alex", lastName: "Brown", email: "alex@x.com", emailAcknowledged: true },
  { id: "22222222-2222-4222-8222-222222222222", firstName: "Sam", lastName: "Lee", email: null, emailAcknowledged: false },
];

test("classifies rows and never merges by name alone", () => {
  const m = { guest_id: 0, first_name: 1, last_name: 2, email: 3 };
  const out = analyse(
    [
      ["11111111-1111-4111-8111-111111111111", "Alex", "Brown", "new@x.com"],
      ["", "Someone", "Else", "ALEX@x.com"],
      ["", "Sam", "Lee", ""],
      ["", "New", "Person", ""],
      ["99999999-9999-4999-8999-999999999999", "Ghost", "", ""],
      ["", "", "NoFirst", ""],
      ["", "=cmd", "", ""],
    ],
    m,
    existing,
  );
  assert.deepEqual(out.map((r) => r.kind), ["update", "email_match", "name_match", "create", "error", "error", "error"]);
  assert.match(out[0].warnings[0], /confirmed email is kept/);
  assert.equal(out[2].defaultAction, "skip");
  assert.ok(out[2].allowed.includes("update:22222222-2222-4222-8222-222222222222"));
  assert.equal(out[3].defaultAction, "create");
  assert.equal(out[1].row, 3);
});

test("full-name column splits on the first space", () => {
  const [r] = analyse([["Lucía de la Cruz", ""]], { full_name: 0, email: 1 }, []);
  assert.equal(r.firstName, "Lucía");
  assert.equal(r.lastName, "de la Cruz");
  assert.equal(r.email, null);
});
