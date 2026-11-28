-- Club requests reach Shopify (28 Nov 2026). Every "Join the Club" / "Request a profile"
-- request is also sent to Shopify as a customer tagged "Club request" (no marketing
-- consent). These columns track that, the same way the staff app tracks its customers;
-- the minute timer retries anything Shopify couldn't take at the time.

alter table social.profile_requests
  add column if not exists source text not null default 'photos' check (source in ('photos', 'club')),
  add column if not exists shopify_status text not null default 'pending'
    check (shopify_status in ('pending', 'sent', 'failed', 'skipped')),
  add column if not exists shopify_customer_id text,
  add column if not exists shopify_error text,
  add column if not exists shopify_attempts int not null default 0,
  add column if not exists shopify_tried_at timestamptz,
  add column if not exists shopify_sent_at timestamptz;

-- Requests made before this existed are not sent retroactively.
update social.profile_requests set shopify_status = 'skipped', shopify_error = 'Made before Shopify sending began.'
 where shopify_status = 'pending' and created_at < now();

create index if not exists profile_requests_shopify_idx on social.profile_requests (shopify_status, shopify_tried_at);
