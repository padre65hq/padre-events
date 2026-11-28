-- Site index (events.padre65.com/index): per-address settings that change how the
-- site answers, without a code change or a redeploy.
--
--   hidden       the address answers "not found"
--   redirect_to  the address forwards to another address (a path or a full https URL)
--   moved_to     the page now lives at a new address: the new address shows the page,
--                and the old one forwards to it
--
-- One row per (host, path). host is 'events' (events.padre65.com) or 'club'
-- (club.padre65.com). A row with no setting left is deleted, not kept empty.

create schema if not exists site;

create table if not exists site.route_settings (
  host text not null check (host in ('events', 'club')),
  path text not null check (path ~ '^/' and char_length(path) <= 300),
  hidden boolean not null default false,
  redirect_to text check (redirect_to is null or redirect_to ~ '^(/|https://)'),
  moved_to text check (moved_to is null or moved_to ~ '^/'),
  note text check (note is null or char_length(note) <= 300),
  updated_at timestamptz not null default now(),
  primary key (host, path)
);

-- Clean-up agreed 28 Nov 2026: leftovers from past events are switched off, not deleted.
-- Each can be switched back on from the index.
insert into site.route_settings (host, path, hidden, redirect_to, note) values
  ('events', '/kiez-guestlist', true, null, 'Kiez door list (17 Oct): guest names, event over'),
  ('events', '/api/door', true, null, 'Data behind the Kiez door list'),
  ('events', '/club/variants.html', true, null, 'Club page design variants: a working file'),
  ('club', '/club/variants.html', true, null, 'Club page design variants: a working file'),
  ('events', '/social-guest-template.csv', true, null, 'Example guest import sheet'),
  ('events', '/club', false, 'https://club.padre65.com/', 'Duplicate of club.padre65.com')
on conflict (host, path) do nothing;

-- Same three locks as the social and staff schemas: the browser never reads this
-- table; only the app's server connection (the owner) does.
alter table site.route_settings enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema site from anon, authenticated';
    execute 'revoke all on all tables in schema site from anon, authenticated';
  end if;
end $$;
