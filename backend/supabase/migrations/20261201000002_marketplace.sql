-- MW_005 · marketplace data: matches, offers, inquiries, activity events (spec §7.4).
--
-- orders                  + category (derived once at submission), acceptance / delivery /
--                         completion / cancellation columns
-- companies               + offer_submission (allowed | suspended, set by approve-company)
-- order_company_matches   which approved companies see an order (created once, at submit)
-- offers                  a company's offer on a matched order; ONE accepted offer per order
-- inquiries               a client question about one offer + the company's single reply
-- activity_events         the overview's recent activity (company) + client events
-- unmatched_orders        view: orders no company matched (for the team)
--
-- Every new table is backend-only: RLS on, no policies, privileges revoked. The API (service
-- role) is the only way in, so companies never read the orders table (spec §8).

-- ── enums (ids = shared/src/marketplace.ts + companyPortal.ts; keep in sync) ────────────
create type public.offer_status as enum (
  'submitted', 'accepted', 'rejected', 'not_selected', 'order_cancelled'
);
create type public.offer_template as enum (
  'sea', 'international_land', 'domestic_land', 'air', 'china'
);
create type public.offer_submission_status as enum ('allowed', 'suspended');
create type public.completion_mode as enum ('manual', 'auto');
create type public.inquiry_status as enum ('awaiting_reply', 'replied');
create type public.event_audience as enum ('company', 'customer');
create type public.activity_event_type as enum (
  'request_matched', 'offer_submitted', 'offer_updated', 'offer_accepted', 'offer_rejected',
  'offer_not_selected', 'order_cancelled', 'inquiry_received', 'inquiry_replied',
  'order_delivered', 'order_completed', 'offer_received'
);

-- ── companies: offer submission switch ──────────────────────────────────────────────────
alter table public.companies
  add column offer_submission public.offer_submission_status not null default 'allowed';

-- ── orders: category + lifecycle columns ────────────────────────────────────────────────
-- The service category (shared `categoryOf`): international by mode, domestic land, China by
-- source. Derived from rows that never change after submission.
create function public.order_category(p_order uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select case o.service
    when 'domestic' then 'domestic_land'
    when 'china' then case c.source when 'shein' then 'shein' else 'chinese_sites' end
    else case s.mode when 'land' then 'international_land' else s.mode::text end
  end
  from public.orders o
  left join public.order_shipments s on s.order_id = o.id
  left join public.order_china_details c on c.order_id = o.id
  where o.id = p_order;
$$;
revoke execute on function public.order_category(uuid) from public, anon, authenticated;

alter table public.orders
  alter column status set default 'awaiting_offers',
  add column category          text check (category in (
                                 'sea', 'international_land', 'domestic_land', 'air', 'shein',
                                 'chinese_sites')),
  add column accepted_offer_id text,
  add column accepted_at       timestamptz,
  add column delivered_at      timestamptz,
  add column completed_at      timestamptz,
  add column completion_mode   public.completion_mode,
  add column cancelled_at      timestamptz,
  add column cancel_reason     text check (char_length(cancel_reason) between 3 and 300);

update public.orders set category = public.order_category(id);

alter table public.orders
  -- an accepted offer and its time come together; every status from in_progress on has one
  add constraint orders_accepted_check check (
    (accepted_offer_id is null) = (accepted_at is null)
    and (status not in ('in_progress', 'delivered', 'completed') or accepted_offer_id is not null)
  ),
  add constraint orders_delivered_check check (
    status not in ('delivered', 'completed') or delivered_at is not null
  ),
  add constraint orders_completed_check check (
    (status = 'completed') = (completed_at is not null)
    and (completed_at is null) = (completion_mode is null)
  ),
  add constraint orders_cancelled_check check (
    (status = 'cancelled') = (cancelled_at is not null)
    and (cancelled_at is null) = (cancel_reason is null)
  );

create index orders_customer_status_idx on public.orders (customer_id, status);
-- the 7-day completion job
create index orders_delivered_idx on public.orders (delivered_at) where status = 'delivered';

-- ── matches ─────────────────────────────────────────────────────────────────────────────
create table public.order_company_matches (
  order_id        uuid not null references public.orders (id) on delete cascade,
  company_id      uuid not null references public.companies (id) on delete cascade,
  matched_at      timestamptz not null default now(),
  first_viewed_at timestamptz,
  primary key (order_id, company_id)
);
comment on table public.order_company_matches is
  'MW_005: the approved companies an order was published to. Created once, at submission.';
create index order_company_matches_company_idx
  on public.order_company_matches (company_id, matched_at desc);

-- ── offers ──────────────────────────────────────────────────────────────────────────────
create sequence public.offer_ref_seq;

create table public.offers (
  id               text primary key
                   default ('OF-' || lpad(nextval('public.offer_ref_seq')::text, 6, '0'))
                   check (id ~ '^OF-[0-9]{6,}$'),
  order_id         uuid not null,
  company_id       uuid not null,
  template         public.offer_template not null,
  -- the template's optional fields, validated by the shared offerSchemas on the API (the only
  -- writer); the totals are real columns (KPIs, sorting)
  details          jsonb not null default '{}'
                   check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 16384),
  foreign_amount   numeric(14, 2) check (foreign_amount > 0),
  foreign_currency public.currency_code check (foreign_currency in ('USD', 'EUR')),
  egp_amount       numeric(14, 2) check (egp_amount > 0),
  status           public.offer_status not null default 'submitted',
  rejection_reason text check (char_length(rejection_reason) between 1 and 300),
  submitted_at     timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- the company edited it after sending ("Updated" tag for the client)
  edited_at        timestamptz,
  decided_at       timestamptz,
  client_seen_at   timestamptz,
  -- an offer exists only on an order matched to that company
  constraint offers_match_fkey foreign key (order_id, company_id)
    references public.order_company_matches (order_id, company_id) on delete cascade,
  constraint offers_order_id_fkey foreign key (order_id)
    references public.orders (id) on delete cascade,
  constraint offers_company_id_fkey foreign key (company_id)
    references public.companies (id) on delete cascade,
  constraint offers_total_check check (
    (foreign_amount is null) = (foreign_currency is null)
    and (foreign_amount is not null or egp_amount is not null)
  ),
  constraint offers_decision_check check ((status = 'submitted') = (decided_at is null)),
  constraint offers_rejection_reason_status_check
    check (rejection_reason is null or status = 'rejected')
);
comment on table public.offers is 'MW_005: company offers. Changed only through the marketplace functions.';

