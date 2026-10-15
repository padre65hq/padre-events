// Run: npm run social:test
import assert from "node:assert/strict";
import { test } from "node:test";

import { newTotpSecret, totpAt, verifyTotp } from "./totp.ts";

// RFC 6238 appendix B, SHA-1 seed "12345678901234567890" in base32.
const RFC = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("matches the RFC 6238 test vectors (last six digits)", () => {
  assert.equal(totpAt(RFC, Math.floor(59 / 30)), "287082");
  assert.equal(totpAt(RFC, Math.floor(1111111109 / 30)), "081804");
  assert.equal(totpAt(RFC, Math.floor(1234567890 / 30)), "005924");
  assert.equal(totpAt(RFC, Math.floor(2000000000 / 30)), "279037");
});

test("accepts one step of drift, refuses replays and junk", () => {
  const s = newTotpSecret();
  const now = 1_800_000_000_000;
  const step = Math.floor(now / 30_000);
  assert.equal(verifyTotp(s, totpAt(s, step), 0, now), step);
  assert.equal(verifyTotp(s, totpAt(s, step - 1), 0, now), step - 1);
  assert.equal(verifyTotp(s, totpAt(s, step - 2), 0, now), null);
  assert.equal(verifyTotp(s, totpAt(s, step), step, now), null);
  assert.equal(verifyTotp(s, "12345", 0, now), null);
});
