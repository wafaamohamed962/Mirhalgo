-- MW_006 · shipments (§4), reviews (§6), notifications + email outbox (§9), support (§10),
-- account security (§8.4), member settings (§8.7, §8.10) and the audit log (§14).
--
-- shipment_milestones      reference: the steps of each service category (both languages)
-- shipment_updates         the company's milestones (forward only), note, file, visibility
-- shipment_documents       B/L, invoices, customs papers…; shared with the client or internal
-- reviews / review_reports one review per completed order, one company reply, reports
-- notifications            in-app, per user (members and clients); Realtime + RLS (own rows)
-- notification_preferences event × channel per user (security events are always on)
-- member_preferences       language, default currency / validity, daily summary
-- quick_replies            saved inquiry replies (per company, up to 20)
-- email_outbox             emails written with their event, sent by the worker with retries
-- support_tickets / support_messages
-- login_history, email_change_requests
-- audit_log                who changed what (settings, team, documents, privacy, billing)
-- bucket company-files     private: shipment files, reply files, ticket files

-- ── shipments ───────────────────────────────────────────────────────────────────────────
create table public.shipment_milestones (
  category text not null check (category in (
             'sea', 'international_land', 'domestic_land', 'air', 'shein', 'chinese_sites')),
  code     text not null check (code ~ '^[a-z_]{2,40}$'),
  position smallint not null check (position between 1 and 50),
  label_ar text not null check (char_length(label_ar) between 2 and 80),
  label_en text not null check (char_length(label_en) between 2 and 80),
  active   boolean not null default true,
  primary key (category, code),
  unique (category, position)
);
comment on table public.shipment_milestones is
  'MW_006: shipment progress steps per service category. "delivered" is always the last one.';

insert into public.shipment_milestones (category, code, position, label_ar, label_en)
select c.category, m.code, m.position, m.label_ar, m.label_en
from (values ('sea'), ('air')) as c (category)
cross join (values
  ('booking_confirmed', 1, 'تأكيد الحجز', 'Booking confirmed'),
  ('cargo_received', 2, 'استلام البضاعة', 'Cargo received'),
  ('departed_origin', 3, 'المغادرة من بلد المنشأ', 'Departed origin'),
  ('arrived_destination', 4, 'الوصول إلى بلد الوجهة', 'Arrived at destination'),
  ('customs_cleared', 5, 'إتمام التخليص الجمركي', 'Customs cleared'),
  ('out_for_delivery', 6, 'خرجت للتسليم', 'Out for delivery'),
  ('delivered', 7, 'تم التسليم', 'Delivered')
) as m (code, position, label_ar, label_en);

insert into public.shipment_milestones (category, code, position, label_ar, label_en) values
  ('international_land', 'booking_confirmed', 1, 'تأكيد الحجز', 'Booking confirmed'),
  ('international_land', 'loaded', 2, 'تحميل البضاعة', 'Cargo loaded'),
  ('international_land', 'departed_origin', 3, 'المغادرة من بلد المنشأ', 'Departed origin'),
  ('international_land', 'border_crossed', 4, 'عبور المنفذ الحدودي', 'Border crossed'),
  ('international_land', 'arrived_destination', 5, 'الوصول إلى بلد الوجهة', 'Arrived at destination'),
  ('international_land', 'customs_cleared', 6, 'إتمام التخليص الجمركي', 'Customs cleared'),
  ('international_land', 'delivered', 7, 'تم التسليم', 'Delivered'),
  ('domestic_land', 'booking_confirmed', 1, 'تأكيد الحجز', 'Booking confirmed'),
  ('domestic_land', 'vehicle_assigned', 2, 'تحديد المركبة', 'Vehicle assigned'),
  ('domestic_land', 'loaded', 3, 'تحميل البضاعة', 'Cargo loaded'),
  ('domestic_land', 'in_transit', 4, 'في الطريق', 'In transit'),
  ('domestic_land', 'arrived', 5, 'الوصول إلى موقع التفريغ', 'Arrived at unloading point'),
  ('domestic_land', 'delivered', 6, 'تم التسليم', 'Delivered');

