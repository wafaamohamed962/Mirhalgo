-- MW_005 review fix · the "inquiries awaiting reply" badge no longer counts questions on
-- cancelled or completed orders (they stay answerable, but nobody waits for the reply any
-- more). Same signature: CREATE OR REPLACE keeps the service_role-only grant.

create or replace function public.company_dashboard_stats(p_company uuid, p_range text)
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
        join public.orders o on o.id = i.order_id
        where i.company_id = p_company and i.status = 'awaiting_reply'
          and o.status not in ('cancelled', 'completed')
      )
    )
  )
  from offer_stats s;
$$;
