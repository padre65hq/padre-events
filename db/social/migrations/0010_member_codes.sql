-- Member sign-in for club.padre65.com/v2 (28 Nov 2026): email + a 4-6 digit code the
-- member chooses. No name search, so nobody can see who is on the list.
--
-- The member's code is stored only as a verifier (scrypt, peppered, bound to the guest),
-- like the four-digit codes. It is set through a one-time link (7 days, single use) that
-- an admin creates in the photos admin, or that is emailed on "Forgot your code?" once
-- sending is switched on. Opening the link proves the member can read that inbox or DM.
-- Only the SHA-256 of the link token is stored.

alter table social.guest_private
  add column if not exists member_code_verifier text,
  add column if not exists member_code_set_at timestamptz;

create table if not exists social.member_code_links (
  id          uuid primary key,
  guest_id    uuid not null references social.guests (id) on delete cascade,
  token_hash  text not null unique,
  created_by  text not null check (created_by in ('admin', 'email')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index if not exists member_code_links_guest_idx on social.member_code_links (guest_id) where used_at is null;
create index if not exists guest_private_email_idx on social.guest_private (lower(email));

alter table social.member_code_links enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on social.member_code_links from anon, authenticated';
  end if;
end $$;
