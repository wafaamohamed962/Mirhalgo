-- MW_006 · reads for the API (service role only). Every number is aggregated here, never in
-- the browser and never stored as a counter.
--
-- match_order              + deactivated companies are never matched
-- company_requests         + hidden flag (same columns otherwise)
-- company_request_page     filters, sort, 20 per page, hidden (spec §2.1)
-- company_dashboard        the MW_005 KPIs (unchanged) + every badge + the overview extras
-- company_competitors / company_competitor_offers   anonymous, totals only (spec §5)
-- company_shipments        accepted orders of the company with their progress (spec §4)
-- company_review_summary   average, distribution, sub-ratings (spec §6)
-- company_report           the seven reports (spec §7)
-- directory_companies      approved companies with real ratings (client directory)

-- ── matching: not deactivated companies ─────────────────────────────────────────────────
create or replace function public.match_order(p_order uuid)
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
      and c.deactivated_at is null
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

-- ── requests ────────────────────────────────────────────────────────────────────────────
drop function public.company_requests(uuid, text);
create function public.company_requests(p_company uuid, p_reference text default null)
returns table (
  order_id               uuid,
  reference              text,
  service                public.service_type,
  category               text,
  status                 public.order_status,
  submitted_at           timestamptz,
  offers_count           integer,
  our_offers_count       integer,
  first_viewed_at        timestamptz,
  accepted_offer_company uuid,
  hidden                 boolean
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
         (select f.company_id from public.offers f where f.id = o.accepted_offer_id),
         exists (select 1 from public.company_hidden_requests h
                 where h.company_id = p_company and h.order_id = o.id)
  from public.order_company_matches m
  join public.orders o on o.id = m.order_id
  where m.company_id = p_company
    and case when p_reference is null then o.status in ('awaiting_offers', 'offers_received')
             else o.reference = p_reference end
  order by o.submitted_at desc;
$$;

create function public.company_request_page(
  p_company  uuid,
  p_search   text,
  p_service  text,
  p_mode     text,
  p_from     date,
  p_to       date,
  p_unviewed boolean,
  p_hidden   boolean,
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
  with open_requests as (
    select * from public.company_requests(p_company)
  ),
  filtered as (
    select * from open_requests r
    where r.hidden = p_hidden
      and (p_search is null
           or r.reference ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
      and (p_service is null or r.service::text = p_service)
      and (p_mode is null or r.category = p_mode
           or (p_mode = 'land' and r.category in ('international_land', 'domestic_land')))
      and (p_from is null or (r.submitted_at at time zone 'Africa/Cairo')::date >= p_from)
      and (p_to is null or (r.submitted_at at time zone 'Africa/Cairo')::date <= p_to)
      and (not p_unviewed or r.first_viewed_at is null)
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.reference, 'category', p.category, 'service', p.service,
               'createdAt', p.submitted_at, 'status', p.status, 'offersCount', p.offers_count,
               'ourOffersCount', p.our_offers_count, 'isNew', p.first_viewed_at is null,
               'hidden', p.hidden)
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
    'hiddenCount', (select count(*) from open_requests where hidden)
  );
$$;

-- ── overview (spec §4 of MW_005 + MW_006 §1, §11) ───────────────────────────────────────
drop function public.company_dashboard_stats(uuid, text);
create function public.company_dashboard(p_company uuid, p_member uuid, p_range text)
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
    end as since,
    public.cairo_today() as today
  ),
  offer_stats as (
    select
      count(*) filter (where f.submitted_at >= b.since)                            as submitted,
      count(*) filter (where f.status = 'accepted' and f.submitted_at >= b.since)  as accepted,
      count(*) filter (where f.status = 'rejected' and f.submitted_at >= b.since)  as rejected,
      count(*) filter (where f.status = 'submitted')                               as under_review
    from public.offers f, bounds b
    where f.company_id = p_company
  ),
  won as (
    select o.id, o.status, o.completed_at, o.accepted_at,
           (select max(u.created_at) from public.shipment_updates u where u.order_id = o.id) as last_update
    from public.orders o
    join public.offers f on f.id = o.accepted_offer_id
    where f.company_id = p_company
  ),
  docs as (
    select d.type, d.expires_at from public.company_documents d
    where d.company_id = p_company and d.status = 'approved' and d.expires_at is not null
  ),
  ratings as (
    select round(avg(r.overall)::numeric, 2) as average, count(*) as total,
           count(*) filter (where r.company_seen_at is null) as unseen
    from public.reviews r where r.company_id = p_company
  ),
  company as (
    select c.offer_submission, c.suspension_reason from public.companies c where c.id = p_company
  )
  select jsonb_build_object(
    'kpis', jsonb_build_object(
      'offersSubmitted', s.submitted,
      'offersAccepted', s.accepted,
      'offersRejected', s.rejected,
      'completedOrders', (select count(*) from won where won.status = 'completed'
                          and won.completed_at >= (select since from bounds))
    ),
    'counts', jsonb_build_object(
      'requestsWithoutOffer', (
        select count(*) from public.order_company_matches m
        join public.orders o on o.id = m.order_id
        where m.company_id = p_company
          and o.status in ('awaiting_offers', 'offers_received')
          and not exists (select 1 from public.offers f
                          where f.order_id = o.id and f.company_id = p_company)
          and not exists (select 1 from public.company_hidden_requests h
                          where h.company_id = p_company and h.order_id = o.id)
      ),
      'offersUnderReview', s.under_review,
      'inquiriesAwaiting', (
        select count(*) from public.inquiries i
        join public.orders o on o.id = i.order_id
        where i.company_id = p_company and i.status = 'awaiting_reply'
          and o.status not in ('cancelled', 'completed')
      ),
      'shipmentsNeedingUpdate', (
        select count(*) from won
        where won.status = 'in_progress'
          and coalesce(won.last_update, won.accepted_at) < now() - interval '3 days'
      ),
      'newReviews', (select unseen from ratings),
      'settingsAlerts', (
        (select count(*) from docs, bounds b where docs.expires_at <= b.today + 30)
        + (select count(*) from public.company_service_changes x
           where x.company_id = p_company and x.status = 'pending')
      ),
      'repliedTickets', (
        select count(*) from public.support_tickets t
        where t.company_id = p_company
          and exists (select 1 from public.support_messages sm
                      where sm.ticket_id = t.id and sm.author_type = 'support'
                        and sm.created_at > t.company_seen_at)
      ),
      'unreadNotifications', (
        select count(*) from public.notifications n
        where n.recipient_id = p_member and n.read_at is null
      )
    ),
    'extras', jsonb_build_object(
      'activeShipments', (select count(*) from won where won.status in ('awaiting_payment', 'in_progress')),
      'averageRating', (select average from ratings),
      'reviewsCount', (select total from ratings),
      'documentsExpiringSoon', (
        select count(*) from docs, bounds b
        where docs.expires_at >= b.today and docs.expires_at <= b.today + 30
      ),
      'banners', jsonb_build_object(
        'offersSuspended', (select case when offer_submission = 'suspended' then suspension_reason end from company),
        'documentExpired', exists (
          select 1 from docs, bounds b
          where docs.expires_at < b.today and docs.type in ('commercial_register', 'tax_card')
        ),
        'pendingServiceChange', exists (
          select 1 from public.company_service_changes x
          where x.company_id = p_company and x.status = 'pending'
        )
      )
    )
  )
  from offer_stats s;
$$;

-- ── competitor offers (spec §5) ─────────────────────────────────────────────────────────
-- Orders the company is matched with where another company offered. Competitors that hide
-- their offers are counted (distinct companies) and never listed.
create function public.company_competitors(p_company uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select o.id, o.reference, o.category, o.service, o.submitted_at
    from public.order_company_matches m
    join public.orders o on o.id = m.order_id
    where m.company_id = p_company
  ),
  others as (
    select f.order_id, f.company_id, c.hide_offers
    from public.offers f
    join public.companies c on c.id = f.company_id
    where f.company_id <> p_company and f.order_id in (select id from mine)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'orderId', m.reference, 'category', m.category, 'service', m.service,
           'ours', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', f.id, 'status', f.status,
                      'foreignMinor', f.foreign_amount_minor, 'foreignCurrency', f.foreign_currency,
                      'egpMinor', f.egp_amount_minor) order by f.submitted_at)
             from public.offers f where f.order_id = m.id and f.company_id = p_company), '[]'),
           'visibleCount', (select count(*) from others x where x.order_id = m.id and not x.hide_offers),
           'hiddenCount', (select count(distinct x.company_id) from others x
                           where x.order_id = m.id and x.hide_offers)
         ) order by m.submitted_at desc), '[]')
  from mine m
  where exists (select 1 from others x where x.order_id = m.id)
