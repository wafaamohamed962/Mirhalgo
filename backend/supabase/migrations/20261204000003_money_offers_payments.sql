-- MW_006 · money as integer minor units + ISO codes (spec §2.2, §12.1), the new offer fields
-- (validity, inclusions / terms, member, withdrawal), hidden requests (§2.1), and the
-- payment-ready data model (§12.2), switched off.
--
-- offers                   foreign_amount / egp_amount numeric → *_minor bigint; cost lines in
--                          `details` {amount, currency} → {amountMinor, currency}; + valid_until,
--                          terms, submitted_by / updated_by, withdrawn_at + withdrawal_reason
-- orders                   + agreed totals (copied at acceptance, never changed), payment_status,
--                          tracking_reference
-- order_shipments          cargo_value numeric → cargo_value_minor bigint
-- order_container_groups   target_price numeric → target_price_minor bigint
-- company_hidden_requests  "Not interested" (never told to the client)
-- inquiries                + the reply's member and one optional file
-- billing_profiles, invoices (+ invoice_lines, invoice_number_seq), payment_transactions,
-- payment_webhook_events, platform_fees

-- ── offers: totals in minor units ───────────────────────────────────────────────────────
alter table public.offers
  add column foreign_amount_minor bigint,
  add column egp_amount_minor     bigint;

update public.offers
set foreign_amount_minor = round(foreign_amount * 100)::bigint,
    egp_amount_minor     = round(egp_amount * 100)::bigint;

alter table public.offers drop constraint offers_total_check;
alter table public.offers drop constraint offers_foreign_currency_check;
alter table public.offers drop column foreign_amount, drop column egp_amount;

alter table public.offers
  add constraint offers_foreign_amount_minor_check check (foreign_amount_minor > 0),
  add constraint offers_egp_amount_minor_check check (egp_amount_minor > 0),
  add constraint offers_foreign_currency_check
    check (foreign_currency in ('USD', 'EUR', 'SAR', 'AED')),
  add constraint offers_total_check check (
    (foreign_amount_minor is null) = (foreign_currency is null)
    and (foreign_amount_minor is not null or egp_amount_minor is not null)
  );

-- cost lines stored in `details`: {amount: 800.5, currency} → {amountMinor: 80050, currency}
update public.offers f
set details = coalesce((
  select jsonb_object_agg(
           e.key,
           case when jsonb_typeof(e.value) = 'object' and e.value ? 'amount'
                then jsonb_build_object('amountMinor', round((e.value ->> 'amount')::numeric * 100)::bigint,
                                        'currency', e.value -> 'currency')
                else e.value end)
  from jsonb_each(f.details) e
), '{}')
where exists (select 1 from jsonb_each(f.details) e
              where jsonb_typeof(e.value) = 'object' and e.value ? 'amount');

-- ── offers: validity, terms, member, withdrawal ─────────────────────────────────────────
alter table public.offers
  add column valid_until       date,
  add column terms             jsonb not null default '{}'
                               check (jsonb_typeof(terms) = 'object' and pg_column_size(terms) <= 8192),
  add column submitted_by      uuid references public.profiles (id) on delete set null,
  add column updated_by        uuid references public.profiles (id) on delete set null,
  add column withdrawn_at      timestamptz,
  add column withdrawal_reason text check (char_length(withdrawal_reason) between 1 and 300),
  add constraint offers_withdrawn_check check ((status = 'withdrawn') = (withdrawn_at is not null)),
  add constraint offers_withdrawal_reason_status_check check (withdrawal_reason is null or status = 'withdrawn');

-- Existing offers had no validity: open ones get the default 7 days from today (so the new job
-- does not expire them on its first run), decided ones 7 days from submission.
update public.offers
set valid_until = case
  when status = 'submitted' then (now() at time zone 'Africa/Cairo')::date + 7
  else (submitted_at at time zone 'Africa/Cairo')::date + 7
end;
alter table public.offers alter column valid_until set not null;

-- the 15-minute expiry job
create index offers_open_validity_idx on public.offers (valid_until) where status = 'submitted';
create index offers_company_member_idx on public.offers (company_id, submitted_by);

