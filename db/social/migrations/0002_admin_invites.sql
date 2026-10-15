-- Admin onboarding by one-time invite link.
--
-- An admin is created with no usable password. The invite link (48 hours,
-- single use) lets them set a password and enrol an authenticator app. Only
-- the SHA-256 of the link token is stored.

create table social.admin_invites (
  id         uuid primary key,
  admin_id   uuid not null references social.admins (id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);

-- The TOTP secret is proposed during setup and only switched on once the admin
-- has proved they can read a code from it.
alter table social.admins add column totp_pending_enc text;

alter table social.admin_invites enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on social.admin_invites from anon, authenticated';
  end if;
end $$;