$$;

-- One order: our offers' ids + every visible competitor offer with a stable label per order
-- ("Competitor #N" by each company's first offer). No company id, name or field values.
create function public.company_competitor_offers(p_company uuid, p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select o.* into v_order from public.orders o
  join public.order_company_matches m on m.order_id = o.id and m.company_id = p_company
  where o.reference = p_reference;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return (
    with visible as (
      select f.*, c.hide_offers
      from public.offers f join public.companies c on c.id = f.company_id
      where f.order_id = v_order.id and f.company_id <> p_company
    ),
    labels as (
      select company_id, row_number() over (order by min(submitted_at), company_id) as label
      from visible where not hide_offers
      group by company_id
    )
    select jsonb_build_object(
      'orderId', v_order.reference,
      'category', v_order.category,
      'ourOfferIds', coalesce((select jsonb_agg(f.id order by f.submitted_at) from public.offers f
                               where f.order_id = v_order.id and f.company_id = p_company), '[]'),
      'competitors', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'label', l.label, 'status', v.status, 'template', v.template,
                 'createdAt', v.submitted_at, 'foreignMinor', v.foreign_amount_minor,
                 'foreignCurrency', v.foreign_currency, 'egpMinor', v.egp_amount_minor)
               order by l.label, v.submitted_at)
        from visible v join labels l on l.company_id = v.company_id
      ), '[]'),
      'hiddenCount', (select count(distinct company_id) from visible where hide_offers)
    )
  );