insert into public.shipment_milestones (category, code, position, label_ar, label_en)
select c.category, m.code, m.position, m.label_ar, m.label_en
from (values ('shein'), ('chinese_sites')) as c (category)
cross join (values
  ('order_placed', 1, 'تنفيذ طلب الشراء', 'Order placed'),
  ('received_warehouse', 2, 'الاستلام في مستودع الصين', 'Received at the China warehouse'),
  ('departed_china', 3, 'المغادرة من الصين', 'Departed China'),
  ('arrived_egypt', 4, 'الوصول إلى مصر', 'Arrived in Egypt'),
  ('customs_cleared', 5, 'إتمام التخليص الجمركي', 'Customs cleared'),
  ('out_for_delivery', 6, 'خرجت للتسليم', 'Out for delivery'),
  ('delivered', 7, 'تم التسليم', 'Delivered')
) as m (code, position, label_ar, label_en);

create table public.shipment_updates (
  id                bigint generated always as identity primary key,
  order_id          uuid not null references public.orders (id) on delete cascade,
  company_id        uuid not null references public.companies (id) on delete cascade,
  category          text not null,
  milestone         text not null,
  note              text check (char_length(note) between 1 and 500),
  file_path         text check (char_length(file_path) <= 300),
  file_name         text check (char_length(file_name) between 1 and 255),
  file_mime         text check (file_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  file_size         integer check (file_size between 1 and 10485760),
  visible_to_client boolean not null default true,
  member_id         uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  constraint shipment_updates_milestone_fkey foreign key (category, milestone)
    references public.shipment_milestones (category, code),
  constraint shipment_updates_file_check check (
    (file_path is null) = (file_name is null) and (file_path is null) = (file_mime is null)
    and (file_path is null) = (file_size is null)
  ),
  -- a milestone is reached once per order
  unique (order_id, milestone)
);
create index shipment_updates_order_idx on public.shipment_updates (order_id, created_at);

create type public.shipment_document_type as enum (
  'bill_of_lading', 'airway_bill', 'commercial_invoice', 'customs_papers', 'packing_list',
  'delivery_note', 'other'
);

create table public.shipment_documents (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders (id) on delete cascade,
  company_id         uuid not null references public.companies (id) on delete cascade,
  type               public.shipment_document_type not null,
  storage_path       text not null unique check (char_length(storage_path) <= 300),
  original_name      text not null check (char_length(original_name) between 1 and 255),
  mime_type          text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes         integer not null check (size_bytes between 1 and 10485760),
  shared_with_client boolean not null default false,
  member_id          uuid references public.profiles (id) on delete set null,
  uploaded_at        timestamptz not null default now()
);
create index shipment_documents_order_idx on public.shipment_documents (order_id, uploaded_at);

-- ── reviews ─────────────────────────────────────────────────────────────────────────────
create sequence public.review_ref_seq;

create table public.reviews (
  id              text primary key
                  default ('RV-' || lpad(nextval('public.review_ref_seq')::text, 6, '0'))
                  check (id ~ '^RV-[0-9]{6,}$'),
  order_id        uuid not null unique references public.orders (id) on delete cascade,
  company_id      uuid not null references public.companies (id) on delete cascade,
  customer_id     uuid not null references public.profiles (id) on delete cascade,
  overall         smallint not null check (overall between 1 and 5),
  communication   smallint check (communication between 1 and 5),
  punctuality     smallint check (punctuality between 1 and 5),
  value           smallint check (value between 1 and 5),
  comment         text check (char_length(comment) between 1 and 500),
  created_at      timestamptz not null default now(),
  edited_at       timestamptz,
  reply           text check (char_length(reply) between 1 and 500),
  replied_at      timestamptz,
  reply_edited_at timestamptz,
  replied_by      uuid references public.profiles (id) on delete set null,
  company_seen_at timestamptz,
  constraint reviews_reply_consistency_check check (
    (reply is null) = (replied_at is null) and (reply_edited_at is null or reply is not null)
  )
);
comment on table public.reviews is 'MW_006: one client review per completed order; one company reply.';
create index reviews_company_idx on public.reviews (company_id, created_at desc);

create table public.review_reports (
  id         bigint generated always as identity primary key,
  review_id  text not null references public.reviews (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  member_id  uuid references public.profiles (id) on delete set null,
  reason     text check (char_length(reason) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (review_id, company_id)
);

-- ── notifications + preferences ─────────────────────────────────────────────────────────
create table public.notifications (
  id           bigint generated always as identity primary key,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  type         text not null check (type in (
                 'request_matched', 'offer_accepted', 'offer_rejected', 'offer_not_selected',
                 'offer_expired', 'inquiry_received', 'order_delivered', 'order_completed',
                 'review_received', 'document_expiring', 'document_expired', 'offers_suspended',
                 'invitation_accepted', 'member_deactivated', 'ticket_replied', 'offer_received',
                 'offer_updated', 'offer_withdrawn', 'inquiry_replied', 'shipment_updated',
                 'review_requested', 'review_replied', 'email_changed', 'password_changed',
                 'new_login')),
  -- values the UI interpolates (order / offer ids, a milestone code…); never HTML
  data         jsonb not null default '{}'
               check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 2048),
  created_at   timestamptz not null default now(),
  read_at      timestamptz
);
comment on table public.notifications is
  'MW_006: in-app notifications. Clients read their own rows (Realtime); the API marks them read.';
create index notifications_recipient_idx on public.notifications (recipient_id, id desc);
create index notifications_unread_idx on public.notifications (recipient_id) where read_at is null;

create table public.notification_preferences (
  user_id uuid not null references public.profiles (id) on delete cascade,
  type    text not null check (type ~ '^[a-z_]{3,40}$'),
  in_app  boolean not null,
  email   boolean not null,
  primary key (user_id, type)
);

create table public.member_preferences (
  user_id               uuid primary key references public.profiles (id) on delete cascade,
  language              text not null default 'ar' check (language in ('ar', 'en')),
  default_currency      public.currency_code not null default 'EGP',
  default_validity_days smallint not null default 7 check (default_validity_days between 1 and 60),
  daily_summary         boolean not null default false,
  updated_at            timestamptz not null default now()
);

create table public.quick_replies (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  position   smallint not null check (position between 1 and 20),
  title      text not null check (char_length(title) between 1 and 60),
  text       text not null check (char_length(text) between 10 and 2000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (company_id, position)
);

-- ── email outbox (spec §9.3) ────────────────────────────────────────────────────────────
create table public.email_outbox (
  id              bigint generated always as identity primary key,
  to_email        text not null check (char_length(to_email) between 3 and 254),
  user_id         uuid references public.profiles (id) on delete set null,
  template        text not null check (template ~ '^[a-z_]{3,40}$'),
  data            jsonb not null default '{}' check (pg_column_size(data) <= 8192),
  language        text not null default 'ar' check (language in ('ar', 'en')),
  status          text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts        smallint not null default 0 check (attempts between 0 and 20),
  next_attempt_at timestamptz not null default now(),
  locked_until    timestamptz,
  last_error      text check (char_length(last_error) <= 500),
  -- a job that may run twice (reminders, daily summary) dedupes on this key
  dedupe_key      text unique check (char_length(dedupe_key) <= 200),
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);
create index email_outbox_due_idx on public.email_outbox (next_attempt_at) where status = 'pending';

-- ── support (spec §10) ──────────────────────────────────────────────────────────────────
create sequence public.ticket_ref_seq;
create type public.support_category as enum ('technical', 'account', 'legal_change', 'billing', 'other');
create type public.support_status as enum ('open', 'in_progress', 'resolved');

create table public.support_tickets (
  id              text primary key
                  default ('TK-' || lpad(nextval('public.ticket_ref_seq')::text, 6, '0'))
                  check (id ~ '^TK-[0-9]{6,}$'),
  company_id      uuid not null references public.companies (id) on delete cascade,
  created_by      uuid references public.profiles (id) on delete set null,
  category        public.support_category not null,
  subject         text not null check (char_length(subject) between 3 and 120),
  order_id        uuid references public.orders (id) on delete set null,
  status          public.support_status not null default 'open',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- the last time a company member opened it (a later support reply = "new reply")
  company_seen_at timestamptz not null default now()
);
create index support_tickets_company_idx on public.support_tickets (company_id, updated_at desc);

create table public.support_messages (
  id          bigint generated always as identity primary key,
  ticket_id   text not null references public.support_tickets (id) on delete cascade,
  author_type text not null check (author_type in ('company', 'support')),
  author_id   uuid references public.profiles (id) on delete set null,
  body        text not null check (char_length(body) between 1 and 2000),
  file_path   text check (char_length(file_path) <= 300),
  file_name   text check (char_length(file_name) between 1 and 255),
  file_mime   text check (file_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  file_size   integer check (file_size between 1 and 5242880),
  created_at  timestamptz not null default now(),
  constraint support_messages_file_check check (
    (file_path is null) = (file_name is null) and (file_path is null) = (file_mime is null)
    and (file_path is null) = (file_size is null)
  )
);
create index support_messages_ticket_idx on public.support_messages (ticket_id, id);

-- ── account security (spec §8.4) ────────────────────────────────────────────────────────
create table public.login_history (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  success    boolean not null,
  ip         text check (char_length(ip) <= 64),
  user_agent text check (char_length(user_agent) <= 400),
  -- a hash of the user agent, to tell a new device from a known one
  device_key text check (device_key ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index login_history_user_idx on public.login_history (user_id, created_at desc);

create table public.email_change_requests (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  new_email  text not null check (new_email = lower(new_email) and char_length(new_email) between 3 and 254),
  code_hash  text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  attempts   smallint not null default 0 check (attempts between 0 and 10),
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index email_change_requests_user_idx on public.email_change_requests (user_id, created_at desc);

-- ── audit log (spec §14) ────────────────────────────────────────────────────────────────
create table public.audit_log (
  id         bigint generated always as identity primary key,
  company_id uuid references public.companies (id) on delete cascade,
  actor_id   uuid references public.profiles (id) on delete set null,
  action     text not null check (action ~ '^[a-z_.]{3,60}$'),
  entity_id  text check (char_length(entity_id) <= 100),
  before     jsonb check (pg_column_size(before) <= 16384),
  after      jsonb check (pg_column_size(after) <= 16384),
  ip         text check (char_length(ip) <= 64),
  created_at timestamptz not null default now()
);
create index audit_log_company_idx on public.audit_log (company_id, created_at desc);

-- ── storage: one private bucket for the MW_006 company files ────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-files', 'company-files', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "company-files bucket: backend only"
on storage.objects
as restrictive
for all
to anon, authenticated
using (bucket_id <> 'company-files')
with check (bucket_id <> 'company-files');

-- ── RLS ─────────────────────────────────────────────────────────────────────────────────
-- Notifications: each user reads their own rows (Supabase Realtime delivers only those).
alter table public.notifications enable row level security;
revoke all on table public.notifications from anon, authenticated;
create policy "notifications: recipient can read"
on public.notifications for select to authenticated
using (recipient_id = (select auth.uid()));
grant select on table public.notifications to authenticated;

-- Milestones are reference data.
alter table public.shipment_milestones enable row level security;
revoke all on table public.shipment_milestones from anon, authenticated;
create policy "shipment_milestones: anyone can read active rows"
on public.shipment_milestones for select to anon, authenticated using (active);
grant select on table public.shipment_milestones to anon, authenticated;

-- Everything else: backend only.
do $$
declare
  t text;
begin
  foreach t in array array[
    'shipment_updates', 'shipment_documents', 'reviews', 'review_reports',
    'notification_preferences', 'member_preferences', 'quick_replies', 'email_outbox',
    'support_tickets', 'support_messages', 'login_history', 'email_change_requests', 'audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;
revoke all on sequence public.review_ref_seq, public.ticket_ref_seq from anon, authenticated;

-- Realtime (spec §9.1): the notifications table, filtered by the RLS policy above.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;
