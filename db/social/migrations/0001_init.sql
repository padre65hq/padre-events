-- =============================================================================
-- Padre65 Social — initial schema
--
-- Access strategy (see docs/social/ARCHITECTURE.md): the browser never talks to
-- the database. Every read and write goes through a Next.js route handler that
-- has already verified the app session and role. The tables therefore live in
-- their own `social` schema, which Supabase's Data API does not expose; row
-- level security is enabled on every table with NO policies, and the anon and
-- authenticated roles are revoked. Three locks, any one of which is enough.
--
-- The server connects as the database owner, which bypasses RLS.
-- =============================================================================

create schema if not exists social;

-- ---------------------------------------------------------------------------
-- Guests
--
-- Split in two: `guests` is the projection other guests may see (an id and a
-- display label). `guest_private` holds the names, email and contact details
-- that only admins and the guest themself ever see.
-- ---------------------------------------------------------------------------

create table social.guests (
  id             uuid primary key,
  display_label  text not null,
  -- Lower-cased, accent-stripped, whitespace-collapsed first name, for lookup.
  first_key      text not null,
  status         text not null default 'active' check (status in ('active', 'suspended')),
  -- Identical full names with no admin override yet. Shown to admins as a
  -- problem to resolve; the label carries a provisional ordinal until then.
  label_conflict boolean not null default false,
  is_test        boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index guests_first_key_idx on social.guests (first_key text_pattern_ops);

create table social.guest_private (
  guest_id               uuid primary key references social.guests (id) on delete cascade,
  first_name             text not null,
  last_name              text not null default '',
  last_key               text not null default '',
  display_label_override text,
  email                  text,
  -- The guest saw this address after a correct code and said it was theirs.
  -- That is all it means: no message was sent, ownership is not proven, and it
  -- is not marketing consent. email_verified stays false by design.
  email_ack_at           timestamptz,
  email_ack_source       text check (email_ack_source in ('confirmed', 'edited', 'added')),
  email_verified         boolean not null default false check (email_verified = false),
  contact_note           text,
  phone                  text,
  instagram              text,
  source_import_id       uuid,
  source_row             integer,
  first_login_at         timestamptz,
  last_login_at          timestamptz
);
create index guest_private_email_idx on social.guest_private (lower(email));

-- One verifier per guest. Rotating the code replaces the row and bumps the
-- version, which is how existing sessions are revoked on reset.
create table social.code_verifiers (
  guest_id   uuid primary key references social.guests (id) on delete cascade,
  verifier   text not null,
  version    integer not null default 1,
  issued_at  timestamptz not null default now(),
  issued_by  uuid
);

-- ---------------------------------------------------------------------------
-- Admins
-- ---------------------------------------------------------------------------

create table social.admins (
  id              uuid primary key,
  email           text not null unique,
  display_name    text not null,
  password_hash   text not null,
  -- AES-GCM encrypted with SOCIAL_SECRET_KEY; never stored in the clear.
  totp_secret_enc text,
  totp_enabled    boolean not null default false,
  totp_last_step  bigint not null default 0,
  created_at      timestamptz not null default now(),
  disabled_at     timestamptz
);

-- ---------------------------------------------------------------------------
-- Sessions — server-side, the cookie carries only a random token whose
-- SHA-256 is stored here.
-- ---------------------------------------------------------------------------

create table social.sessions (
  id           uuid primary key,
  token_hash   text not null unique,
  kind         text not null check (kind in ('guest', 'admin', 'admin_pending')),
  guest_id     uuid references social.guests (id) on delete cascade,
  admin_id     uuid references social.admins (id) on delete cascade,
  code_version integer,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  last_seen_at timestamptz not null default now(),
  check ((kind = 'guest' and guest_id is not null) or (kind <> 'guest' and admin_id is not null))
);
create index sessions_guest_idx on social.sessions (guest_id) where revoked_at is null;
create index sessions_admin_idx on social.sessions (admin_id) where revoked_at is null;

-- ---------------------------------------------------------------------------
-- Throttling — persistent, so it holds across serverless instances. Updated
-- with a single atomic upsert per attempt (see lib/social/throttle.ts).
-- ---------------------------------------------------------------------------

create table social.auth_throttle (
  scope        text not null,          -- 'guest', 'ip', 'lookup', 'admin', 'request'
  key          text not null,          -- guest id, or a keyed hash of the IP
  attempts     integer not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz,
  lock_level   integer not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (scope, key)
);

create table social.auth_events (
  id       bigint generated always as identity primary key,
  kind     text not null,              -- 'code_fail', 'code_ok', 'admin_fail', ...
  guest_id uuid,
  ip_hash  text,
  at       timestamptz not null default now()
);
create index auth_events_at_idx on social.auth_events (at);

-- ---------------------------------------------------------------------------
-- Profile requests and imports
-- ---------------------------------------------------------------------------

create table social.profile_requests (
  id          uuid primary key,
  reference   text not null unique,
  first_name  text not null,
  last_name   text not null default '',
  email       text not null,
  phone       text,
  instagram   text,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  guest_id    uuid references social.guests (id) on delete set null,
  admin_note  text,
  decided_by  uuid references social.admins (id),
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index profile_requests_status_idx on social.profile_requests (status, created_at);

create table social.import_batches (
  id           uuid primary key,
  filename     text not null,
  created_by   uuid references social.admins (id),
  created_at   timestamptz not null default now(),
  committed_at timestamptz,
  summary      jsonb not null default '{}'::jsonb
);

-- ---------------------------------------------------------------------------
-- Photos and media
--
-- status       where the photo is in its life
-- processing   whether its derivatives exist
-- A photo is visible to guests only when status = 'published' AND
-- processing = 'ready'. Everything that serves guests checks both.
-- ---------------------------------------------------------------------------

create table social.photos (
  id                uuid primary key,
  kind              text not null check (kind in ('official', 'guest')),
  status            text not null default 'uploading' check (status in
                      ('uploading', 'pending_review', 'published', 'rejected',
                       'withdrawn', 'unpublished', 'deleted')),
  processing        text not null default 'waiting' check (processing in
                      ('waiting', 'processing', 'ready', 'failed')),
  uploader_guest_id uuid references social.guests (id) on delete set null,
  uploader_admin_id uuid references social.admins (id) on delete set null,
  original_filename text,
  width             integer,
  height            integer,
  editorial_rank    integer,
  no_tags_ack       boolean not null default false,
  reject_reason     text,
  is_test           boolean not null default false,
  created_at        timestamptz not null default now(),
  published_at      timestamptz,
  updated_at        timestamptz not null default now()
);
create index photos_visible_idx on social.photos (status, processing);
create index photos_uploader_idx on social.photos (uploader_guest_id);

create table social.media_variants (
  photo_id     uuid not null references social.photos (id) on delete cascade,
  variant      text not null check (variant in ('original', 'preview', 'thumb')),
  object_key   text not null unique,
  content_type text not null,
  bytes        bigint not null,
  width        integer,
  height       integer,
  created_at   timestamptz not null default now(),
  primary key (photo_id, variant)
);

create table social.upload_jobs (
  id              uuid primary key,
  photo_id        uuid not null references social.photos (id) on delete cascade,
  idempotency_key text not null unique,
  staged_key      text not null,
  declared_type   text not null,
  declared_bytes  bigint not null,
  state           text not null default 'authorised' check (state in
                    ('authorised', 'uploaded', 'processing', 'done', 'failed', 'cancelled')),
  attempts        integer not null default 0,
  last_error      text,
  locked_until    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index upload_jobs_state_idx on social.upload_jobs (state, updated_at);

-- ---------------------------------------------------------------------------
-- Tags and products — admin-authored only. Coordinates are 0–1 fractions of
-- the image after EXIF orientation has been applied.
-- ---------------------------------------------------------------------------

create table social.people_tags (
  id         uuid primary key,
  photo_id   uuid not null references social.photos (id) on delete cascade,
  guest_id   uuid not null references social.guests (id) on delete cascade,
  x          real not null check (x >= 0 and x <= 1),
  y          real not null check (y >= 0 and y <= 1),
  created_by uuid references social.admins (id),
  created_at timestamptz not null default now(),
  unique (photo_id, guest_id)
);
create index people_tags_guest_idx on social.people_tags (guest_id);

create table social.products (
  id            text primary key,
  name          text not null,
  url           text not null check (url ~ '^https://(www\.)?padre65\.com/'),
  thumbnail_url text,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table social.product_tags (
  id         uuid primary key,
  photo_id   uuid not null references social.photos (id) on delete cascade,
  product_id text not null references social.products (id) on delete cascade,
  x          real not null check (x >= 0 and x <= 1),
  y          real not null check (y >= 0 and y <= 1),
  created_by uuid references social.admins (id),
  created_at timestamptz not null default now(),
  unique (photo_id, product_id)
);

-- ---------------------------------------------------------------------------
-- Engagement
-- ---------------------------------------------------------------------------

-- A row is an active like. Unlike deletes it; the primary key makes a second
-- like from the same guest impossible.
create table social.likes (
  photo_id   uuid not null references social.photos (id) on delete cascade,
  guest_id   uuid not null references social.guests (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (photo_id, guest_id)
);
create index likes_guest_idx on social.likes (guest_id);

create table social.comments (
  id                uuid primary key,
  photo_id          uuid not null references social.photos (id) on delete cascade,
  author_guest_id   uuid references social.guests (id) on delete cascade,
  author_admin_id   uuid references social.admins (id) on delete set null,
  body              text not null check (char_length(body) between 1 and 4000),
  -- Client-generated per submission; a retried POST finds its own row.
  client_request_id text not null,
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  deleted_by        text check (deleted_by in ('author', 'admin')),
  unique (author_guest_id, client_request_id)
);
create index comments_photo_idx on social.comments (photo_id, created_at, id);

create table social.comment_mentions (
  comment_id uuid not null references social.comments (id) on delete cascade,
  guest_id   uuid not null references social.guests (id) on delete cascade,
  primary key (comment_id, guest_id)
);

-- First qualified view per guest per photo; later views do not add rows.
create table social.qualified_views (
  photo_id uuid not null references social.photos (id) on delete cascade,
  guest_id uuid not null references social.guests (id) on delete cascade,
  first_at timestamptz not null default now(),
  primary key (photo_id, guest_id)
);

-- Every issued original-download response. Hype counts distinct guests.
create table social.download_events (
  id       bigint generated always as identity primary key,
  photo_id uuid not null references social.photos (id) on delete cascade,
  guest_id uuid references social.guests (id) on delete cascade,
  admin_id uuid references social.admins (id) on delete cascade,
  at       timestamptz not null default now()
);
create index download_events_photo_idx on social.download_events (photo_id, guest_id);

-- Intent to share, never proof of posting. No Hype weight.
create table social.share_intents (
  id       bigint generated always as identity primary key,
  photo_id uuid not null references social.photos (id) on delete cascade,
  guest_id uuid not null references social.guests (id) on delete cascade,
  method   text not null check (method in ('share_sheet', 'download_fallback', 'copy_caption')),
  at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Notifications
--
-- dedupe_key folds overlapping reasons and retries into one row per recipient:
-- e.g. 'like:<photo>' accumulates actors for "Alex and 4 others liked a photo
-- of you"; 'comment:<comment>' is one row however many reasons apply.
-- ---------------------------------------------------------------------------

create table social.notifications (
  id           uuid primary key,
  recipient_id uuid not null references social.guests (id) on delete cascade,
  kind         text not null check (kind in
                 ('tagged', 'mention', 'comment', 'likes', 'upload_approved', 'upload_rejected')),
  dedupe_key   text not null,
  photo_id     uuid references social.photos (id) on delete cascade,
  comment_id   uuid references social.comments (id) on delete cascade,
  actor_ids    uuid[] not null default '{}',
  reason       text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  read_at      timestamptz,
  unique (recipient_id, dedupe_key)
);
create index notifications_recipient_idx on social.notifications (recipient_id, updated_at desc);

-- Future email delivery reads from here. Nothing sends from it today.
create table social.notification_outbox (
  id              bigint generated always as identity primary key,
  notification_id uuid not null references social.notifications (id) on delete cascade,
  channel         text not null default 'email',
  state           text not null default 'held' check (state in ('held', 'sent', 'skipped')),
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Reports and moderation
-- ---------------------------------------------------------------------------

create table social.reports (
  id          uuid primary key,
  target_kind text not null check (target_kind in ('photo', 'comment', 'tag')),
  photo_id    uuid references social.photos (id) on delete cascade,
  comment_id  uuid references social.comments (id) on delete cascade,
  reporter_id uuid references social.guests (id) on delete set null,
  reason      text not null check (char_length(reason) <= 1000),
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  admin_note  text,
  resolved_by uuid references social.admins (id),
  resolved_at timestamptz,
  created_at  timestamptz not null default now()
);
create index reports_status_idx on social.reports (status, created_at);

-- ---------------------------------------------------------------------------
-- Hype Index
-- ---------------------------------------------------------------------------

-- Append-only: the newest row is the live configuration, the rest is history.
create table social.ranking_config (
  id         bigint generated always as identity primary key,
  config     jsonb not null,
  created_by uuid references social.admins (id),
  created_at timestamptz not null default now()
);

-- One row per recompute. `bucket` is unique, so when several serverless
-- instances notice the ranking is stale at once, only one inserts and builds.
create table social.ranking_runs (
  id          bigint generated always as identity primary key,
  bucket      bigint not null unique,
  config_id   bigint references social.ranking_config (id),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  participants integer,
  max_r       real
);

create table social.ranking_scores (
  photo_id  uuid primary key references social.photos (id) on delete cascade,
  run_id    bigint not null references social.ranking_runs (id),
  likes     integer not null,
  commenters integer not null,
  downloaders integer not null,
  viewers   integer not null,
  e         real not null,
  r         real not null,
  g         real not null,
  alpha     real not null,
  h         real not null,
  rank      integer not null,
  prev_rank integer
);

-- The ordered photo IDs a guest is paging through. Ranking changes do not
-- move items between pages of an open snapshot.
create table social.gallery_snapshots (
  id         uuid primary key,
  guest_id   uuid not null references social.guests (id) on delete cascade,
  tab        text not null check (tab in ('yours', 'all')),
  run_id     bigint,
  photo_ids  uuid[] not null,
  created_at timestamptz not null default now()
);
create index gallery_snapshots_guest_idx on social.gallery_snapshots (guest_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Settings and audit
-- ---------------------------------------------------------------------------

create table social.settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references social.admins (id),
  updated_at timestamptz not null default now()
);

create table social.audit_log (
  id          bigint generated always as identity primary key,
  admin_id    uuid references social.admins (id),
  action      text not null,
  target_kind text,
  target_id   text,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);
create index audit_log_at_idx on social.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- Lock everything down
-- ---------------------------------------------------------------------------

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'social' loop
    execute format('alter table social.%I enable row level security', t.tablename);
  end loop;

  -- Supabase's API roles. They do not exist in a local database.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema social from anon, authenticated';
    execute 'revoke all on all tables in schema social from anon, authenticated';
    execute 'revoke all on all sequences in schema social from anon, authenticated';
    execute 'alter default privileges in schema social revoke all on tables from anon, authenticated';
  end if;
end $$;
