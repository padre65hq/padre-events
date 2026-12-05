-- Winter Sneak Peek (Daniel, 5 Dec 2026): club.padre65.com/sneak-peek, opened from the
-- Sneak Peek button in the December pop-up email (?p=<Klaviyo profile ID>), or without the
-- link (first name, email, phone typed in). Submit, under the line "We’ll message you with
-- the winter sneak peek.", tags the Shopify customer "Winter sneak peek" (created if missing).
--
-- One row per email. There is no tickbox (Daniel's call): consent_text is the exact line shown
-- above Submit and consent_at when they pressed it, kept as the record of what they agreed to.
-- The phone is kept exactly as typed; phone_e164 only when it normalises.
-- Stands alone: it does not need 0011 (the club waitlist).

create table if not exists social.sneak_peek_signups (
  id                   uuid primary key,
  email                text not null,
  klaviyo_profile_id   text,
  first_name           text,
  last_name            text,
  phone_typed          text,
  phone_e164           text,
  consent_text         text not null,
  consent_at           timestamptz not null,
  source               text not null default 'club sneak-peek',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  shopify_status       text not null default 'pending' check (shopify_status in ('pending', 'sent', 'failed')),
  shopify_customer_id  text,
  shopify_error        text,
  shopify_attempts     int not null default 0,
  shopify_tried_at     timestamptz,
  shopify_sent_at      timestamptz
);
create unique index if not exists sneak_peek_email_idx on social.sneak_peek_signups (lower(email));
create index if not exists sneak_peek_shopify_idx on social.sneak_peek_signups (shopify_status, shopify_tried_at);

alter table social.sneak_peek_signups enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on social.sneak_peek_signups from anon, authenticated';
  end if;
end $$;
