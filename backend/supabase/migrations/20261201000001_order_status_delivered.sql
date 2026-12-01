-- MW_005 · new order status `delivered` (spec §2: the company marked the shipment delivered,
-- waiting for the client's confirmation).
--
-- Its own migration: a new enum value cannot be used in the transaction that adds it, and the
-- next migrations use it in checks and functions.

alter type public.order_status add value if not exists 'delivered' after 'in_progress';
