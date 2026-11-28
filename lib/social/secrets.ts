import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  scrypt as scryptCb,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Secrets, codes, verifiers and tokens.
 *
 * Two server-only secrets, both from the environment:
 *   SOCIAL_CODE_PEPPER  mixed into every code verifier, so a stolen database
 *                       alone cannot be brute-forced (10,000 codes is nothing
 *                       without the pepper).
 *   SOCIAL_SECRET_KEY   from which separate keys are derived (HKDF) for IP
 *                       hashing, TOTP-secret encryption and local media URLs.
 *
 * Locally, if they are missing, random ones are generated once and kept in
 * .social-data/ (git-ignored). On Vercel they must be set or nothing starts.
 */

type Secrets = { pepper: Buffer; master: Buffer };
let cached: Secrets | null = null;

function load(): Secrets {
  if (cached) return cached;
  let pepper = process.env.SOCIAL_CODE_PEPPER;
  let master = process.env.SOCIAL_SECRET_KEY;
  if (!pepper || !master) {
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
      throw new Error("SOCIAL_CODE_PEPPER and SOCIAL_SECRET_KEY must be set");
    }
    const dir = path.join(process.cwd(), ".social-data");
    const file = path.join(dir, "dev-secrets.json");
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        file,
        JSON.stringify({ pepper: randomBytes(32).toString("hex"), master: randomBytes(32).toString("hex") }),
      );
    }
    const local = JSON.parse(readFileSync(file, "utf8")) as { pepper: string; master: string };
    pepper ||= local.pepper;
    master ||= local.master;
  }
  if (pepper.length < 32 || master.length < 32) throw new Error("Social secrets must be at least 32 characters");
  cached = { pepper: Buffer.from(pepper, "utf8"), master: Buffer.from(master, "utf8") };
  return cached;
}

function subkey(info: string): Buffer {
  return Buffer.from(hkdfSync("sha256", load().master, Buffer.alloc(0), info, 32));
}

// ---------------------------------------------------------------------------
// Guest codes
// ---------------------------------------------------------------------------

/** Four random digits, leading zeros kept: "0042" is a valid code. */
export function newGuestCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

export const CODE_PATTERN = /^\d{4}$/;

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };

function scrypt(secret: Buffer, salt: Buffer, n = SCRYPT.N, r = SCRYPT.r, p = SCRYPT.p): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(secret, salt, SCRYPT.keylen, { N: n, r, p, maxmem: SCRYPT.maxmem }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

/**
 * The code is bound to its guest and peppered before the KDF, so the same four
 * digits on two profiles produce unrelated verifiers.
 */
function codeInput(guestId: string, code: string): Buffer {
  return createHmac("sha256", load().pepper).update(`guest-code\0${guestId}\0${code}`).digest();
}

export async function makeCodeVerifier(guestId: string, code: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(codeInput(guestId, code), salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function checkCodeVerifier(guestId: string, code: string, verifier: string): Promise<boolean> {
  return checkScrypt(codeInput(guestId, code), verifier);
}

/**
 * Member codes (club.padre65.com/v2): 4-6 digits the member chooses, used with their
 * email. Domain-separated from the four-digit guest codes, so neither can stand in
 * for the other even if the digits match.
 */
export const MEMBER_CODE_PATTERN = /^\d{4,6}$/;

function memberCodeInput(guestId: string, code: string): Buffer {
  return createHmac("sha256", load().pepper).update(`member-code\0${guestId}\0${code}`).digest();
}

export async function makeMemberCodeVerifier(guestId: string, code: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(memberCodeInput(guestId, code), salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function checkMemberCodeVerifier(guestId: string, code: string, verifier: string): Promise<boolean> {
  return checkScrypt(memberCodeInput(guestId, code), verifier);
}

/** A verifier for a guest with no code, so timing does not reveal which have one. */
export async function burnVerifierTime(): Promise<void> {
  await scrypt(randomBytes(32), randomBytes(16));
}

async function checkScrypt(input: Buffer, verifier: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = verifier.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = await scrypt(input, Buffer.from(salt, "base64url"), Number(n), Number(r), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ---------------------------------------------------------------------------
// Admin passwords
// ---------------------------------------------------------------------------

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(createHmac("sha256", load().pepper).update(`admin\0${password}`).digest(), salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function checkPassword(password: string, hash: string): Promise<boolean> {
  return checkScrypt(createHmac("sha256", load().pepper).update(`admin\0${password}`).digest(), hash);
}

// ---------------------------------------------------------------------------
// Session tokens — 256 random bits in the cookie, only the SHA-256 stored.
// ---------------------------------------------------------------------------

export function newSessionToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

// ---------------------------------------------------------------------------
// IP addresses are never stored raw — a keyed hash is enough to throttle.
// ---------------------------------------------------------------------------

export function hashIp(ip: string): string {
  return createHmac("sha256", subkey("ip-hash")).update(ip).digest("base64url").slice(0, 22);
}

// ---------------------------------------------------------------------------
// Symmetric encryption at rest (AES-256-GCM): TOTP secrets and guest codes,
// each under its own derived key.
// ---------------------------------------------------------------------------

export function seal(plain: string, purpose = "totp-seal"): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", subkey(purpose), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

export function unseal(sealed: string, purpose = "totp-seal"): string {
  const [iv, tag, body] = sealed.split(".").map((s) => Buffer.from(s, "base64url"));
  const d = createDecipheriv("aes-256-gcm", subkey(purpose), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}

// ---------------------------------------------------------------------------
// Local media URLs (development storage driver only).
// ---------------------------------------------------------------------------

export function signLocal(payload: string): string {
  return createHmac("sha256", subkey("local-media")).update(payload).digest("base64url");
}

export function safeEqualStr(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

export function randomId(): string {
  return crypto.randomUUID();
}

/**
 * Deterministic keyed hash under its own derived key. Used by the pop-up staff
 * tool to look a staff code up without storing it.
 */
export function keyedHash(purpose: string, value: string): string {
  return createHmac("sha256", subkey(`keyed:${purpose}`)).update(value).digest("base64url");
}
