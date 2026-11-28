-- Simplified app (20 Nov 2026): one shared view, no personal codes.
-- Adds price and category to the catalogue, first/last name and a
-- "general" enquiry type that needs no product.

alter table __S__.products add column if not exists product_type text;
alter table __S__.variants add column if not exists price text;

alter table __S__.enquiries add column if not exists first_name text check (char_length(first_name) <= 60);
alter table __S__.enquiries add column if not exists last_name text check (char_length(last_name) <= 60);
alter table __S__.enquiries drop constraint if exists enquiries_kind_check;
alter table __S__.enquiries add constraint enquiries_kind_check
  check (kind in ('interested', 'didnt_fit', 'general', 'sleep_on_it'));
alter table __S__.enquiries alter column product_id drop not null;
alter table __S__.enquiries alter column product_title drop not null;