-- ── orders: agreed totals, payment status, tracking ─────────────────────────────────────
create type public.payment_status as enum (
  'not_required', 'pending', 'paid', 'failed', 'refunded', 'partially_refunded'
);

alter table public.orders
  add column agreed_foreign_minor    bigint check (agreed_foreign_minor > 0),
  add column agreed_foreign_currency public.currency_code,
  add column agreed_egp_minor        bigint check (agreed_egp_minor > 0),
  add column payment_status          public.payment_status not null default 'not_required',
  add column tracking_reference      text check (char_length(tracking_reference) between 1 and 60),
  add constraint orders_agreed_foreign_check
    check ((agreed_foreign_minor is null) = (agreed_foreign_currency is null));

-- accepted orders from MW_005 get their agreed totals now (the offer has not changed since)
update public.orders o
set agreed_foreign_minor = f.foreign_amount_minor,
    agreed_foreign_currency = f.foreign_currency,
    agreed_egp_minor = f.egp_amount_minor
from public.offers f
where f.id = o.accepted_offer_id;

-- ── order money columns → minor units ───────────────────────────────────────────────────
alter table public.order_shipments add column cargo_value_minor bigint;
update public.order_shipments set cargo_value_minor = round(cargo_value * 100)::bigint;
-- dropping the column also drops the checks that used it; they are re-created below
alter table public.order_shipments drop column cargo_value;
alter table public.order_shipments
  add constraint order_shipments_cargo_value_minor_check check (cargo_value_minor >= 0),
  add constraint order_shipments_value_check
    check ((cargo_value_minor is null) = (cargo_value_currency is null)),
  add constraint order_shipments_insurance_check check (not insurance or cargo_value_minor is not null);

alter table public.order_container_groups add column target_price_minor bigint;
update public.order_container_groups set target_price_minor = round(target_price * 100)::bigint;
alter table public.order_container_groups drop column target_price;
alter table public.order_container_groups
  add constraint order_container_groups_target_price_minor_check check (target_price_minor >= 0),
  add constraint order_container_groups_target_check
    check ((target_price_minor is null) = (target_currency is null));

-- ── hidden requests ("Not interested", spec §2.1) ───────────────────────────────────────
create table public.company_hidden_requests (
  company_id uuid not null,
  order_id   uuid not null,
  hidden_by  uuid references public.profiles (id) on delete set null,
  hidden_at  timestamptz not null default now(),
  primary key (company_id, order_id),
  constraint company_hidden_requests_match_fkey foreign key (order_id, company_id)
    references public.order_company_matches (order_id, company_id) on delete cascade
);
comment on table public.company_hidden_requests is
  'MW_006: requests a company marked "Not interested". The client is never told.';

-- ── inquiries: the replying member + one optional file (spec §2.4) ──────────────────────
alter table public.inquiries
  add column replied_by      uuid references public.profiles (id) on delete set null,
  add column reply_file_path text check (char_length(reply_file_path) <= 300),
  add column reply_file_name text check (char_length(reply_file_name) between 1 and 255),
  add column reply_file_mime text check (reply_file_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  add column reply_file_size integer check (reply_file_size between 1 and 5242880),
  add constraint inquiries_reply_file_check check (
    (reply_file_path is null) = (reply_file_name is null)
    and (reply_file_path is null) = (reply_file_mime is null)
    and (reply_file_path is null) = (reply_file_size is null)
    and (reply_file_path is null or status = 'replied')
  );

-- ── payments (spec §12.2): created now, unused while PAYMENTS_ENABLED=false ─────────────
create type public.invoice_status as enum ('draft', 'issued', 'paid', 'void');
create type public.invoice_party as enum ('company', 'customer');
create type public.payment_transaction_type as enum ('charge', 'refund', 'payout');
create type public.payment_transaction_status as enum ('pending', 'succeeded', 'failed');
create type public.fee_type as enum ('percent', 'fixed');

create table public.billing_profiles (
  company_id  uuid primary key references public.companies (id) on delete cascade,
  legal_name  text not null check (char_length(legal_name) between 2 and 120),
  tax_number  text check (tax_number ~ '^[A-Za-z0-9-]{3,30}$'),
  address     text not null check (char_length(address) between 5 and 300),
  email       text not null check (char_length(email) <= 254 and email = lower(email)),
  updated_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger billing_profiles_set_updated_at
before update on public.billing_profiles
for each row execute function public.set_updated_at();

create sequence public.invoice_number_seq;

create table public.invoices (
  id             uuid primary key default gen_random_uuid(),
  number         text not null unique
                 default ('INV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.invoice_number_seq')::text, 6, '0')),
  party          public.invoice_party not null,
  company_id     uuid references public.companies (id) on delete restrict,
  customer_id    uuid references public.profiles (id) on delete restrict,
  order_id       uuid references public.orders (id) on delete restrict,
  currency       public.currency_code not null,
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  tax_minor      bigint not null default 0 check (tax_minor >= 0),
  total_minor    bigint not null default 0 check (total_minor >= 0),
  status         public.invoice_status not null default 'draft',
  issued_at      timestamptz,
  pdf_path       text check (char_length(pdf_path) <= 300),
  created_at     timestamptz not null default now(),
  constraint invoices_party_check check (
    (party = 'company' and company_id is not null) or (party = 'customer' and customer_id is not null)
  ),
  constraint invoices_total_check check (total_minor = subtotal_minor + tax_minor),
  constraint invoices_issued_check check (status = 'draft' or issued_at is not null)
);
create index invoices_company_idx on public.invoices (company_id, created_at desc);

