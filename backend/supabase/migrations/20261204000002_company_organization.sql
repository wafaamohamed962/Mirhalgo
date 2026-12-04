-- MW_006 · the company becomes an organization (spec §3) + its settings data (spec §8).
--
-- company_members          user ↔ company with a role (owner | manager | agent) and a status;
--                          exactly one owner per company; one company per user
-- company_invitations      single-use invitation tokens (only the SHA-256 hash is stored)
-- companies                + profile (display name, about AR/EN, links), contact details,
--                          offer privacy, suspension reason, member limit, deactivation
-- company_documents        + versions: expiry date, review status, history (nothing deleted)
-- company_service_changes  new activities wait here until `approve-change <id>`
-- my_company_id()          the caller's company, for RLS (membership, not the user id)
--
-- companies.id stays the founder's user id (every existing foreign key and function keeps
-- working); members are resolved through company_members.

-- ── members ─────────────────────────────────────────────────────────────────────────────
create type public.member_role as enum ('owner', 'manager', 'agent');
create type public.member_status as enum ('active', 'deactivated');
create type public.invitation_status as enum ('pending', 'accepted', 'revoked', 'expired');

create table public.company_members (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  company_id     uuid not null references public.companies (id) on delete cascade,
  role           public.member_role not null,
  status         public.member_status not null default 'active',
  invited_by     uuid references public.profiles (id) on delete set null,
  joined_at      timestamptz not null default now(),
  deactivated_at timestamptz,
  updated_at     timestamptz not null default now(),
  constraint company_members_status_check
    check ((status = 'deactivated') = (deactivated_at is not null)),
  -- the owner is never deactivated (ownership is transferred first)
  constraint company_members_owner_active_check check (role <> 'owner' or status = 'active')
);
comment on table public.company_members is
  'MW_006: company team members. Exactly one owner per company; written by the API only.';
create unique index company_members_one_owner on public.company_members (company_id)
  where role = 'owner';
create index company_members_company_idx on public.company_members (company_id, status);

create trigger company_members_set_updated_at
before update on public.company_members
for each row execute function public.set_updated_at();

-- every existing company: its founder is the owner
insert into public.company_members (user_id, company_id, role, joined_at)
select c.id, c.id, 'owner', c.created_at from public.companies c;

-- ── invitations ─────────────────────────────────────────────────────────────────────────
create table public.company_invitations (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  email            text not null check (email = lower(email) and char_length(email) between 3 and 254),
  first_name       text not null check (char_length(first_name) between 2 and 50),
  last_name        text not null check (char_length(last_name) between 2 and 50),
  role             public.member_role not null check (role <> 'owner'),
  -- SHA-256 of the random token in the link; the token itself is never stored
  token_hash       text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status           public.invitation_status not null default 'pending',
  invited_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  sent_count       smallint not null default 1 check (sent_count between 1 and 20),
  accepted_at      timestamptz,
  accepted_user_id uuid references public.profiles (id) on delete set null,
  revoked_at       timestamptz,
  constraint company_invitations_accepted_check
    check ((status = 'accepted') = (accepted_at is not null)),
  constraint company_invitations_revoked_check
    check ((status = 'revoked') = (revoked_at is not null))
);
comment on table public.company_invitations is
  'MW_006: team invitations. Single use, 7 days, only the token hash is stored.';
create unique index company_invitations_pending_email on public.company_invitations (email)
  where status = 'pending';
create index company_invitations_company_idx on public.company_invitations (company_id, created_at desc);

-- ── companies: profile, contact, privacy, suspension, limits, deactivation ──────────────
alter table public.companies
  add column display_name      text check (char_length(display_name) between 2 and 60),
  add column about_ar          text check (char_length(about_ar) between 1 and 1000),
  add column about_en          text check (char_length(about_en) between 1 and 1000),
  add column social_links      jsonb not null default '{}'
                               check (jsonb_typeof(social_links) = 'object' and pg_column_size(social_links) <= 4096),
  add column contact_email     text check (char_length(contact_email) <= 254 and contact_email = lower(contact_email)),
  add column contact_phone     text check (contact_phone ~ '^\+[1-9][0-9]{7,14}$'),
  add column operations_email  text check (char_length(operations_email) <= 254 and operations_email = lower(operations_email)),
  add column hide_offers       boolean not null default false,
  add column suspension_reason text check (suspension_reason in ('document_expired', 'administration')),
  add column max_members       smallint not null default 10 check (max_members between 1 and 100),
  add column deactivated_at    timestamptz;

update public.companies c
set display_name = left(c.legal_name, 60),
    contact_email = p.email,
    contact_phone = p.phone,
    suspension_reason = case when c.offer_submission = 'suspended' then 'administration' end
