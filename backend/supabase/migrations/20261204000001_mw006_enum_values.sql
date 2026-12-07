-- MW_006 · new enum values. In their own migration: a value added by ALTER TYPE cannot be used
-- in the transaction that adds it (the functions in 20261204000005 use them).
--
-- offer_status        + withdrawn (the company withdrew it), expired (validity date passed)
-- order_status        + awaiting_payment (between acceptance and in_progress; only used while
--                       PAYMENTS_ENABLED=true, see docs/payments.md)
-- currency_code       + SAR, AED (ISO 4217; MW_006 §2.2)
-- activity_event_type + the MW_006 events (shared/src/marketplace.ts COMPANY_EVENT_TYPES)

alter type public.offer_status add value if not exists 'withdrawn';
alter type public.offer_status add value if not exists 'expired';

alter type public.order_status add value if not exists 'awaiting_payment' before 'in_progress';

alter type public.currency_code add value if not exists 'SAR';
alter type public.currency_code add value if not exists 'AED';

alter type public.activity_event_type add value if not exists 'offer_withdrawn';
alter type public.activity_event_type add value if not exists 'offer_expired';
alter type public.activity_event_type add value if not exists 'shipment_updated';
alter type public.activity_event_type add value if not exists 'review_received';
alter type public.activity_event_type add value if not exists 'review_replied';
alter type public.activity_event_type add value if not exists 'privacy_changed';
alter type public.activity_event_type add value if not exists 'member_joined';
alter type public.activity_event_type add value if not exists 'member_deactivated';