create table public.invoice_lines (
  id               bigint generated always as identity primary key,
  invoice_id       uuid not null references public.invoices (id) on delete cascade,
  position         smallint not null check (position between 1 and 100),
  description      text not null check (char_length(description) between 1 and 300),
  quantity         integer not null default 1 check (quantity between 1 and 100000),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  amount_minor     bigint not null check (amount_minor >= 0),
  unique (invoice_id, position),
  constraint invoice_lines_amount_check check (amount_minor = quantity * unit_price_minor)
);

create table public.payment_transactions (
  id                 uuid primary key default gen_random_uuid(),
  provider           text not null check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  provider_reference text check (char_length(provider_reference) <= 200),
  order_id           uuid references public.orders (id) on delete restrict,
  invoice_id         uuid references public.invoices (id) on delete restrict,
  type               public.payment_transaction_type not null,
  status             public.payment_transaction_status not null default 'pending',
  amount_minor       bigint not null check (amount_minor > 0),
  currency           public.currency_code not null,
  -- the provider's response, never card or bank data (spec §12.3)
  raw_response       jsonb check (raw_response is null or pg_column_size(raw_response) <= 32768),
  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  constraint payment_transactions_target_check check (order_id is not null or invoice_id is not null),
  unique (provider, provider_reference)
);

create table public.payment_webhook_events (
  id              bigint generated always as identity primary key,
  provider        text not null check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  event_id        text not null check (char_length(event_id) between 1 and 200),
  payload         jsonb not null check (pg_column_size(payload) <= 65536),
  signature_valid boolean not null,
  received_at     timestamptz not null default now(),
  processed_at    timestamptz,
  -- idempotency: one row per provider event
  unique (provider, event_id)
);

create table public.platform_fees (
  id           uuid primary key default gen_random_uuid(),
  type         public.fee_type not null,
  percent_bps  integer check (percent_bps between 0 and 10000),
  fixed_minor  bigint check (fixed_minor >= 0),
  currency     public.currency_code,
  category     text check (category in ('sea', 'international_land', 'domestic_land', 'air', 'shein', 'chinese_sites')),
  active_from  timestamptz not null default now(),
  active_to    timestamptz,
  created_at   timestamptz not null default now(),
  constraint platform_fees_value_check check (
    (type = 'percent' and percent_bps is not null and fixed_minor is null)
    or (type = 'fixed' and fixed_minor is not null and currency is not null and percent_bps is null)
  ),
  constraint platform_fees_period_check check (active_to is null or active_to > active_from)
);

-- ── backend only ────────────────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'company_hidden_requests', 'billing_profiles', 'invoices', 'invoice_lines',
    'payment_transactions', 'payment_webhook_events', 'platform_fees'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;
revoke all on sequence public.invoice_number_seq from anon, authenticated;
