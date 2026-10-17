// Creates (or re-invites) a Padre65 Social admin and prints a one-time setup
// link, valid 48 hours. The person opening it chooses their own password and
// enrols an authenticator app; nobody else ever sees either.
//
//   SOCIAL_DATABASE_URL=... node scripts/social-admin-invite.mjs "Name" email@example.com
//
// Any earlier unused invite for the same admin stops working. Send the link
// privately; anyone holding it can set up that admin account until it expires.

import { createHash, randomBytes, randomUUID } from "node:crypto";

import postgres from "postgres";

const [name, emailRaw] = process.argv.slice(2);
const url = process.env.SOCIAL_MIGRATE_URL || process.env.SOCIAL_DATABASE_URL;
// The photos app lives on the club domain; old events links redirect there.
const site = "https://club.padre65.com";
if (!name || !emailRaw || !url) {
  console.error('Usage: SOCIAL_DATABASE_URL=... node scripts/social-admin-invite.mjs "Name" email');
  process.exit(1);
}
const email = emailRaw.trim().toLowerCase();

const sql = postgres(url, { max: 1, prepare: false, ssl: url.includes("localhost") ? false : "require", onnotice: () => {} });
try {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("base64url");
  await sql.begin(async (t) => {
    let [admin] = await t`select id from social.admins where email = ${email}`;
    if (!admin) {
      admin = { id: randomUUID() };
      await t`insert into social.admins (id, email, display_name, password_hash) values (${admin.id}, ${email}, ${name}, '!')`;
    }
    await t`update social.admin_invites set used_at = now() where admin_id = ${admin.id} and used_at is null`;
    await t`insert into social.admin_invites (id, admin_id, token_hash, expires_at)
            values (${randomUUID()}, ${admin.id}, ${hash}, now() + interval '48 hours')`;
    await t`insert into social.audit_log (admin_id, action, target_kind, target_id, detail)
            values (null, 'admin_invited', 'admin', ${admin.id}, ${sql.json({ email, via: "script" })})`;
  });
  console.log(`${name} <${email}>: ${site}/event/admin/setup?t=${token}`);
} catch (err) {
  console.error("Failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
