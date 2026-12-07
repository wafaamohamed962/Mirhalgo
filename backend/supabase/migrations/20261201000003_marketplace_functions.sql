-- MW_005 · marketplace functions (spec §7.3). Each one is ONE transaction, SECURITY DEFINER,
-- executable by service_role only (the API). Errors are raised as the API error code
-- (P0001 + message = ErrorCode), mapped by the API.
--
-- submit_order            now starts at awaiting_offers, stores the category and matches
-- match_order             the approved companies whose services cover the order (spec §3)
-- submit_offer / update_offer / accept_offer / reject_offer
-- cancel_order / mark_delivered / complete_order / confirm_receipt / complete_overdue_orders
-- ask_inquiry / reply_inquiry
-- company_requests / company_dashboard_stats / customer_orders   reads for the API
--
-- Every order status change writes order_status_history; every change a company or the client
-- should see writes activity_events.

-- ── helpers ─────────────────────────────────────────────────────────────────────────────

create function public.add_event(
  p_audience  public.event_audience,
  p_recipient uuid,
  p_type      public.activity_event_type,
  p_order     uuid,
  p_offer     text,
  p_inquiry   text,
  p_actor     public.order_actor_type,
  p_actor_id  uuid,
  p_metadata  jsonb default '{}'
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_events (
    audience, recipient_id, type, order_id, offer_id, inquiry_id, actor_type, actor_id, metadata
  )
  values (p_audience, p_recipient, p_type, p_order, p_offer, p_inquiry, p_actor, p_actor_id, p_metadata);
$$;

create function public.add_order_history(
  p_order    uuid,
  p_status   public.order_status,
  p_actor    public.order_actor_type,
  p_actor_id uuid,
  p_note     text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.order_status_history (order_id, status, actor_type, actor_id, note)
  values (p_order, p_status, p_actor, p_actor_id, p_note);
$$;

-- Locks the client's own order (FOR UPDATE): every client action starts here, so concurrent
-- actions on one order run one after the other.
create function public.lock_customer_order(p_customer uuid, p_reference text)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order
  from public.orders o
  where o.reference = p_reference and o.customer_id = p_customer
  for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return v_order;
end;
$$;

-- ── matching (spec §3) ──────────────────────────────────────────────────────────────────
-- Every approved company, offer submission allowed, whose services cover the order:
--   international: activity + mode + scope covering the order's scope (plan answer:
--                  shipping → shipping|both, customs → customs|both, both → both)
--   domestic:      activity + the loading region (or all regions of the company's country)
--   china:         activity + the site (SHEIN or the Chinese site)
create function public.match_order(p_order uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with matched as (
    insert into public.order_company_matches (order_id, company_id)
    select o.id, c.id
    from public.orders o
    cross join public.companies c
    join public.company_applications a on a.company_id = c.id and a.status = 'approved'
    join public.company_services s on s.company_id = c.id
    left join public.order_shipments sh on sh.order_id = o.id
    left join public.order_china_details ch on ch.order_id = o.id
    where o.id = p_order
      and c.offer_submission = 'allowed'
      and case o.service
        when 'international' then
          'international' = any (c.activities)
          and sh.mode::text::public.international_mode = any (s.international_modes)
          and case sh.service_scope
                when 'shipping' then s.international_scope in ('shipping', 'both')
                when 'customs' then s.international_scope in ('customs', 'both')
                else s.international_scope = 'both'
              end
        when 'domestic' then
          'domestic' = any (c.activities)
          and (
            exists (select 1 from public.company_domestic_regions r
                    where r.company_id = c.id and r.region_id = sh.origin_region_id)
            or (s.domestic_all_regions
                and exists (select 1 from public.regions g
                            where g.id = sh.origin_region_id and g.country_code = c.country_code))
          )
        when 'china' then
          'china' = any (c.activities)
          and (case ch.source when 'shein' then 'shein' else ch.chinese_site::text end)::public.china_site
              = any (s.china_sites)
        else false
      end
    on conflict do nothing
    returning order_id, company_id
  ),
  events as (
    insert into public.activity_events (audience, recipient_id, type, order_id, actor_type)
    select 'company', m.company_id, 'request_matched', m.order_id, 'system'
    from matched m
    returning 1
  )
  select count(*) into v_count from events;
  return v_count;
end;
$$;

-- ── submit_order: the MW_003 function with the MW_005 step 5 ───────────────────────────
create or replace function public.submit_order(
  p_customer_id     uuid,
  p_order           jsonb, -- {order, shipment?, container_groups, truck_groups, cargo_items, china?, china_products}
  p_attachments     jsonb, -- [{upload_id, slot, item_position?}]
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

  -- 1. lock the balance first: concurrent submits of this customer wait here, so a retry with
  --    the same key finds the first order and two tabs can never both spend the last request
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

  -- 2. the order and its rows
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
    shipping_line_id, shipping_line_other, target_price, target_currency
  )
  select v_order, g.position, g.container_type_id, g.count, g.description, g.weight_value,
         g.weight_unit, g.shipping_line_id, g.shipping_line_other, g.target_price, g.target_currency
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

  -- 3. attachments: this customer's, not in another order, the expected purpose per slot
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

  -- 4. one request consumed, once per order (unique key)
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

  -- 5. first status (MW_005: no admin step, visible to matched companies at once), the
  --    category, the company matches + their events, and the draft of this service is done
  update public.orders set category = public.order_category(v_order) where id = v_order;
  insert into public.order_status_history (order_id, status, actor_type, actor_id)
  values (v_order, 'awaiting_offers', 'customer', p_customer_id);
  perform public.match_order(v_order);
  delete from public.order_drafts d where d.customer_id = p_customer_id and d.service = v_service;

  return query select v_order, v_ref, v_before - 1, false;
end;
$$;

-- ── offers (spec §7.3) ──────────────────────────────────────────────────────────────────

-- Checks shared by submit + edit: approved, allowed, matched, order open. Locks the order.
create function public.lock_order_for_offer(p_company uuid, p_order uuid)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order from public.orders o where o.id = p_order for update;
  if not found or not exists (
    select 1 from public.order_company_matches m
    where m.order_id = p_order and m.company_id = p_company
  ) then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.companies c
    join public.company_applications a on a.company_id = c.id
    where c.id = p_company and a.status = 'approved' and c.offer_submission = 'allowed'
  ) then
    raise exception 'OFFER_SUBMISSION_SUSPENDED' using errcode = 'P0001';
  end if;
  if v_order.status not in ('awaiting_offers', 'offers_received') then
    raise exception 'ORDER_NOT_OPEN' using errcode = 'P0001';
  end if;
  return v_order;
end;
$$;

create function public.submit_offer(
  p_company          uuid,
  p_reference        text,
  p_template         public.offer_template,
  p_details          jsonb,
  p_foreign_amount   numeric,
  p_foreign_currency public.currency_code,
  p_egp_amount       numeric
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
  select * into v_order from public.orders o where o.reference = p_reference;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_order := public.lock_order_for_offer(p_company, v_order.id);

  insert into public.offers (
    order_id, company_id, template, details, foreign_amount, foreign_currency, egp_amount
  )
  values (
    v_order.id, p_company, p_template, p_details, p_foreign_amount, p_foreign_currency,
    p_egp_amount
  )
  returning id into v_id;

  -- opening a request also counts as viewing it
  update public.order_company_matches
  set first_viewed_at = coalesce(first_viewed_at, now())
  where order_id = v_order.id and company_id = p_company;

  if v_order.status = 'awaiting_offers' then
    update public.orders set status = 'offers_received' where id = v_order.id;
    perform public.add_order_history(v_order.id, 'offers_received', 'company', p_company);
  end if;

  perform public.add_event('company', p_company, 'offer_submitted', v_order.id, v_id, null,
                           'company', p_company);
  perform public.add_event('customer', v_order.customer_id, 'offer_received', v_order.id, v_id,
                           null, 'company', p_company);
  return v_id;
end;
$$;

-- Edit: only `submitted` offers on an open order (MW_004 rule), never while suspended.
create function public.update_offer(
  p_company          uuid,
  p_offer            text,
  p_details          jsonb,
  p_foreign_amount   numeric,
  p_foreign_currency public.currency_code,
  p_egp_amount       numeric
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
  select * into v_offer from public.offers f where f.id = p_offer and f.company_id = p_company;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_order := public.lock_order_for_offer(p_company, v_offer.order_id);
  -- re-read under the order lock: an acceptance may have just changed it
  select * into v_offer from public.offers f where f.id = p_offer;
  if v_offer.status <> 'submitted' then
    raise exception 'OFFER_NOT_EDITABLE' using errcode = 'P0001';
  end if;

  update public.offers
  set details = p_details,
      foreign_amount = p_foreign_amount,
      foreign_currency = p_foreign_currency,
      egp_amount = p_egp_amount,
      edited_at = now()
  where id = p_offer;

  perform public.add_event('company', p_company, 'offer_updated', v_order.id, p_offer, null,
                           'company', p_company);
  perform public.add_event('customer', v_order.customer_id, 'offer_updated', v_order.id, p_offer,
                           null, 'company', p_company);
end;
$$;

-- Accept: final (spec §1 decision 3). The order row lock + the unique index make two accepted
-- offers impossible; a repeat of the same acceptance changes nothing.
create function public.accept_offer(p_customer uuid, p_reference text, p_offer text)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders := public.lock_customer_order(p_customer, p_reference);
  v_offer public.offers;
  r       record;
begin
  select * into v_offer from public.offers f where f.id = p_offer and f.order_id = v_order.id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_order.accepted_offer_id = p_offer then
    return v_order.status; -- the same acceptance again: nothing changes
  end if;
  if v_order.status not in ('awaiting_offers', 'offers_received') then
    raise exception 'ORDER_NOT_OPEN' using errcode = 'P0001';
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
  set status = 'in_progress', accepted_offer_id = p_offer, accepted_at = now()
  where id = v_order.id;
  perform public.add_order_history(v_order.id, 'in_progress', 'customer', p_customer);
  perform public.add_event('company', v_offer.company_id, 'offer_accepted', v_order.id, p_offer,
                           null, 'customer', p_customer);
  return 'in_progress';
end;
$$;

-- Reject: explicit, with an optional reason. The order stays open (plan §5 Q7).
create function public.reject_offer(
  p_customer  uuid,
  p_reference text,
  p_offer     text,
  p_reason    text
)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders := public.lock_customer_order(p_customer, p_reference);
  v_offer public.offers;
begin
  select * into v_offer from public.offers f where f.id = p_offer and f.order_id = v_order.id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_offer.status = 'rejected' then
    return v_order.status; -- already rejected: nothing changes
  end if;
  if v_order.status not in ('awaiting_offers', 'offers_received') then
    raise exception 'ORDER_NOT_OPEN' using errcode = 'P0001';
  end if;
  if v_offer.status <> 'submitted' then
    raise exception 'OFFER_ALREADY_DECIDED' using errcode = 'P0001';
  end if;

  update public.offers
  set status = 'rejected', decided_at = now(), rejection_reason = p_reason
  where id = p_offer;
  perform public.add_event('company', v_offer.company_id, 'offer_rejected', v_order.id, p_offer,
                           null, 'customer', p_customer);
  return v_order.status;
end;
$$;

-- ── order actions ───────────────────────────────────────────────────────────────────────

-- Cancel: only before acceptance; open offers close; the request is never restored.
create function public.cancel_order(p_customer uuid, p_reference text, p_reason text)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders := public.lock_customer_order(p_customer, p_reference);
  r       record;
begin
  if v_order.status = 'cancelled' then
    return 'cancelled';
  end if;
  if v_order.status not in ('awaiting_offers', 'offers_received') then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;

  for r in
    update public.offers
    set status = 'order_cancelled', decided_at = now()
    where order_id = v_order.id and status = 'submitted'
    returning id, company_id
  loop
    perform public.add_event('company', r.company_id, 'order_cancelled', v_order.id, r.id, null,
                             'customer', p_customer);
  end loop;

  update public.orders
  set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason
  where id = v_order.id;
  perform public.add_order_history(v_order.id, 'cancelled', 'customer', p_customer, p_reason);
  return 'cancelled';
end;
$$;

-- The winning company marks the shipment delivered.
create function public.mark_delivered(p_company uuid, p_offer text)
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
  select * into v_order from public.orders o where o.id = v_offer.order_id for update;
  if v_offer.status <> 'accepted' or v_order.accepted_offer_id is distinct from p_offer then
    raise exception 'ORDER_NOT_IN_PROGRESS' using errcode = 'P0001';
  end if;
  if v_order.status in ('delivered', 'completed') then
    return v_order.status; -- already done: nothing changes
  end if;
  if v_order.status <> 'in_progress' then
    raise exception 'ORDER_NOT_IN_PROGRESS' using errcode = 'P0001';
  end if;

  update public.orders set status = 'delivered', delivered_at = now() where id = v_order.id;
  perform public.add_order_history(v_order.id, 'delivered', 'company', p_company);
  perform public.add_event('company', p_company, 'order_delivered', v_order.id, p_offer, null,
                           'company', p_company);
  perform public.add_event('customer', v_order.customer_id, 'order_delivered', v_order.id,
                           p_offer, null, 'company', p_company);
  return 'delivered';
end;
$$;

-- Complete: the client confirms receipt (manual) or the 7-day job (auto). The request balance
-- goes back to 5 through the ledger, once per order (unique key), never lowering it.
create function public.complete_order(p_order uuid, p_mode public.completion_mode)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order  public.orders;
  v_offer  public.offers;
  v_before integer;
  v_target integer := 5; -- MARKETPLACE_RULES.balanceResetTo
  v_actor  public.order_actor_type := case p_mode when 'manual' then 'customer' else 'system' end;
  v_actor_id uuid;
begin
  select * into v_order from public.orders o where o.id = p_order for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' then
    return 'completed';
  end if;
  if v_order.status <> 'delivered' then
    raise exception 'ORDER_NOT_DELIVERED' using errcode = 'P0001';
  end if;
  v_actor_id := case p_mode when 'manual' then v_order.customer_id end;

  update public.orders
  set status = 'completed', completed_at = now(), completion_mode = p_mode
  where id = p_order;
  perform public.add_order_history(p_order, 'completed', v_actor, v_actor_id,
                                   case p_mode when 'auto' then 'auto_complete_7_days' end);

  -- balance: lock, then the unique key makes it once per order
  insert into public.customer_balances (customer_id, balance)
  values (v_order.customer_id, 0)
  on conflict (customer_id) do nothing;
  select balance into v_before
  from public.customer_balances where customer_id = v_order.customer_id
  for update;
  if v_before < v_target
     and not exists (select 1 from public.balance_ledger where unique_key = 'complete:' || p_order) then
    insert into public.balance_ledger (
      customer_id, type, order_id, before, after, reason, actor_type, actor_id, unique_key
    )
    values (
      v_order.customer_id, 'reset', p_order, v_before, v_target, 'order_completed',
      case p_mode when 'manual' then 'customer' else 'system' end::public.balance_actor_type,
      v_actor_id, 'complete:' || p_order
    );
    update public.customer_balances
    set balance = v_target, updated_at = now()
    where customer_id = v_order.customer_id;
  end if;

  select * into v_offer from public.offers f where f.id = v_order.accepted_offer_id;
  perform public.add_event('company', v_offer.company_id, 'order_completed', p_order, v_offer.id,
                           null, v_actor, v_actor_id, jsonb_build_object('mode', p_mode));
  perform public.add_event('customer', v_order.customer_id, 'order_completed', p_order,
                           v_offer.id, null, v_actor, v_actor_id, jsonb_build_object('mode', p_mode));
  return 'completed';
end;
$$;

create function public.confirm_receipt(p_customer uuid, p_reference text)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders := public.lock_customer_order(p_customer, p_reference);
begin
  return public.complete_order(v_order.id, 'manual');
end;
$$;

-- The scheduled job: delivered more than 7 days ago → completed (auto). Returns the count.
create function public.complete_overdue_orders(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in
    select o.id from public.orders o
    where o.status = 'delivered' and o.delivered_at < now() - interval '7 days'
    order by o.delivered_at
    limit p_limit
    for update skip locked
  loop
    perform public.complete_order(v_id, 'auto');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ── inquiries ───────────────────────────────────────────────────────────────────────────

-- A question on a `submitted` or `accepted` offer, until the order is completed or cancelled
-- (plan §5 Q6).
create function public.ask_inquiry(
  p_customer  uuid,
  p_reference text,
  p_offer     text,
  p_question  text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_offer public.offers;
  v_id    text;
begin
  select * into v_order from public.orders o
  where o.reference = p_reference and o.customer_id = p_customer;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_offer from public.offers f where f.id = p_offer and f.order_id = v_order.id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_offer.status not in ('submitted', 'accepted')
     or v_order.status in ('completed', 'cancelled') then
    raise exception 'INQUIRY_NOT_ALLOWED' using errcode = 'P0001';
  end if;

  insert into public.inquiries (offer_id, order_id, company_id, customer_id, question)
  values (p_offer, v_order.id, v_offer.company_id, p_customer, p_question)
  returning id into v_id;
  perform public.add_event('company', v_offer.company_id, 'inquiry_received', v_order.id,
                           p_offer, v_id, 'customer', p_customer);
  return v_id;
end;
$$;

-- One reply, final (MW_004 rule).
create function public.reply_inquiry(p_company uuid, p_inquiry text, p_reply text)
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
  set status = 'replied', reply = p_reply, replied_at = now()
  where id = p_inquiry;
  perform public.add_event('company', p_company, 'inquiry_replied', v_inquiry.order_id,
                           v_inquiry.offer_id, p_inquiry, 'company', p_company);
  perform public.add_event('customer', v_inquiry.customer_id, 'inquiry_replied',
                           v_inquiry.order_id, v_inquiry.offer_id, p_inquiry, 'company', p_company);
end;
$$;

-- ── reads for the API ───────────────────────────────────────────────────────────────────

-- The company's matched orders with counts. Open orders only, unless one reference is asked
-- for (details of an order the company offered on, whatever its status).
create function public.company_requests(p_company uuid, p_reference text default null)
returns table (
  order_id         uuid,
  reference        text,
  service          public.service_type,
  category         text,
  status           public.order_status,
  submitted_at     timestamptz,
  offers_count     integer,
  our_offers_count integer,
  first_viewed_at  timestamptz,
  accepted_offer_company uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.reference, o.service, o.category, o.status, o.submitted_at,
         (select count(*)::integer from public.offers f where f.order_id = o.id),
         (select count(*)::integer from public.offers f
          where f.order_id = o.id and f.company_id = p_company),
         m.first_viewed_at,
         (select f.company_id from public.offers f where f.id = o.accepted_offer_id)
  from public.order_company_matches m
  join public.orders o on o.id = m.order_id
  where m.company_id = p_company
    and case when p_reference is null then o.status in ('awaiting_offers', 'offers_received')
             else o.reference = p_reference end
  order by o.submitted_at desc;
$$;

-- KPIs (spec §4.1) for one period + the badge counts (spec §4.6), in one call. "This month" is
-- the calendar month in Cairo.
create function public.company_dashboard_stats(p_company uuid, p_range text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select case p_range
      when 'month' then (date_trunc('month', now() at time zone 'Africa/Cairo')) at time zone 'Africa/Cairo'
      when '30d' then now() - interval '30 days'
      else '-infinity'::timestamptz
    end as since
  ),
  offer_stats as (
    select
      count(*) filter (where f.submitted_at >= b.since)                            as submitted,
      count(*) filter (where f.status = 'accepted' and f.submitted_at >= b.since)  as accepted,
      count(*) filter (where f.status = 'rejected' and f.submitted_at >= b.since)  as rejected,
      count(*) filter (where f.status = 'submitted')                               as under_review
    from public.offers f, bounds b
    where f.company_id = p_company
  )
  select jsonb_build_object(
    'kpis', jsonb_build_object(
      'offersSubmitted', s.submitted,
      'offersAccepted', s.accepted,
      'offersRejected', s.rejected,
      'completedOrders', (
        select count(*) from public.orders o
        join public.offers f on f.id = o.accepted_offer_id
        where f.company_id = p_company and o.status = 'completed'
          and o.completed_at >= (select since from bounds)
      )
    ),
    'counts', jsonb_build_object(
      'requestsWithoutOffer', (
        select count(*) from public.order_company_matches m
        join public.orders o on o.id = m.order_id
        where m.company_id = p_company
          and o.status in ('awaiting_offers', 'offers_received')
          and not exists (select 1 from public.offers f
                          where f.order_id = o.id and f.company_id = p_company)
      ),
      'offersUnderReview', s.under_review,
      'inquiriesAwaiting', (
        select count(*) from public.inquiries i
        where i.company_id = p_company and i.status = 'awaiting_reply'
      )
    )
  )
  from offer_stats s;
$$;

-- My Orders (spec §6.1): one page + the totals per filter + orders with unseen offers.
create function public.customer_orders(
  p_customer uuid,
  p_status   text,
  p_search   text,
  p_oldest   boolean,
  p_offset   integer,
  p_limit    integer
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select o.id, o.reference, o.service, o.category, o.status, o.submitted_at, o.updated_at,
           (select count(*) from public.offers f where f.order_id = o.id) as offers_count,
           (select count(*) from public.offers f
            where f.order_id = o.id and f.client_seen_at is null) as new_offers
    from public.orders o
    where o.customer_id = p_customer
  ),
  searched as (
    select * from mine
    where p_search is null or reference ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%'
  ),
  filtered as (
    select * from searched where p_status = 'all' or status::text = p_status
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'reference', p.reference, 'service', p.service, 'category', p.category,
               'status', p.status, 'submittedAt', p.submitted_at, 'updatedAt', p.updated_at,
               'offersCount', p.offers_count, 'newOffers', p.new_offers)
             order by case when p_oldest then p.submitted_at end asc,
                      case when not p_oldest then p.submitted_at end desc)
      from (
        select * from filtered
        order by case when p_oldest then submitted_at end asc,
                 case when not p_oldest then submitted_at end desc
        offset p_offset limit p_limit
      ) p
    ), '[]'),
    'total', (select count(*) from filtered),
    'counts', (
      select jsonb_build_object(
        'all', count(*),
        'awaiting_offers', count(*) filter (where status = 'awaiting_offers'),
        'offers_received', count(*) filter (where status = 'offers_received'),
        'in_progress', count(*) filter (where status = 'in_progress'),
        'delivered', count(*) filter (where status = 'delivered'),
        'completed', count(*) filter (where status = 'completed'),
        'cancelled', count(*) filter (where status = 'cancelled'))
      from searched
    ),
    'withNewOffers', (select count(*) from mine where new_offers > 0)
  );
$$;

-- ── service role only ───────────────────────────────────────────────────────────────────
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.add_event(public.event_audience, uuid, public.activity_event_type, uuid, text, text, public.order_actor_type, uuid, jsonb)',
    'public.add_order_history(uuid, public.order_status, public.order_actor_type, uuid, text)',
    'public.lock_customer_order(uuid, text)',
    'public.match_order(uuid)',
    'public.lock_order_for_offer(uuid, uuid)',
    'public.submit_offer(uuid, text, public.offer_template, jsonb, numeric, public.currency_code, numeric)',
    'public.update_offer(uuid, text, jsonb, numeric, public.currency_code, numeric)',
    'public.accept_offer(uuid, text, text)',
    'public.reject_offer(uuid, text, text, text)',
    'public.cancel_order(uuid, text, text)',
    'public.mark_delivered(uuid, text)',
    'public.complete_order(uuid, public.completion_mode)',
    'public.confirm_receipt(uuid, text)',
    'public.complete_overdue_orders(integer)',
    'public.ask_inquiry(uuid, text, text, text)',
    'public.reply_inquiry(uuid, text, text)',
    'public.company_requests(uuid, text)',
    'public.company_dashboard_stats(uuid, text)',
    'public.customer_orders(uuid, text, text, boolean, integer, integer)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
