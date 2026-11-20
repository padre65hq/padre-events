-- Pop-up staff tool. Applied once to each of two schemas: `staff` (live) and
-- `staff_demo` (sample data). __S__ is replaced with the schema name, so the
-- two can never share a row.

create table if not exists __S__.staff_members (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 60),
  role text not null check (role in ('staff', 'manager')),
  code_lookup text not null unique,
  preferred_view text not null default 'foh' check (preferred_view in ('foh', 'boh')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists __S__.sessions (
  id uuid primary key,
  token_hash text not null unique,
  staff_id uuid not null references __S__.staff_members(id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists __S__.login_throttle (
  key text primary key,
  attempts int not null default 0,
  window_start timestamptz not null default now()
);

-- One row. Shopify location, pop-up switch and the sync's own bookkeeping.
create table if not exists __S__.settings (
  id boolean primary key default true check (id),
  location_id text,
  location_name text,
  popup_active boolean not null default false,
  stock_synced_at timestamptz,
  stock_attempt_at timestamptz,
  stock_error text,
  stock_error_at timestamptz,
  catalogue_synced_at timestamptz,
  catalogue_error text,
  catalogue_error_at timestamptz,
  lease_until timestamptz,
  demo_outage boolean not null default false
);
insert into __S__.settings (id) values (true) on conflict do nothing;

-- Shopify cache. IDs are Shopify GIDs.
create table if not exists __S__.products (
  id text primary key,
  title text not null,
  handle text,
  status text,
  image_url text,
  option_names jsonb not null default '[]',
  removed boolean not null default false,
  synced_at timestamptz not null default now()
);

create table if not exists __S__.variants (
  id text primary key,
  product_id text not null references __S__.products(id) on delete cascade,
  title text not null,
  selected_options jsonb not null default '[]',
  sku text,
  inventory_item_id text,
  tracked boolean,
  position int not null default 0,
  removed boolean not null default false,
  synced_at timestamptz not null default now()
);
create index if not exists variants_product on __S__.variants(product_id);

-- Available quantity at the configured location only.
-- state: stocked (quantity known) | not_stocked (no inventory level at this
-- location) | untracked (Shopify doesn't track inventory for the item).
create table if not exists __S__.stock (
  variant_id text primary key references __S__.variants(id) on delete cascade,
  location_id text not null,
  state text not null check (state in ('stocked', 'not_stocked', 'untracked')),
  available int,
  synced_at timestamptz not null
);

create table if not exists __S__.boxes (
  id uuid primary key,
  label text not null check (char_length(label) between 1 and 24),
  colour text not null check (colour ~ '^#[0-9a-fA-F]{6}$'),
  description text check (char_length(description) <= 200),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One box per variant (v1).
create table if not exists __S__.variant_boxes (
  variant_id text primary key,
  box_id uuid not null references __S__.boxes(id) on delete cascade,
  assigned_by uuid references __S__.staff_members(id) on delete set null,
  assigned_at timestamptz not null default now()
);

create table if not exists __S__.enquiries (
  id uuid primary key,
  client_key uuid not null unique,
  kind text not null check (kind in ('didnt_fit', 'sleep_on_it')),
  product_id text not null,
  product_title text not null,
  variant_id text,
  variant_title text,
  desired_fit text check (char_length(desired_fit) <= 300),
  customer_name text check (char_length(customer_name) <= 120),
  email text check (char_length(email) <= 254),
  phone text check (char_length(phone) <= 40),
  instagram text check (char_length(instagram) <= 60),
  notes text check (char_length(notes) <= 2000),
  preferred_contact text check (preferred_contact in ('email', 'phone', 'instagram')),
  -- null = not recorded. Never defaulted.
  follow_up_permission text check (follow_up_permission in ('granted', 'declined')),
  do_not_contact boolean not null default false,
  due_date date not null,
  next_action text not null check (char_length(next_action) between 1 and 200),
  status text not null default 'open' check (status in ('open', 'checking', 'contacted', 'closed')),
  outcome text check (outcome in ('purchased', 'not_proceeding', 'unable_to_supply', 'other')),
  outcome_note text check (char_length(outcome_note) <= 500),
  follow_up_notes text check (char_length(follow_up_notes) <= 4000),
  created_by uuid references __S__.staff_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references __S__.staff_members(id) on delete set null,
  updated_at timestamptz not null default now(),
  check ((status = 'closed') = (outcome is not null))
);
create index if not exists enquiries_due on __S__.enquiries(status, due_date);

create table if not exists __S__.item_requests (
  id uuid primary key,
  client_key uuid not null unique,
  product_id text not null,
  product_title text not null,
  variant_id text not null,
  variant_title text not null,
  image_url text,
  quantity int not null default 1 check (quantity between 1 and 20),
  status text not null default 'requested'
    check (status in ('requested', 'fetching', 'fulfilled', 'not_found', 'cancelled')),
  requested_by uuid references __S__.staff_members(id) on delete set null,
  requested_at timestamptz not null default now(),
  claimed_by uuid references __S__.staff_members(id) on delete set null,
  claimed_at timestamptz,
  resolved_by uuid references __S__.staff_members(id) on delete set null,
  resolved_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists item_requests_status on __S__.item_requests(status, requested_at);

-- Same lock-down as Padre65 Social: RLS on, no policies, API roles revoked.
-- (The revokes are wrapped so they also run on a plain Postgres without
-- Supabase's roles.)
alter table __S__.staff_members enable row level security;
alter table __S__.sessions enable row level security;
alter table __S__.login_throttle enable row level security;
alter table __S__.settings enable row level security;
alter table __S__.products enable row level security;
alter table __S__.variants enable row level security;
alter table __S__.stock enable row level security;
alter table __S__.boxes enable row level security;
alter table __S__.variant_boxes enable row level security;
alter table __S__.enquiries enable row level security;
alter table __S__.item_requests enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema __S__ from anon, authenticated';
    execute 'revoke all on all tables in schema __S__ from anon, authenticated';
  end if;
end $$;
