// Run: npm run social:test
import assert from "node:assert/strict";
import { test } from "node:test";

import { analyse, analysePeople, guessMapping, kiezPeople, parseCsv } from "./import.ts";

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

// Kiez RSVPs: A at, B event, C name, D method, E email, F phone, G cal, H ref, I utm, J request id, K count, L–U plus-ones
const kiezRow = (name: string, email: string, requestId: string, ...plus: string[]) => {
  const r = ["2026-10-01 10:00", "padre65-kiez-2026-10-17", name, "email", email, "", "", "", "", requestId, String(plus.length)];
  return [...r, ...plus];
};

test("Kiez sheet: main guests and plus-ones become people with stable keys", () => {
  const people = kiezPeople([
    kiezRow("Alex Brown", "Alex@X.com", "req-1", "Sam Lee", "Jo"),
    kiezRow("Hand Added", "", ""),
    ["", "", "", "", "", "", "", "", "", "", ""],
  ]);
  assert.deepEqual(
    people.map((p) => [p.sourceKey, p.firstName, p.lastName, p.email]),
    [
      ["kiez:req-1", "Alex", "Brown", "alex@x.com"],
      ["kiez:req-1:p1", "Sam", "Lee", null],
      ["kiez:req-1:p2", "Jo", "", null],
      ["kiez:manual:hand-added", "Hand", "Added", null],
    ],
  );
  assert.equal(people[1].contactNote, "Plus one of Alex Brown");
});

test("re-sync: same source row updates in place, unchanged rows are left alone", () => {
  const people = kiezPeople([kiezRow("Alex Brown", "alex@x.com", "req-1", "Sam Leigh"), kiezRow("New Person", "new@x.com", "req-2")]);
  const existing = [
    { id: "11111111-1111-4111-8111-111111111111", firstName: "Alex", lastName: "Brown", email: "alex@x.com", emailAcknowledged: true, sourceKey: "kiez:req-1" },
    { id: "22222222-2222-4222-8222-222222222222", firstName: "Sam", lastName: "Lee", email: null, emailAcknowledged: false, sourceKey: "kiez:req-1:p1" },
  ];
  const out = analysePeople(people, existing);
  assert.deepEqual(out.map((r) => r.kind), ["unchanged", "linked", "create"]);
  assert.equal(out[1].defaultAction, "update:22222222-2222-4222-8222-222222222222");
  assert.equal(out[0].defaultAction, "skip");
});

test("a plus-one who also RSVP'd is not added twice by default", () => {
  const out = analysePeople(kiezPeople([kiezRow("Alex Brown", "a@x.com", "r1", "Sam Lee"), kiezRow("Sam Lee", "sam@x.com", "r2")]), []);
  assert.deepEqual(out.map((r) => [r.kind, r.defaultAction]), [["create", "create"], ["create", "create"], ["create", "skip"]]);
  assert.match(out[2].warnings[0], /Same name as Sam Lee \(plus one of Alex Brown\)/);
});

test("an existing guest linked to another row is never offered as a match", () => {
  const existing = [{ id: "33333333-3333-4333-8333-333333333333", firstName: "Jo", lastName: "", email: null, emailAcknowledged: false, sourceKey: "kiez:r9:p1" }];
  const [r] = analysePeople(kiezPeople([kiezRow("Jo", "", "r1")]), existing);
  assert.equal(r.kind, "create");
});