from public.profiles p
where p.id = c.id;

-- Defaults for new companies (registration) and the suspension reason kept in step with the
-- switch, so approve-company --suspend / --allow keep working unchanged.
create function public.companies_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.display_name := coalesce(new.display_name, left(new.legal_name, 60));
    select coalesce(new.contact_email, p.email), coalesce(new.contact_phone, p.phone)
      into new.contact_email, new.contact_phone
    from public.profiles p where p.id = new.id;
  end if;
  if new.offer_submission = 'allowed' then
    new.suspension_reason := null;
  elsif new.suspension_reason is null then
    new.suspension_reason := 'administration';
  end if;
  return new;
end;
$$;
create trigger companies_defaults
before insert or update of offer_submission, suspension_reason on public.companies
for each row execute function public.companies_defaults();

alter table public.companies
  add constraint companies_suspension_consistency_check
    check ((offer_submission = 'suspended') = (suspension_reason is not null));

-- a new company's founder becomes its owner
create function public.companies_add_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.company_members (user_id, company_id, role)
  values (new.id, new.id, 'owner')
  on conflict (user_id) do nothing;
  return new;
end;
$$;
revoke execute on function public.companies_add_owner() from public, anon, authenticated;
create trigger companies_add_owner
after insert on public.companies
for each row execute function public.companies_add_owner();

-- ── documents: versions, expiry, review status ──────────────────────────────────────────
alter table public.company_documents
  add column version        smallint not null default 1 check (version between 1 and 1000),
  add column status         text not null default 'approved'
                            check (status in ('approved', 'pending_review', 'superseded', 'rejected')),
  add column expires_at     date,
  add column uploaded_by    uuid references public.profiles (id) on delete set null,
  add column reviewed_at    timestamptz,
  -- expiry reminders already sent for this version: '30', '7', '0' (days before expiry)
  add column reminders_sent text[] not null default '{}';

alter table public.company_documents drop constraint company_documents_company_id_type_key;
-- one approved and at most one pending version per type; superseded versions are the history
create unique index company_documents_one_approved on public.company_documents (company_id, type)
  where status = 'approved';
create unique index company_documents_one_pending on public.company_documents (company_id, type)
  where status = 'pending_review';
create index company_documents_expiry_idx on public.company_documents (expires_at)
  where status = 'approved' and expires_at is not null;

-- ── service changes (spec §8.2) ─────────────────────────────────────────────────────────
create table public.company_service_changes (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  -- the complete services the company asked for (same shape as the API input)
  services         jsonb not null check (jsonb_typeof(services) = 'object' and pg_column_size(services) <= 16384),
  added_activities public.company_activity[] not null check (cardinality(added_activities) between 1 and 3),
  requested_by     uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  decided_at       timestamptz,
  constraint company_service_changes_decided_check check ((status = 'pending') = (decided_at is null))
);
comment on table public.company_service_changes is
  'MW_006: new activities a company asked for; not used for matching until approved (CLI).';
create unique index company_service_changes_one_pending on public.company_service_changes (company_id)
  where status = 'pending';

-- ── RLS: membership, not the user id ────────────────────────────────────────────────────
create function public.my_company_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.company_id from public.company_members m
  where m.user_id = (select auth.uid()) and m.status = 'active';
$$;
revoke execute on function public.my_company_id() from public, anon;
grant execute on function public.my_company_id() to authenticated;

drop policy "companies: owner can read" on public.companies;
create policy "companies: members can read"
on public.companies for select to authenticated
using (id = (select public.my_company_id()));

drop policy "company_services: owner can read" on public.company_services;
create policy "company_services: members can read"
on public.company_services for select to authenticated
using (company_id = (select public.my_company_id()));

drop policy "company_documents: owner can read" on public.company_documents;
create policy "company_documents: members can read"
on public.company_documents for select to authenticated
using (company_id = (select public.my_company_id()));

drop policy "company_domestic_regions: owner can read" on public.company_domestic_regions;
create policy "company_domestic_regions: members can read"
on public.company_domestic_regions for select to authenticated
using (company_id = (select public.my_company_id()));

drop policy "company_applications: owner can read" on public.company_applications;
create policy "company_applications: members can read"
on public.company_applications for select to authenticated
using (company_id = (select public.my_company_id()));

alter table public.company_members enable row level security;
revoke all on table public.company_members from anon, authenticated;
create policy "company_members: same company can read"
on public.company_members for select to authenticated
using (company_id = (select public.my_company_id()));
grant select on table public.company_members to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['company_invitations', 'company_service_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;
