-- MW_006 · write functions. Like MW_005: each is ONE transaction, SECURITY DEFINER, executable
-- by service_role only, and raises the API ErrorCode as its message (P0001).
--
-- notifications   notify_user / notify_company + the activity_events trigger: every event a
--                 member or a client should hear about becomes an in-app notification and,
--                 when the preference allows, an email in the outbox — in the same transaction
-- team            member_context, accept_invitation, transfer_ownership, set_member_status
-- offers          submit_offer / update_offer (member, validity, terms, minor units),
--                 withdraw_offer, expire_offers, accept_offer (expired check, agreed totals,
--                 the payment step behind a flag), record_manual_payment, hide_request
-- shipments       add_shipment_update (forward only; "delivered" completes the company's part),
--                 mark_delivered (now writes the "delivered" milestone)
-- inquiries       reply_inquiry (member + one file)
-- reviews         submit_review, update_review, reply_review, update_review_reply, report_review
-- settings        apply_company_services, request/approve service changes, approve documents,
--                 document_expiry_job, deactivate_company
-- support         create_support_ticket, add_support_message
-- jobs            claim_outbox_batch, finish_outbox, queue_daily_summaries, expire_invitations
-- sessions        list_user_sessions, revoke_session, revoke_other_sessions

create function public.cairo_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Africa/Cairo')::date $$;

-- ── notifications ───────────────────────────────────────────────────────────────────────

-- One user: in-app and / or an email, by their preference (default: both). Security events
-- ignore preferences. A member who chose the daily summary gets matching requests in it only.
create function public.notify_user(p_user uuid, p_type text, p_data jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_security boolean := p_type in ('email_changed', 'password_changed', 'new_login');
  v_pref     public.notification_preferences;
  v_prefs    public.member_preferences;
  v_email    text;
begin
  select * into v_pref from public.notification_preferences
  where user_id = p_user and type = p_type;
  select * into v_prefs from public.member_preferences where user_id = p_user;

  if v_security or coalesce(v_pref.in_app, true) then
    insert into public.notifications (recipient_id, type, data) values (p_user, p_type, p_data);
  end if;

  if (v_security or coalesce(v_pref.email, true))
     and not (p_type = 'request_matched' and coalesce(v_prefs.daily_summary, false)) then
    select email into v_email from public.profiles where id = p_user;
    if v_email is not null then
      insert into public.email_outbox (to_email, user_id, template, data, language)
      values (v_email, p_user, 'notification',
              jsonb_build_object('type', p_type, 'data', p_data),
              coalesce(v_prefs.language, 'ar'));
    end if;
  end if;
end;
$$;

-- Every active member of a company.
create function public.notify_company(p_company uuid, p_type text, p_data jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  for v_user in
    select m.user_id from public.company_members m
    where m.company_id = p_company and m.status = 'active'
  loop
    perform public.notify_user(v_user, p_type, p_data);
  end loop;
end;
$$;

-- activity_events → notifications (spec §9.2). Company events reach every active member of
-- the recipient company; client events reach the client.
create function public.activity_events_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb;
begin
  v_data := jsonb_strip_nulls(jsonb_build_object(
    'orderId', (select o.reference from public.orders o where o.id = new.order_id),
    'offerId', new.offer_id,
    'inquiryId', new.inquiry_id,
    'milestone', new.metadata ->> 'milestone'
  ));
  if new.audience = 'company' then
    if new.type::text in ('request_matched', 'offer_accepted', 'offer_rejected', 'offer_not_selected',
                          'offer_expired', 'inquiry_received', 'order_delivered', 'order_completed',
                          'review_received') then
      perform public.notify_company(new.recipient_id, new.type::text, v_data);
    end if;
  elsif new.type::text in ('offer_received', 'offer_updated', 'offer_withdrawn', 'inquiry_replied',
                           'shipment_updated', 'order_delivered', 'order_completed', 'review_replied') then
    perform public.notify_user(new.recipient_id, new.type::text, v_data);
    if new.type = 'order_completed' then
      perform public.notify_user(new.recipient_id, 'review_requested', v_data);
    end if;
  end if;
  return null;
end;
$$;
create trigger activity_events_notify
after insert on public.activity_events
for each row execute function public.activity_events_notify();

-- ── team (spec §3) ──────────────────────────────────────────────────────────────────────

-- Everything the API checks on each company call, in one read.
create function public.member_context(p_user uuid)
returns table (
  company_id        uuid,
  role              public.member_role,
  member_status     public.member_status,
  company_status    public.application_status,
  deactivated       boolean,
  offer_submission  public.offer_submission_status,
  suspension_reason text
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.company_id, m.role, m.status, a.status, c.deactivated_at is not null,
         c.offer_submission, c.suspension_reason
  from public.company_members m
  join public.companies c on c.id = m.company_id
  left join public.company_applications a on a.company_id = c.id
  where m.user_id = p_user;
$$;

-- The invitee's account exists (created by the API); this joins it to the company once.
create function public.accept_invitation(p_token_hash text, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv     public.company_invitations;
  v_members integer;
  v_max     integer;
  v_owner   uuid;
begin
  select * into v_inv from public.company_invitations
  where token_hash = p_token_hash
  for update;
  if not found or v_inv.status <> 'pending' or v_inv.expires_at < now() then
    raise exception 'INVITATION_INVALID' using errcode = 'P0001';
  end if;

  select count(*), max(c.max_members) into v_members, v_max
  from public.company_members m join public.companies c on c.id = m.company_id
  where m.company_id = v_inv.company_id;
  if v_members >= coalesce(v_max, 10) then
    raise exception 'MEMBER_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  insert into public.company_members (user_id, company_id, role, invited_by)
  values (p_user, v_inv.company_id, v_inv.role, v_inv.invited_by);
  update public.company_invitations
  set status = 'accepted', accepted_at = now(), accepted_user_id = p_user
  where id = v_inv.id;

  insert into public.activity_events (audience, recipient_id, type, actor_type, actor_id)
  values ('company', v_inv.company_id, 'member_joined', 'company', p_user);
  select user_id into v_owner from public.company_members
  where company_id = v_inv.company_id and role = 'owner';
  perform public.notify_user(v_owner, 'invitation_accepted', jsonb_build_object(
    'memberName', v_inv.first_name || ' ' || v_inv.last_name));
  return v_inv.company_id;
end;
$$;

-- One owner: the current owner becomes a manager, an active manager becomes the owner.
create function public.transfer_ownership(p_company uuid, p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to public.company_members;
begin
  perform 1 from public.company_members where company_id = p_company for update;
  if not exists (select 1 from public.company_members
                 where user_id = p_from and company_id = p_company and role = 'owner') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  select * into v_to from public.company_members where user_id = p_to and company_id = p_company;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_to.role <> 'manager' or v_to.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE' using errcode = 'P0001';
  end if;
  update public.company_members set role = 'manager' where user_id = p_from;
  update public.company_members set role = 'owner' where user_id = p_to;
end;
$$;

-- Deactivate / reactivate a member (never the owner). Sessions are revoked by the API.
create function public.set_member_status(
  p_company uuid,
  p_actor   uuid,
  p_member  uuid,
  p_status  public.member_status
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.company_members;
  v_owner  uuid;
  v_name   text;
begin
  select * into v_member from public.company_members
  where user_id = p_member and company_id = p_company
  for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_member.role = 'owner' then
    raise exception 'OWNER_REQUIRED' using errcode = 'P0001';
  end if;
  if v_member.status = p_status then
    return;
  end if;
  update public.company_members
  set status = p_status, deactivated_at = case when p_status = 'deactivated' then now() end
  where user_id = p_member;
  if p_status = 'deactivated' then
    insert into public.activity_events (audience, recipient_id, type, actor_type, actor_id, metadata)
    values ('company', p_company, 'member_deactivated', 'company', p_actor,
            jsonb_build_object('memberId', p_member));
    select user_id into v_owner from public.company_members
    where company_id = p_company and role = 'owner';
    select first_name || ' ' || last_name into v_name from public.profiles where id = p_member;
    perform public.notify_user(v_owner, 'member_deactivated', jsonb_build_object('memberName', v_name));
  end if;
end;
$$;

-- ── offers ──────────────────────────────────────────────────────────────────────────────

create function public.check_offer_validity(p_valid_until date)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_valid_until is null or p_valid_until < public.cairo_today()
     or p_valid_until > public.cairo_today() + 60 then
    raise exception 'VALIDATION_ERROR' using errcode = 'P0001';
  end if;
end;
$$;

drop function public.submit_offer(uuid, text, public.offer_template, jsonb, numeric, public.currency_code, numeric);
create function public.submit_offer(
  p_company          uuid,
  p_member           uuid,
  p_reference        text,
  p_template         public.offer_template,
  p_details          jsonb,
  p_foreign_minor    bigint,
  p_foreign_currency public.currency_code,
  p_egp_minor        bigint,
  p_valid_until      date,
  p_terms            jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_id    text;
begin
  perform public.check_offer_validity(p_valid_until);
  select * into v_order from public.orders o where o.reference = p_reference;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_order := public.lock_order_for_offer(p_company, v_order.id);

  insert into public.offers (
    order_id, company_id, template, details, foreign_amount_minor, foreign_currency,
    egp_amount_minor, valid_until, terms, submitted_by, updated_by
  )
  values (
    v_order.id, p_company, p_template, p_details, p_foreign_minor, p_foreign_currency,
    p_egp_minor, p_valid_until, coalesce(p_terms, '{}'), p_member, p_member
  )
  returning id into v_id;

  update public.order_company_matches
  set first_viewed_at = coalesce(first_viewed_at, now())
  where order_id = v_order.id and company_id = p_company;
  -- offering on a hidden request shows it again
  delete from public.company_hidden_requests where order_id = v_order.id and company_id = p_company;

  if v_order.status = 'awaiting_offers' then
    update public.orders set status = 'offers_received' where id = v_order.id;
    perform public.add_order_history(v_order.id, 'offers_received', 'company', p_company);
  end if;

  perform public.add_event('company', p_company, 'offer_submitted', v_order.id, v_id, null,
                           'company', p_member);
  perform public.add_event('customer', v_order.customer_id, 'offer_received', v_order.id, v_id,
                           null, 'company', p_company);
  return v_id;
end;
$$;

drop function public.update_offer(uuid, text, jsonb, numeric, public.currency_code, numeric);
create function public.update_offer(
  p_company          uuid,
  p_member           uuid,
  p_offer            text,
  p_details          jsonb,
  p_foreign_minor    bigint,
  p_foreign_currency public.currency_code,
  p_egp_minor        bigint,
  p_valid_until      date,
  p_terms            jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.offers;
  v_order public.orders;
begin
  perform public.check_offer_validity(p_valid_until);
  select * into v_offer from public.offers f where f.id = p_offer and f.company_id = p_company;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_order := public.lock_order_for_offer(p_company, v_offer.order_id);
  select * into v_offer from public.offers f where f.id = p_offer;
  if v_offer.status <> 'submitted' then
    raise exception 'OFFER_NOT_EDITABLE' using errcode = 'P0001';
  end if;

  update public.offers
  set details = p_details,
      foreign_amount_minor = p_foreign_minor,
      foreign_currency = p_foreign_currency,
      egp_amount_minor = p_egp_minor,
      valid_until = p_valid_until,
      terms = coalesce(p_terms, '{}'),
      updated_by = p_member,
      edited_at = now()
  where id = p_offer;

  perform public.add_event('company', p_company, 'offer_updated', v_order.id, p_offer, null,
                           'company', p_member);
  perform public.add_event('customer', v_order.customer_id, 'offer_updated', v_order.id, p_offer,
                           null, 'company', p_company);
end;
$$;

-- Withdraw (spec §2.3): only while the client has not decided. Allowed while suspended
-- (withdrawing never harms the client). A repeat changes nothing.
create function public.withdraw_offer(p_company uuid, p_member uuid, p_offer text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.offers;
  v_order public.orders;
begin
  select * into v_offer from public.offers f where f.id = p_offer and f.company_id = p_company;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_order from public.orders o where o.id = v_offer.order_id for update;
  select * into v_offer from public.offers f where f.id = p_offer;
  if v_offer.status = 'withdrawn' then
    return;
  end if;
  if v_offer.status <> 'submitted' then
    raise exception 'OFFER_NOT_WITHDRAWABLE' using errcode = 'P0001';
  end if;

  update public.offers
  set status = 'withdrawn', decided_at = now(), withdrawn_at = now(),
      withdrawal_reason = p_reason, updated_by = p_member
  where id = p_offer;
  perform public.add_event('company', p_company, 'offer_withdrawn', v_order.id, p_offer, null,
                           'company', p_member);
  perform public.add_event('customer', v_order.customer_id, 'offer_withdrawn', v_order.id, p_offer,
                           null, 'company', p_company);
end;
$$;

-- The 15-minute job: open offers whose validity date has passed (Cairo) → expired.
create function public.expire_offers(p_limit integer default 500)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    select f.id, f.order_id, f.company_id from public.offers f
    where f.status = 'submitted' and f.valid_until < public.cairo_today()
    order by f.valid_until
    limit p_limit
    for update skip locked
  loop
    update public.offers set status = 'expired', decided_at = now()
    where id = r.id and status = 'submitted';
    if found then
      perform public.add_event('company', r.company_id, 'offer_expired', r.order_id, r.id, null,
                               'system', null);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Accept (MW_005 rules) + MW_006: an expired offer cannot be accepted (even before the job ran),
-- the agreed totals are copied to the order, and with payments on the order waits for payment.
drop function public.accept_offer(uuid, text, text);
create function public.accept_offer(
  p_customer        uuid,
  p_reference       text,
  p_offer           text,
  p_require_payment boolean default false
)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order  public.orders := public.lock_customer_order(p_customer, p_reference);
  v_offer  public.offers;
  v_status public.order_status := case when p_require_payment then 'awaiting_payment' else 'in_progress' end;
  r        record;
begin
  select * into v_offer from public.offers f where f.id = p_offer and f.order_id = v_order.id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_order.accepted_offer_id = p_offer then
    return v_order.status;
  end if;
  if v_order.status not in ('awaiting_offers', 'offers_received') then
    raise exception 'ORDER_NOT_OPEN' using errcode = 'P0001';
  end if;
  if v_offer.status = 'expired'
     or (v_offer.status = 'submitted' and v_offer.valid_until < public.cairo_today()) then
    raise exception 'OFFER_EXPIRED' using errcode = 'P0001';
  end if;
  if v_offer.status <> 'submitted' then
    raise exception 'OFFER_ALREADY_DECIDED' using errcode = 'P0001';
  end if;

  update public.offers set status = 'accepted', decided_at = now() where id = p_offer;
  for r in
    update public.offers
    set status = 'not_selected', decided_at = now()
    where order_id = v_order.id and status = 'submitted' and id <> p_offer
    returning id, company_id
  loop
    perform public.add_event('company', r.company_id, 'offer_not_selected', v_order.id, r.id,
                             null, 'customer', p_customer);
  end loop;

  update public.orders
  set status = v_status, accepted_offer_id = p_offer, accepted_at = now(),
      agreed_foreign_minor = v_offer.foreign_amount_minor,
      agreed_foreign_currency = v_offer.foreign_currency,
      agreed_egp_minor = v_offer.egp_amount_minor,
      payment_status = case when p_require_payment then 'pending' else 'not_required' end::public.payment_status
  where id = v_order.id;
  perform public.add_order_history(v_order.id, v_status, 'customer', p_customer);
  perform public.add_event('company', v_offer.company_id, 'offer_accepted', v_order.id, p_offer,
                           null, 'customer', p_customer);
  return v_status;
end;
$$;

-- ManualProvider (docs/payments.md): a payment entered by the team moves the order on.
create function public.record_manual_payment(
  p_reference    text,
  p_amount_minor bigint,
  p_currency     public.currency_code,
  p_provider_ref text,
  p_note         text
)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order from public.orders where reference = p_reference for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_order.status <> 'awaiting_payment' then
    raise exception 'ORDER_NOT_OPEN' using errcode = 'P0001';
  end if;
  insert into public.payment_transactions (
    provider, provider_reference, order_id, type, status, amount_minor, currency, raw_response
  )
  values ('manual', p_provider_ref, v_order.id, 'charge', 'succeeded', p_amount_minor, p_currency,
          jsonb_build_object('note', p_note));
  update public.orders set status = 'in_progress', payment_status = 'paid' where id = v_order.id;
  perform public.add_order_history(v_order.id, 'in_progress', 'system', null, 'manual_payment');
  return 'in_progress';
end;
$$;

-- "Not interested" (spec §2.1): hide / restore a matched request. Never told to the client.
create function public.hide_request(p_company uuid, p_member uuid, p_reference text, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order uuid;
begin
  select m.order_id into v_order
  from public.order_company_matches m join public.orders o on o.id = m.order_id
  where m.company_id = p_company and o.reference = p_reference;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if p_hidden then
    insert into public.company_hidden_requests (company_id, order_id, hidden_by)
    values (p_company, v_order, p_member)
    on conflict do nothing;
  else
    delete from public.company_hidden_requests where company_id = p_company and order_id = v_order;
  end if;
end;
$$;

-- ── shipments (spec §4) ─────────────────────────────────────────────────────────────────

-- The winning company's order, locked; refuses another company and closed orders.
create function public.lock_company_shipment(p_company uuid, p_reference text)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select o.* into v_order from public.orders o
  join public.offers f on f.id = o.accepted_offer_id
  where o.reference = p_reference and f.company_id = p_company
  for update of o;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return v_order;
end;
$$;

-- One milestone, forward only. "delivered" ends the company's part (MW_005 completion flow).
create function public.add_shipment_update(
  p_company   uuid,
  p_member    uuid,
  p_reference text,
  p_milestone text,
  p_note      text,
  p_visible   boolean,
  p_tracking  text,
  p_file      jsonb default null -- {path, name, mime, size}
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order    public.orders := public.lock_company_shipment(p_company, p_reference);
  v_position smallint;
  v_last     smallint;
  v_id       bigint;
begin
  if v_order.status <> 'in_progress' then
    raise exception 'SHIPMENT_NOT_ACTIVE' using errcode = 'P0001';
  end if;
  select position into v_position from public.shipment_milestones
  where category = v_order.category and code = p_milestone and active;
  if not found then
    raise exception 'VALIDATION_ERROR' using errcode = 'P0001';
  end if;
  select max(m.position) into v_last
  from public.shipment_updates u
  join public.shipment_milestones m on m.category = u.category and m.code = u.milestone
  where u.order_id = v_order.id;
  if v_last is not null and v_position <= v_last then
    raise exception 'MILESTONE_NOT_FORWARD' using errcode = 'P0001';
  end if;

  insert into public.shipment_updates (
    order_id, company_id, category, milestone, note, file_path, file_name, file_mime, file_size,
    visible_to_client, member_id
  )
  values (
    v_order.id, p_company, v_order.category, p_milestone, p_note, p_file ->> 'path',
    p_file ->> 'name', p_file ->> 'mime', (p_file ->> 'size')::integer,
    -- the delivery itself is always shared with the client
    coalesce(p_visible, true) or p_milestone = 'delivered', p_member
  )
  returning id into v_id;

  if p_tracking is not null then
    update public.orders set tracking_reference = p_tracking where id = v_order.id;
  end if;

  perform public.add_event('company', p_company, 'shipment_updated', v_order.id,
                           v_order.accepted_offer_id, null, 'company', p_member,
                           jsonb_build_object('milestone', p_milestone));
  if p_milestone = 'delivered' then
    update public.orders set status = 'delivered', delivered_at = now() where id = v_order.id;
    perform public.add_order_history(v_order.id, 'delivered', 'company', p_company);
    perform public.add_event('company', p_company, 'order_delivered', v_order.id,
                             v_order.accepted_offer_id, null, 'company', p_member);
    perform public.add_event('customer', v_order.customer_id, 'order_delivered', v_order.id,
                             v_order.accepted_offer_id, null, 'company', p_company);
  elsif coalesce(p_visible, true) then
    perform public.add_event('customer', v_order.customer_id, 'shipment_updated', v_order.id,
                             v_order.accepted_offer_id, null, 'company', p_company,
                             jsonb_build_object('milestone', p_milestone));
  end if;
  return v_id;
end;
$$;

-- "Mark as delivered" (MW_005 action, kept): the "delivered" milestone. A repeat changes nothing.
drop function public.mark_delivered(uuid, text);
create function public.mark_delivered(p_company uuid, p_member uuid, p_offer text)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.offers;
  v_order public.orders;
begin
  select * into v_offer from public.offers f where f.id = p_offer and f.company_id = p_company;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_order from public.orders o where o.id = v_offer.order_id;
  if v_offer.status <> 'accepted' or v_order.accepted_offer_id is distinct from p_offer then
    raise exception 'ORDER_NOT_IN_PROGRESS' using errcode = 'P0001';
  end if;
  if v_order.status in ('delivered', 'completed') then
    return v_order.status;
  end if;
  if v_order.status <> 'in_progress' then
    raise exception 'ORDER_NOT_IN_PROGRESS' using errcode = 'P0001';
  end if;
  perform public.add_shipment_update(p_company, p_member, v_order.reference, 'delivered', null,
                                     true, null, null);
  return 'delivered';
end;
$$;

-- ── inquiries: the member + an optional file (spec §2.4) ────────────────────────────────
drop function public.reply_inquiry(uuid, text, text);
create function public.reply_inquiry(
  p_company uuid,
  p_member  uuid,
  p_inquiry text,
  p_reply   text,
  p_file    jsonb default null -- {path, name, mime, size}
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inquiry public.inquiries;
begin
  select * into v_inquiry from public.inquiries i
  where i.id = p_inquiry and i.company_id = p_company
  for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_inquiry.status = 'replied' then
    raise exception 'INQUIRY_ALREADY_REPLIED' using errcode = 'P0001';
  end if;

  update public.inquiries
  set status = 'replied', reply = p_reply, replied_at = now(), replied_by = p_member,
      reply_file_path = p_file ->> 'path', reply_file_name = p_file ->> 'name',
      reply_file_mime = p_file ->> 'mime', reply_file_size = (p_file ->> 'size')::integer
  where id = p_inquiry;
  perform public.add_event('company', p_company, 'inquiry_replied', v_inquiry.order_id,
                           v_inquiry.offer_id, p_inquiry, 'company', p_member);
  perform public.add_event('customer', v_inquiry.customer_id, 'inquiry_replied',
                           v_inquiry.order_id, v_inquiry.offer_id, p_inquiry, 'company', p_company);
end;
$$;

-- ── reviews (spec §6) ───────────────────────────────────────────────────────────────────

create function public.submit_review(
  p_customer      uuid,
  p_reference     text,
  p_overall       smallint,
  p_communication smallint,
  p_punctuality   smallint,
  p_value         smallint,
  p_comment       text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders := public.lock_customer_order(p_customer, p_reference);
  v_company uuid;
  v_id      text;
begin
  if v_order.status <> 'completed' then
    raise exception 'REVIEW_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.reviews where order_id = v_order.id) then
    raise exception 'REVIEW_ALREADY_EXISTS' using errcode = 'P0001';
  end if;
  select f.company_id into v_company from public.offers f where f.id = v_order.accepted_offer_id;

  insert into public.reviews (
    order_id, company_id, customer_id, overall, communication, punctuality, value, comment
  )
  values (v_order.id, v_company, p_customer, p_overall, p_communication, p_punctuality, p_value,
          p_comment)
  returning id into v_id;
  perform public.add_event('company', v_company, 'review_received', v_order.id,
                           v_order.accepted_offer_id, null, 'customer', p_customer,
                           jsonb_build_object('reviewId', v_id));
  return v_id;
end;
$$;

create function public.update_review(
  p_customer      uuid,
  p_reference     text,
  p_overall       smallint,
  p_communication smallint,
  p_punctuality   smallint,
  p_value         smallint,
  p_comment       text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order  public.orders := public.lock_customer_order(p_customer, p_reference);
  v_review public.reviews;
begin
  select * into v_review from public.reviews where order_id = v_order.id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_review.created_at < now() - interval '14 days' then
    raise exception 'REVIEW_EDIT_CLOSED' using errcode = 'P0001';
  end if;
  update public.reviews
  set overall = p_overall, communication = p_communication, punctuality = p_punctuality,
      value = p_value, comment = p_comment, edited_at = now()
  where id = v_review.id;
end;
$$;

create function public.reply_review(p_company uuid, p_member uuid, p_review text, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_review public.reviews;
begin
  select * into v_review from public.reviews where id = p_review and company_id = p_company for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_review.reply is not null then
    raise exception 'REPLY_ALREADY_EXISTS' using errcode = 'P0001';
  end if;
  update public.reviews
  set reply = p_text, replied_at = now(), replied_by = p_member,
      company_seen_at = coalesce(company_seen_at, now())
  where id = p_review;
  perform public.add_event('customer', v_review.customer_id, 'review_replied', v_review.order_id,
                           null, null, 'company', p_company, jsonb_build_object('reviewId', p_review));
  perform public.add_event('company', p_company, 'review_replied', v_review.order_id, null, null,
                           'company', p_member, jsonb_build_object('reviewId', p_review));
end;
$$;

create function public.update_review_reply(p_company uuid, p_member uuid, p_review text, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_review public.reviews;
begin
  select * into v_review from public.reviews where id = p_review and company_id = p_company for update;
  if not found or v_review.reply is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_review.replied_at < now() - interval '24 hours' then
    raise exception 'REPLY_EDIT_CLOSED' using errcode = 'P0001';
  end if;
  update public.reviews
  set reply = p_text, reply_edited_at = now(), replied_by = p_member
  where id = p_review;
end;
$$;

create function public.report_review(p_company uuid, p_member uuid, p_review text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.reviews where id = p_review and company_id = p_company) then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  insert into public.review_reports (review_id, company_id, member_id, reason)
  values (p_review, p_company, p_member, p_reason)
  on conflict (review_id, company_id) do nothing;
end;
$$;

-- ── services & documents (spec §8.2, §8.3) ──────────────────────────────────────────────

-- Writes the structured services (same JSON keys as registration) + the covered regions +
-- the activities. Used for in-activity changes and for approved service changes.
create function public.apply_company_services(
  p_company     uuid,
  p_activities  public.company_activity[],
  p_services    jsonb,
  p_regions     text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.company_services;
begin
  if cardinality(array_remove(p_activities, 'other')) = 0 then
    raise exception 'ACTIVITY_REQUIRED' using errcode = 'P0001';
  end if;
  s := jsonb_populate_record(null::public.company_services, p_services);
  update public.companies set activities = p_activities where id = p_company;
  update public.company_services
  set international_modes = coalesce(s.international_modes, '{}'),
      international_scope = s.international_scope,
      international_countries = coalesce(s.international_countries, '{}'),
      international_regions = coalesce(s.international_regions, '{}'),
      domestic_all_regions = coalesce(s.domestic_all_regions, false),
      vehicle_types = coalesce(s.vehicle_types, '{}'),
      vehicle_type_other = s.vehicle_type_other,
      fleet_size = coalesce(s.fleet_size, fleet_size),
      china_sites = coalesce(s.china_sites, '{}'),
      china_site_other = s.china_site_other,
      china_services = coalesce(s.china_services, '{}')
  where company_id = p_company;
  delete from public.company_domestic_regions where company_id = p_company;
  insert into public.company_domestic_regions (company_id, country_code, region_id)
  select p_company, c.country_code, r.region_id
  from public.companies c
  cross join unnest(coalesce(p_regions, '{}')) as r (region_id)
  where c.id = p_company;
end;
$$;

-- `approve-change <id>`: the pending services become the company's services.
create function public.approve_service_change(p_change uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_change public.company_service_changes;
begin
  select * into v_change from public.company_service_changes where id = p_change for update;
  if not found or v_change.status <> 'pending' then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform public.apply_company_services(
    v_change.company_id,
    array(select jsonb_array_elements_text(v_change.services -> 'activities'))::public.company_activity[],
    v_change.services -> 'row',
    array(select jsonb_array_elements_text(coalesce(v_change.services -> 'regions', '[]')))
  );
  update public.company_service_changes set status = 'approved', decided_at = now() where id = p_change;
  return v_change.company_id;
end;
$$;

-- Lifts a document suspension when no required document is expired any more.
create function public.refresh_document_suspension(p_company uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.company_documents d
    where d.company_id = p_company and d.status = 'approved'
      and d.type in ('commercial_register', 'tax_card')
      and d.expires_at is not null and d.expires_at < public.cairo_today()
  ) then
    update public.companies
    set offer_submission = 'allowed'
    where id = p_company and suspension_reason = 'document_expired';
  end if;
end;
$$;

-- `approve-company approve-document <id>`: the pending version replaces the approved one
-- (which stays as history).
create function public.approve_company_document(p_document uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.company_documents;
begin
  select * into v_doc from public.company_documents where id = p_document for update;
  if not found or v_doc.status <> 'pending_review' then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  update public.company_documents set status = 'superseded'
  where company_id = v_doc.company_id and type = v_doc.type and status = 'approved';
  update public.company_documents set status = 'approved', reviewed_at = now() where id = p_document;
  perform public.refresh_document_suspension(v_doc.company_id);
  return v_doc.company_id;
end;
$$;

-- The daily job (spec §8.3): reminders 30 / 7 / 0 days before expiry (in-app + email, once
-- each), and a required document past its date suspends offer submission.
create function public.document_expiry_job()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r           record;
  v_today     date := public.cairo_today();
  v_days      integer;
  v_step      text;
  v_reminders integer := 0;
  v_suspended integer := 0;
  v_ops       text;
begin
  for r in
    select d.id, d.company_id, d.type, d.expires_at, d.reminders_sent
    from public.company_documents d
    join public.companies c on c.id = d.company_id and c.deactivated_at is null
    where d.status = 'approved' and d.expires_at is not null
      and d.expires_at <= v_today + 30
    for update of d skip locked
  loop
    v_days := r.expires_at - v_today;
    v_step := case when v_days <= 0 then '0' when v_days <= 7 then '7' else '30' end;
    if not (v_step = any (r.reminders_sent)) then
      update public.company_documents
      set reminders_sent = array_append(reminders_sent, v_step) where id = r.id;
      perform public.notify_company(
        r.company_id,
        case when v_days < 0 then 'document_expired' else 'document_expiring' end,
        jsonb_build_object('documentType', r.type, 'days', greatest(v_days, 0)));
      select coalesce(c.operations_email, c.contact_email) into v_ops
      from public.companies c where c.id = r.company_id;
      if v_ops is not null then
        insert into public.email_outbox (to_email, template, data, dedupe_key)
        values (v_ops, 'notification',
                jsonb_build_object('type', case when v_days < 0 then 'document_expired' else 'document_expiring' end,
                                   'data', jsonb_build_object('documentType', r.type, 'days', greatest(v_days, 0))),
                'doc:' || r.id || ':' || v_step)
        on conflict (dedupe_key) do nothing;
      end if;
      v_reminders := v_reminders + 1;
    end if;

    if v_days < 0 and r.type in ('commercial_register', 'tax_card') then
      update public.companies
      set offer_submission = 'suspended', suspension_reason = 'document_expired'
      where id = r.company_id and offer_submission = 'allowed';
      if found then
        perform public.notify_company(r.company_id, 'offers_suspended',
                                      jsonb_build_object('documentType', r.type));
        v_suspended := v_suspended + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('reminders', v_reminders, 'suspended', v_suspended);
end;
$$;

-- Danger zone (spec §8.12): no active shipments; open offers are withdrawn; data is kept.
create function public.deactivate_company(p_company uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform 1 from public.companies where id = p_company for update;
  if exists (
    select 1 from public.orders o join public.offers f on f.id = o.accepted_offer_id
    where f.company_id = p_company and o.status in ('awaiting_payment', 'in_progress', 'delivered')
  ) then
    raise exception 'ACTIVE_SHIPMENTS_EXIST' using errcode = 'P0001';
  end if;
  for r in select f.id from public.offers f where f.company_id = p_company and f.status = 'submitted'
  loop
    perform public.withdraw_offer(p_company, p_actor, r.id, null);
  end loop;
  update public.companies set deactivated_at = now() where id = p_company;
end;
$$;

-- ── support (spec §10) ──────────────────────────────────────────────────────────────────

create function public.create_support_ticket(
  p_company  uuid,
  p_member   uuid,
  p_category public.support_category,
  p_subject  text,
  p_order    text,
  p_body     text,
  p_file     jsonb default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order uuid;
  v_id    text;
begin
  if p_order is not null then
    -- an order the company is matched with; anything else is ignored
    select o.id into v_order from public.orders o
    join public.order_company_matches m on m.order_id = o.id and m.company_id = p_company
    where o.reference = p_order;
  end if;
  insert into public.support_tickets (company_id, created_by, category, subject, order_id)
  values (p_company, p_member, p_category, p_subject, v_order)
  returning id into v_id;
  insert into public.support_messages (ticket_id, author_type, author_id, body, file_path, file_name, file_mime, file_size)
  values (v_id, 'company', p_member, p_body, p_file ->> 'path', p_file ->> 'name', p_file ->> 'mime',
          (p_file ->> 'size')::integer);
  return v_id;
end;
$$;

-- A company message reopens a resolved ticket; a support reply (CLI) notifies the company.
create function public.add_support_message(
  p_ticket      text,
  p_author_type text,
  p_author      uuid,
  p_body        text,
  p_file        jsonb default null,
  p_status      public.support_status default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
  v_id     bigint;
begin
  select * into v_ticket from public.support_tickets where id = p_ticket for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  insert into public.support_messages (ticket_id, author_type, author_id, body, file_path, file_name, file_mime, file_size)
  values (p_ticket, p_author_type, p_author, p_body, p_file ->> 'path', p_file ->> 'name',
          p_file ->> 'mime', (p_file ->> 'size')::integer)
  returning id into v_id;
  update public.support_tickets
  set updated_at = now(),
      status = coalesce(p_status, case
        when p_author_type = 'company' and status = 'resolved' then 'open'
        when p_author_type = 'support' and status = 'open' then 'in_progress'
        else status end::public.support_status),
      company_seen_at = case when p_author_type = 'company' then now() else company_seen_at end
  where id = p_ticket;
  if p_author_type = 'support' then
    perform public.notify_company(v_ticket.company_id, 'ticket_replied',
                                  jsonb_build_object('ticketId', p_ticket));
  end if;
  return v_id;
end;
$$;

-- ── jobs ────────────────────────────────────────────────────────────────────────────────

-- The outbox worker takes a batch (a crashed worker's batch is retried after 5 minutes).
create function public.claim_outbox_batch(p_limit integer default 20)
returns setof public.email_outbox
language sql
security definer
set search_path = ''
as $$
  update public.email_outbox e
  set status = 'sending', locked_until = now() + interval '5 minutes', attempts = e.attempts + 1
  where e.id in (
    select o.id from public.email_outbox o
    where (o.status = 'pending' and o.next_attempt_at <= now())
       or (o.status = 'sending' and o.locked_until < now())
    order by o.id
    limit p_limit
    for update skip locked
  )
  returning e.*;
$$;

-- Sent, or back to pending with backoff (1, 5, 30 min, 2 h, 12 h); failed after 6 attempts.
create function public.finish_outbox(p_id bigint, p_ok boolean, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.email_outbox
  set status = case when p_ok then 'sent' when attempts >= 6 then 'failed' else 'pending' end,
      sent_at = case when p_ok then now() end,
      locked_until = null,
      last_error = case when p_ok then null else left(p_error, 500) end,
      next_attempt_at = now() + case attempts
        when 1 then interval '1 minute' when 2 then interval '5 minutes'
        when 3 then interval '30 minutes' when 4 then interval '2 hours'
        else interval '12 hours' end
  where id = p_id;
$$;

-- 9:00 Cairo: one email per member who chose the summary, with the requests matched to the
-- company in the last 24 hours. The dedupe key makes a second run that day a no-op.
create function public.queue_daily_summaries()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with members as (
    select m.user_id, m.company_id, p.email, coalesce(mp.language, 'ar') as language,
           (select count(*) from public.order_company_matches x
            where x.company_id = m.company_id and x.matched_at >= now() - interval '24 hours') as matched
    from public.company_members m
    join public.member_preferences mp on mp.user_id = m.user_id and mp.daily_summary
    join public.profiles p on p.id = m.user_id
    join public.companies c on c.id = m.company_id and c.deactivated_at is null
    where m.status = 'active'
  ),
  queued as (
    insert into public.email_outbox (to_email, user_id, template, data, language, dedupe_key)
    select email, user_id, 'daily_summary', jsonb_build_object('count', matched), language,
           'summary:' || user_id || ':' || public.cairo_today()
    from members where matched > 0
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select count(*) into v_count from queued;
  return v_count;
end;
$$;

create function public.expire_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.company_invitations set status = 'expired'
  where status = 'pending' and expires_at < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ── sessions (spec §8.4): Supabase Auth sessions of one user ────────────────────────────
create function public.list_user_sessions(p_user uuid)
returns table (id uuid, created_at timestamptz, last_active_at timestamptz, user_agent text, ip text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.created_at, coalesce(s.refreshed_at::timestamptz, s.updated_at, s.created_at),
         s.user_agent, host(s.ip)
  from auth.sessions s
  where s.user_id = p_user and (s.not_after is null or s.not_after > now())
  order by 3 desc;
$$;

create function public.revoke_session(p_user uuid, p_session uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.refresh_tokens where session_id = p_session and user_id = p_user::text;
  delete from auth.sessions where id = p_session and user_id = p_user;
  return found;
end;
$$;

create function public.revoke_other_sessions(p_user uuid, p_keep uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from auth.refresh_tokens
  where user_id = p_user::text and session_id is distinct from p_keep;
  delete from auth.sessions where user_id = p_user and id is distinct from p_keep;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ── submit_order: the MW_005 function with target prices in minor units ─────────────────
create or replace function public.submit_order(
  p_customer_id     uuid,
  p_order           jsonb,
  p_attachments     jsonb,
  p_idempotency_key uuid,
  p_payload_hash    text
)
returns table (order_id uuid, reference text, balance_after integer, replayed boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_before   integer;
  v_existing record;
  v_order    uuid;
  v_ref      text;
  v_product  jsonb;
  v_pid      bigint;
  v_service  public.service_type := (p_order -> 'order' ->> 'service')::public.service_type;
  v_files    integer := jsonb_array_length(coalesce(p_attachments, '[]'));
begin
  if (select role from public.profiles where id = p_customer_id) is distinct from 'customer' then
    raise exception 'only customers can submit orders' using errcode = 'check_violation';
  end if;

  select balance into v_before
  from public.customer_balances
  where customer_id = p_customer_id
  for update;

  select o.id, o.reference, o.payload_hash into v_existing
  from public.orders o
  where o.customer_id = p_customer_id and o.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.payload_hash <> p_payload_hash then
      raise exception 'IDEMPOTENCY_KEY_REUSED' using errcode = 'P0001';
    end if;
    return query
      select v_existing.id, v_existing.reference,
             (select l.after from public.balance_ledger l where l.unique_key = 'order:' || v_existing.id),
             true;
    return;
  end if;

  if coalesce(v_before, 0) <= 0 then
    raise exception 'NO_BALANCE' using errcode = 'P0001';
  end if;

  insert into public.orders (
    customer_id, service, contact_name, contact_phone, contact_whatsapp, client_type,
    business_name, notes, accuracy_confirmed_at, form_version, idempotency_key, payload_hash
  )
  select p_customer_id, r.service, r.contact_name, r.contact_phone, r.contact_whatsapp,
         r.client_type, r.business_name, r.notes, now(), r.form_version, p_idempotency_key,
         p_payload_hash
  from jsonb_populate_record(null::public.orders, p_order -> 'order') r
  returning id, reference into v_order, v_ref;

  if jsonb_typeof(p_order -> 'shipment') = 'object' then
    insert into public.order_shipments
    select (jsonb_populate_record(null::public.order_shipments,
              (p_order -> 'shipment') || jsonb_build_object('order_id', v_order))).*;
  end if;

  insert into public.order_container_groups (
    order_id, position, container_type_id, count, description, weight_value, weight_unit,
    shipping_line_id, shipping_line_other, target_price_minor, target_currency
  )
  select v_order, g.position, g.container_type_id, g.count, g.description, g.weight_value,
         g.weight_unit, g.shipping_line_id, g.shipping_line_other, g.target_price_minor, g.target_currency
  from jsonb_populate_recordset(null::public.order_container_groups,
                                coalesce(p_order -> 'container_groups', '[]')) g;

  insert into public.order_truck_groups (
    order_id, position, truck_type_id, count, description, weight_value, weight_unit
  )
  select v_order, g.position, g.truck_type_id, g.count, g.description, g.weight_value, g.weight_unit
  from jsonb_populate_recordset(null::public.order_truck_groups,
                                coalesce(p_order -> 'truck_groups', '[]')) g;

  insert into public.order_cargo_items (
    order_id, position, description, weight_value, weight_unit, cartons, length_cm, width_cm,
    height_cm, cbm, volumetric_kg, hazardous
  )
  select v_order, i.position, i.description, i.weight_value, i.weight_unit, i.cartons,
         i.length_cm, i.width_cm, i.height_cm, i.cbm, i.volumetric_kg, i.hazardous
  from jsonb_populate_recordset(null::public.order_cargo_items,
                                coalesce(p_order -> 'cargo_items', '[]')) i;

  if jsonb_typeof(p_order -> 'china') = 'object' then
    insert into public.order_china_details
    select (jsonb_populate_record(null::public.order_china_details,
              (p_order -> 'china') || jsonb_build_object('order_id', v_order))).*;
  end if;

  for v_product in select * from jsonb_array_elements(coalesce(p_order -> 'china_products', '[]'))
  loop
    insert into public.order_china_products (order_id, position, url, name, quantity, notes)
    select v_order, p.position, p.url, p.name, p.quantity, p.notes
    from jsonb_populate_record(null::public.order_china_products, v_product) p
    returning id into v_pid;

    insert into public.order_china_product_variants (product_id, kind, position, value, quantity)
    select v_pid, v.kind, v.position, v.value, v.quantity
    from jsonb_populate_recordset(null::public.order_china_product_variants,
                                  coalesce(v_product -> 'variants', '[]')) v;
  end loop;

  if v_files > 20
     or (select count(distinct a.upload_id) from jsonb_to_recordset(coalesce(p_attachments, '[]'))
           as a (upload_id uuid)) <> v_files
     or exists (
       select 1
       from jsonb_to_recordset(coalesce(p_attachments, '[]'))
         as a (upload_id uuid, slot public.attachment_slot, item_position integer)
       left join public.order_uploads u on u.id = a.upload_id
       where u.id is null
          or u.customer_id <> p_customer_id
          or u.order_id is not null
          or u.purpose::text <> case a.slot
               when 'cargo_packing_list' then 'packing_list'
               when 'packing_list' then 'packing_list'
               when 'msds' then 'msds'
               when 'item_msds' then 'msds'
               when 'commercial_invoice' then 'invoice'
               when 'screenshot' then 'screenshot'
               else 'document'
             end
          or (a.slot = 'item_msds') <> (a.item_position is not null)
     ) then
    raise exception 'INVALID_ATTACHMENT' using errcode = 'P0001';
  end if;

  update public.order_uploads u
  set order_id = v_order,
      slot = a.slot,
      draft_id = null,
      cargo_item_id = (select ci.id from public.order_cargo_items ci
                       where ci.order_id = v_order and ci.position = a.item_position)
  from jsonb_to_recordset(coalesce(p_attachments, '[]'))
    as a (upload_id uuid, slot public.attachment_slot, item_position integer)
  where u.id = a.upload_id;

  insert into public.balance_ledger (
    customer_id, type, order_id, before, after, reason, actor_type, actor_id, unique_key
  )
  values (
    p_customer_id, 'consume', v_order, v_before, v_before - 1, 'order_submitted', 'customer',
    p_customer_id, 'order:' || v_order
  );
  update public.customer_balances
  set balance = v_before - 1, updated_at = now()
  where customer_id = p_customer_id;

  update public.orders set category = public.order_category(v_order) where id = v_order;
  insert into public.order_status_history (order_id, status, actor_type, actor_id)
  values (v_order, 'awaiting_offers', 'customer', p_customer_id);
  perform public.match_order(v_order);
  delete from public.order_drafts d where d.customer_id = p_customer_id and d.service = v_service;

  return query select v_order, v_ref, v_before - 1, false;
end;
$$;

-- A company setting change shown in the activity log with the member's name (spec §8.8).
create function public.add_company_activity(
  p_company  uuid,
  p_type     public.activity_event_type,
  p_actor    uuid,
  p_metadata jsonb default '{}'
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_events (audience, recipient_id, type, actor_type, actor_id, metadata)
  values ('company', p_company, p_type, 'company', p_actor, p_metadata);
$$;

-- ── service role only ───────────────────────────────────────────────────────────────────
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.cairo_today()',
    'public.add_company_activity(uuid, public.activity_event_type, uuid, jsonb)',
    'public.notify_user(uuid, text, jsonb)',
    'public.notify_company(uuid, text, jsonb)',
    'public.activity_events_notify()',
    'public.member_context(uuid)',
    'public.accept_invitation(text, uuid)',
    'public.transfer_ownership(uuid, uuid, uuid)',
    'public.set_member_status(uuid, uuid, uuid, public.member_status)',
    'public.check_offer_validity(date)',
    'public.submit_offer(uuid, uuid, text, public.offer_template, jsonb, bigint, public.currency_code, bigint, date, jsonb)',
    'public.update_offer(uuid, uuid, text, jsonb, bigint, public.currency_code, bigint, date, jsonb)',
    'public.withdraw_offer(uuid, uuid, text, text)',
    'public.expire_offers(integer)',
    'public.accept_offer(uuid, text, text, boolean)',
    'public.record_manual_payment(text, bigint, public.currency_code, text, text)',
    'public.hide_request(uuid, uuid, text, boolean)',
    'public.lock_company_shipment(uuid, text)',
    'public.add_shipment_update(uuid, uuid, text, text, text, boolean, text, jsonb)',
    'public.mark_delivered(uuid, uuid, text)',
    'public.reply_inquiry(uuid, uuid, text, text, jsonb)',
    'public.submit_review(uuid, text, smallint, smallint, smallint, smallint, text)',
    'public.update_review(uuid, text, smallint, smallint, smallint, smallint, text)',
    'public.reply_review(uuid, uuid, text, text)',
    'public.update_review_reply(uuid, uuid, text, text)',
    'public.report_review(uuid, uuid, text, text)',
    'public.apply_company_services(uuid, public.company_activity[], jsonb, text[])',
    'public.approve_service_change(uuid)',
    'public.refresh_document_suspension(uuid)',
    'public.approve_company_document(uuid)',
    'public.document_expiry_job()',
    'public.deactivate_company(uuid, uuid)',
    'public.create_support_ticket(uuid, uuid, public.support_category, text, text, text, jsonb)',
    'public.add_support_message(text, text, uuid, text, jsonb, public.support_status)',
    'public.claim_outbox_batch(integer)',
    'public.finish_outbox(bigint, boolean, text)',
    'public.queue_daily_summaries()',
    'public.expire_invitations()',
    'public.list_user_sessions(uuid)',
    'public.revoke_session(uuid, uuid)',
    'public.revoke_other_sessions(uuid, uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
