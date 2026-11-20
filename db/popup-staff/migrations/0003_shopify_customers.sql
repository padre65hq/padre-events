-- 20 Nov 2026: each customer-details submission is also sent to Shopify as a
-- customer (created, or added to an existing one's notes). These columns
-- track that, so a failed send is retried rather than lost.

alter table __S__.enquiries add column if not exists shopify_status text not null default 'pending'
  check (shopify_status in ('pending', 'sent', 'failed', 'skipped'));
alter table __S__.enquiries add column if not exists shopify_customer_id text;
alter table __S__.enquiries add column if not exists shopify_error text check (char_length(shopify_error) <= 300);
alter table __S__.enquiries add column if not exists shopify_attempts int not null default 0;
alter table __S__.enquiries add column if not exists shopify_tried_at timestamptz;
alter table __S__.enquiries add column if not exists shopify_sent_at timestamptz;

-- Enquiries saved before this existed are not sent retrospectively.
update __S__.enquiries set shopify_status = 'skipped' where created_at < now();

create index if not exists enquiries_shopify_due on __S__.enquiries(shopify_status, shopify_tried_at)
  where shopify_status in ('pending', 'failed');