end;
$$;

-- ── shipments (spec §4.1) ───────────────────────────────────────────────────────────────
create function public.company_shipments(p_company uuid, p_reference text default null)
returns table (
  order_id           uuid,
  reference          text,
  service            public.service_type,
  category           text,
  status             public.order_status,
  customer_id        uuid,
  contact_name       text,
  accepted_at        timestamptz,
  accepted_offer_id  text,
  agreed_foreign_minor bigint,
  agreed_foreign_currency public.currency_code,
  agreed_egp_minor   bigint,
  tracking_reference text,
  current_milestone  text,
  last_update_at     timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.reference, o.service, o.category, o.status, o.customer_id, o.contact_name,
         o.accepted_at, o.accepted_offer_id, o.agreed_foreign_minor, o.agreed_foreign_currency,
         o.agreed_egp_minor, o.tracking_reference, last.milestone, last.created_at
  from public.orders o
  join public.offers f on f.id = o.accepted_offer_id and f.company_id = p_company
  left join lateral (
    select u.milestone, u.created_at
    from public.shipment_updates u
    join public.shipment_milestones ms on ms.category = u.category and ms.code = u.milestone
    where u.order_id = o.id
    order by ms.position desc
    limit 1
  ) last on true
  where o.status in ('awaiting_payment', 'in_progress', 'delivered', 'completed')
    and (p_reference is null or o.reference = p_reference)
  order by o.accepted_at desc;
$$;

-- ── reviews (spec §6.2) ─────────────────────────────────────────────────────────────────
create function public.company_review_summary(p_company uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'average', round(avg(r.overall)::numeric, 2),
    'count', count(*),
    'distribution', jsonb_build_object(
      '5', count(*) filter (where r.overall = 5), '4', count(*) filter (where r.overall = 4),
      '3', count(*) filter (where r.overall = 3), '2', count(*) filter (where r.overall = 2),
      '1', count(*) filter (where r.overall = 1)),
    'subAverages', jsonb_build_object(
      'communication', round(avg(r.communication)::numeric, 2),
      'punctuality', round(avg(r.punctuality)::numeric, 2),
      'value', round(avg(r.value)::numeric, 2))
  )
  from public.reviews r where r.company_id = p_company;
$$;

-- ── reports (spec §7): one period [p_from, p_to] in Cairo dates ─────────────────────────
create function public.company_report(p_company uuid, p_type text, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := (p_from::timestamp at time zone 'Africa/Cairo');
  v_until timestamptz := ((p_to + 1)::timestamp at time zone 'Africa/Cairo');
  v_result jsonb;
begin
  if p_type = 'funnel' then
    select jsonb_build_object(
      'submitted', count(*),
      'accepted', count(*) filter (where status = 'accepted'),
      'rejected', count(*) filter (where status = 'rejected'),
      'notSelected', count(*) filter (where status = 'not_selected'),
      'withdrawn', count(*) filter (where status = 'withdrawn'),
      'expired', count(*) filter (where status = 'expired'),
      'orderCancelled', count(*) filter (where status = 'order_cancelled'),
      'awaiting', count(*) filter (where status = 'submitted'))
    into v_result
    from public.offers
    where company_id = p_company and submitted_at >= v_since and submitted_at < v_until;

  elsif p_type = 'acceptance' then
    select jsonb_build_object('months', coalesce(jsonb_agg(jsonb_build_object(
             'month', m.month, 'accepted', m.accepted, 'rejected', m.rejected,
             'notSelected', m.not_selected,
             'rate', case when m.accepted + m.rejected + m.not_selected = 0 then null
                          else round(m.accepted::numeric / (m.accepted + m.rejected + m.not_selected), 4) end)
           order by m.month), '[]'))
    into v_result
    from (
      select to_char(g.month, 'YYYY-MM') as month,
             count(f.id) filter (where f.status = 'accepted') as accepted,
             count(f.id) filter (where f.status = 'rejected') as rejected,
             count(f.id) filter (where f.status = 'not_selected') as not_selected
      from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g (month)
      left join public.offers f
        on f.company_id = p_company and f.submitted_at >= v_since and f.submitted_at < v_until
       and date_trunc('month', f.submitted_at at time zone 'Africa/Cairo') = g.month
      group by g.month
    ) m;

  elsif p_type = 'by_service' then
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
             'category', x.category, 'offers', x.offers, 'accepted', x.accepted,
             'rate', case when x.decided = 0 then null else round(x.accepted::numeric / x.decided, 4) end)
           order by x.offers desc, x.category), '[]'))
    into v_result
    from (
      select o.category, count(*) as offers,
             count(*) filter (where f.status = 'accepted') as accepted,
             count(*) filter (where f.status in ('accepted', 'rejected', 'not_selected')) as decided
      from public.offers f join public.orders o on o.id = f.order_id
      where f.company_id = p_company and f.submitted_at >= v_since and f.submitted_at < v_until
      group by o.category
    ) x;

  elsif p_type = 'shipments' then
    select jsonb_build_object('months', coalesce(jsonb_agg(jsonb_build_object(
             'month', to_char(g.month, 'YYYY-MM'),
             'active', (select count(*) from public.orders o join public.offers f on f.id = o.accepted_offer_id
                        where f.company_id = p_company
                          and date_trunc('month', o.accepted_at at time zone 'Africa/Cairo') = g.month
                          and o.accepted_at >= v_since and o.accepted_at < v_until),
             'delivered', (select count(*) from public.orders o join public.offers f on f.id = o.accepted_offer_id
                           where f.company_id = p_company
                             and date_trunc('month', o.delivered_at at time zone 'Africa/Cairo') = g.month
                             and o.delivered_at >= v_since and o.delivered_at < v_until),
             'completed', (select count(*) from public.orders o join public.offers f on f.id = o.accepted_offer_id
                           where f.company_id = p_company
                             and date_trunc('month', o.completed_at at time zone 'Africa/Cairo') = g.month
                             and o.completed_at >= v_since and o.completed_at < v_until))
           order by g.month), '[]'))
    into v_result
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g (month);

  elsif p_type = 'volume' then
    -- per currency only: the foreign part and the EGP part of each agreed total stay apart
    with amounts as (
      select date_trunc('month', o.accepted_at at time zone 'Africa/Cairo') as month,
             o.agreed_foreign_currency::text as currency, o.agreed_foreign_minor as amount
      from public.orders o join public.offers f on f.id = o.accepted_offer_id
      where f.company_id = p_company and o.agreed_foreign_minor is not null
        and o.accepted_at >= v_since and o.accepted_at < v_until
      union all
      select date_trunc('month', o.accepted_at at time zone 'Africa/Cairo'), 'EGP', o.agreed_egp_minor
      from public.orders o join public.offers f on f.id = o.accepted_offer_id
      where f.company_id = p_company and o.agreed_egp_minor is not null
        and o.accepted_at >= v_since and o.accepted_at < v_until
    )
    select jsonb_build_object(
      'months', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'month', to_char(g.month, 'YYYY-MM'),
                 'totals', coalesce((select jsonb_agg(jsonb_build_object('amountMinor', t.total, 'currency', t.currency)
                                                      order by t.currency)
                                     from (select currency, sum(amount) as total from amounts a
                                           where a.month = g.month group by currency) t), '[]'))
               order by g.month)
        from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g (month)
      ), '[]'),
      'totals', coalesce((select jsonb_agg(jsonb_build_object('amountMinor', t.total, 'currency', t.currency)
                                           order by t.currency)
                          from (select currency, sum(amount) as total from amounts group by currency) t), '[]')
    ) into v_result;

  elsif p_type = 'ratings' then
    select jsonb_build_object('months', coalesce(jsonb_agg(jsonb_build_object(
             'month', to_char(g.month, 'YYYY-MM'),
             'average', (select round(avg(r.overall)::numeric, 2) from public.reviews r
                         where r.company_id = p_company and r.created_at >= v_since and r.created_at < v_until
                           and date_trunc('month', r.created_at at time zone 'Africa/Cairo') = g.month),
             'count', (select count(*) from public.reviews r
                       where r.company_id = p_company and r.created_at >= v_since and r.created_at < v_until
                         and date_trunc('month', r.created_at at time zone 'Africa/Cairo') = g.month))
           order by g.month), '[]'))
    into v_result
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g (month);

  elsif p_type = 'team' then
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
             'memberId', x.user_id, 'name', x.name, 'offers', x.offers, 'accepted', x.accepted)
           order by x.offers desc, x.name), '[]'))
    into v_result
    from (
      select m.user_id, p.first_name || ' ' || p.last_name as name,
             count(f.id) as offers, count(f.id) filter (where f.status = 'accepted') as accepted
      from public.company_members m
      join public.profiles p on p.id = m.user_id
      left join public.offers f on f.company_id = p_company and f.submitted_by = m.user_id
        and f.submitted_at >= v_since and f.submitted_at < v_until
      where m.company_id = p_company
      group by m.user_id, p.first_name, p.last_name
    ) x;
  else
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return v_result;
end;
$$;