-- the database itself refuses a second accepted offer on an order (spec §7.3)
create unique index offers_one_accepted_per_order on public.offers (order_id) where status = 'accepted';
create index offers_company_submitted_idx on public.offers (company_id, submitted_at desc);
create index offers_company_status_idx on public.offers (company_id, status);
create index offers_order_idx on public.offers (order_id, submitted_at);

create trigger offers_set_updated_at
before update on public.offers
for each row execute function public.set_updated_at();

alter table public.orders
  add constraint orders_accepted_offer_fkey
    foreign key (accepted_offer_id) references public.offers (id);

-- ── inquiries ───────────────────────────────────────────────────────────────────────────
create sequence public.inquiry_ref_seq;

create table public.inquiries (
  id          text primary key
              default ('IQ-' || lpad(nextval('public.inquiry_ref_seq')::text, 6, '0'))
              check (id ~ '^IQ-[0-9]{6,}$'),
  offer_id    text not null references public.offers (id) on delete cascade,
  order_id    uuid not null references public.orders (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  customer_id uuid not null references public.profiles (id) on delete cascade,
  question    text not null check (char_length(question) between 5 and 1000),
  reply       text check (char_length(reply) between 10 and 2000),
  status      public.inquiry_status not null default 'awaiting_reply',
  asked_at    timestamptz not null default now(),
  replied_at  timestamptz,
  constraint inquiries_reply_status_check check (
    (status = 'replied') = (reply is not null) and (reply is null) = (replied_at is null)
  )
);
comment on table public.inquiries is 'MW_005: client questions about an offer; one final reply.';
create index inquiries_company_idx on public.inquiries (company_id, status, asked_at desc);
create index inquiries_offer_idx on public.inquiries (offer_id, asked_at);

-- ── activity events ─────────────────────────────────────────────────────────────────────
create table public.activity_events (
  id           bigint generated always as identity primary key,
  audience     public.event_audience not null,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  type         public.activity_event_type not null,
  order_id     uuid references public.orders (id) on delete cascade,
  offer_id     text references public.offers (id) on delete cascade,
  inquiry_id   text references public.inquiries (id) on delete cascade,
  actor_type   public.order_actor_type not null,
  actor_id     uuid,
  metadata     jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  created_at   timestamptz not null default now()
);
comment on table public.activity_events is 'MW_005: activity per recipient (company overview, client events).';
create index activity_events_recipient_idx on public.activity_events (recipient_id, created_at desc);

-- ── unmatched orders (spec §3: "log it so the team can see unmatched orders") ────────────
create view public.unmatched_orders
with (security_invoker = true) as
select o.id, o.reference, o.service, o.category, o.status, o.submitted_at
from public.orders o
where o.status <> 'under_review'
  and not exists (select 1 from public.order_company_matches m where m.order_id = o.id);

-- ── backend only ────────────────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['order_company_matches', 'offers', 'inquiries', 'activity_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;
revoke all on table public.unmatched_orders from anon, authenticated;
revoke all on sequence public.offer_ref_seq, public.inquiry_ref_seq from anon, authenticated;