-- ── client directory: approved companies with real ratings ──────────────────────────────
create function public.directory_companies(p_company uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'displayName', coalesce(c.display_name, c.legal_name),
           'activities', c.activities, 'internationalScope', s.international_scope,
           'aboutAr', c.about_ar, 'aboutEn', c.about_en, 'yearsInBusiness', c.years_in_business,
           'fleetSize', s.fleet_size, 'website', c.website, 'socialLinks', c.social_links,
           'country', c.country_code, 'region', c.region_id,
           'domesticAllRegions', s.domestic_all_regions,
           'domesticRegions', coalesce((select jsonb_agg(r.region_id) from public.company_domestic_regions r
                                        where r.company_id = c.id), '[]'),
           'rating', (select round(avg(r.overall)::numeric, 2) from public.reviews r where r.company_id = c.id),
           'reviewsCount', (select count(*) from public.reviews r where r.company_id = c.id),
           'completedOrders', (select count(*) from public.orders o join public.offers f on f.id = o.accepted_offer_id
                               where f.company_id = c.id and o.status = 'completed'),
           'logoPath', (select d.storage_path from public.company_documents d
                        where d.company_id = c.id and d.type = 'logo' and d.status = 'approved'
                        limit 1))
         order by coalesce(c.display_name, c.legal_name)), '[]')
  from public.companies c
  join public.company_applications a on a.company_id = c.id and a.status = 'approved'
  left join public.company_services s on s.company_id = c.id
  where c.deactivated_at is null and (p_company is null or c.id = p_company);
$$;

-- ── service role only ───────────────────────────────────────────────────────────────────
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.match_order(uuid)',
    'public.company_requests(uuid, text)',
    'public.company_request_page(uuid, text, text, text, date, date, boolean, boolean, boolean, integer, integer)',
    'public.company_dashboard(uuid, uuid, text)',
    'public.company_competitors(uuid)',
    'public.company_competitor_offers(uuid, text)',
    'public.company_shipments(uuid, text)',
    'public.company_review_summary(uuid)',
    'public.company_report(uuid, text, date, date)',
    'public.directory_companies(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
