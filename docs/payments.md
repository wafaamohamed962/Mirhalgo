# Payments (MW_006 §12): payment-ready, switched off

MirhalGo does **not** take payments yet. The business model (commission, subscription, client
prepayment…) is not decided. MW_006 builds the foundations so a gateway can be added later
**without restructuring**: money stored the same way everywhere, the payment tables, a provider
interface, a webhook endpoint and one place in the order lifecycle where payment would happen.
All of it sits behind `PAYMENTS_ENABLED=false`, and nothing in the user flow changes while the
flag is off.

> **Card and bank data never touch our servers.** A future integration must use the gateway's
> hosted checkout or tokenization. We store references and statuses, never a card number, CVV,
> IBAN or account number, not even in `raw_response` or a log.

## 1. Money model (in use now)

Every amount is an **integer in minor units + an ISO 4217 code**. There are no floats and no
currency names in the data.

| Rule          | Where                                                                                                                                                                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Currencies    | `EGP`, `USD`, `EUR`, `SAR`, `AED` (`CURRENCY_CODES` in `shared/src/money.ts`; `public.currency_code` in Postgres). All have 2 decimals (`MINOR_DIGITS`).                                                                                                                      |
| Columns       | `*_minor bigint` + a currency column: offers (`foreign_amount_minor` + `foreign_currency`, `egp_amount_minor`), orders (`agreed_*`), `order_shipments.cargo_value_minor`, `order_container_groups.target_price_minor`, invoices, invoice lines, `payment_transactions`.       |
| One utility   | `shared/src/money.ts`, used by the web and the API: `parseMoneyInput` (typed text, Arabic digits and "٫" included → minor units, string arithmetic only), `majorToMinor`, `minorToMajor` (display only), `minorToInput`, formatting by locale. No other file does money math. |
| Never mixed   | Totals are kept per currency. Reports sum "business volume" per currency and never add two currencies together.                                                                                                                                                               |
| Agreed amount | `accept_offer` copies the winning offer's totals to `orders.agreed_*` at acceptance. They never change afterwards, even if the offer row does. Invoices and payments use these columns, not the offer.                                                                        |
| Migration     | `20261204000003_money_offers_payments.sql` converted the existing decimals with `round(x * 100)` (all 2-decimal currencies).                                                                                                                                                  |

## 2. Data model (created, mostly unused)

All in `20261204000003_money_offers_payments.sql`. Every table is **backend only**: RLS on, no
policies, privileges revoked from `anon` / `authenticated`.

| Table / column           | Purpose                                                                                                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `orders.payment_status`  | Enum `not_required` (default) · `pending` · `paid` · `failed` · `refunded` · `partially_refunded`.                                                                                                                                                                                         |
| `billing_profiles`       | One per company: legal billing name, tax / VAT number, billing address, billing email. **In use**: Settings → Billing (Owner only), `GET/PATCH /api/company/billing/profile`.                                                                                                              |
| `invoices`               | Number `INV-YYYY-000001` (sequence `invoice_number_seq`), party `company` or `customer`, order, currency, subtotal / tax / total in minor units (`total = subtotal + tax`), status `draft · issued · paid · void`, `issued_at`, `pdf_path`. Settings → Billing lists them (empty for now). |
| `invoice_lines`          | Position, description, quantity, unit price, amount (`amount = quantity × unit price`).                                                                                                                                                                                                    |
| `payment_transactions`   | Provider id, provider reference (unique per provider), order and/or invoice, type `charge · refund · payout`, status `pending · succeeded · failed`, amount + currency, `raw_response` (≤ 32 KB, never card data).                                                                         |
| `payment_webhook_events` | Provider, event id (**unique per provider** = idempotency), payload, `signature_valid`, `received_at`, `processed_at`.                                                                                                                                                                     |
| `platform_fees`          | Fee rules for a future commission model: `percent` (basis points) or `fixed` (minor units + currency), optional service category, `active_from` / `active_to`.                                                                                                                             |

Shared types: `shared/src/payments.ts` (statuses, `billingProfileSchema`, `Invoice`).

## 3. The `PaymentProvider` interface

`backend/src/services/payments/provider.ts`:

```ts
interface PaymentProvider {
  readonly id: string; // stored in payment_transactions.provider, e.g. 'manual'
  createPayment(input: CreatePaymentInput): Promise<ProviderPayment>;
  getPayment(providerReference: string): Promise<ProviderPayment>;
  refund(providerReference: string, amount: Money): Promise<ProviderPayment>;
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): boolean;
  parseWebhook(rawBody: Buffer): WebhookEvent;
}
```

- `CreatePaymentInput`: order reference, `Money`, the `returnUrl` of the hosted checkout, and an
  `idempotencyKey` passed to the gateway (one per order attempt).
- `ProviderPayment`: provider reference, state `pending | succeeded | failed`, amount,
  `checkoutUrl` (the hosted page; `null` for the manual provider) and the raw response.
- `WebhookEvent`: `eventId` (unique per provider), type
  (`payment.succeeded | payment.failed | refund.succeeded | other`), provider reference, amount.

Providers are registered in `backend/src/services/payments/index.ts` (`PROVIDERS`).

### `ManualProvider` (the only one now)

Records a payment the team received outside the platform (bank transfer, cash). It has no
checkout and no webhooks: its gateway methods throw `501 PAYMENTS_DISABLED` and
`verifyWebhook` always returns `false`. A payment is entered with the protected CLI:

```bash
npm run build -w shared && npm run build -w backend
npm run record-payment -w backend -- MG1001 1250.50 EGP BANK-REF-123          # dry run
npm run record-payment -w backend -- MG1001 1250.50 EGP BANK-REF-123 --yes    # write
```

The amount is in major units and is parsed by `parseMoneyInput`. The SQL function
`record_manual_payment` only accepts an order in `awaiting_payment`. In one transaction it
inserts a `succeeded` `charge` transaction (provider `manual`), sets `payment_status = 'paid'`,
moves the order to `in_progress` and writes the order history (`manual_payment`). Same safety as
the other scripts: dry run without `--yes`, `NODE_ENV=production` needs `--allow-production`.
While the flag is off no order is ever in `awaiting_payment`, so the script refuses every order
with `ORDER_NOT_OPEN`.

## 4. The `PAYMENTS_ENABLED` flag

| Value             | Effect                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `false` (default) | Accepting an offer moves the order straight to `in_progress` with `payment_status = 'not_required'`, exactly as in MW_005. The webhook answers `503 PAYMENTS_DISABLED`. |
| `true`            | Accepting an offer moves the order to `awaiting_payment` with `payment_status = 'pending'`. The webhook verifies and stores events.                                     |

It is a backend env var (`backend/src/schemas/env.ts`, validated at startup, `'true' | 'false'`).
The web needs no flag: it shows whatever status the API returns ("Awaiting payment" / "بانتظار
الدفع" already exists in both portals).

**Do not turn it on before a real provider is integrated** (section 6): with only the manual
provider every accepted order would wait for a payment entered by hand.

## 5. Where payment sits in the order lifecycle

```
awaiting_offers → offers_received ──accept──▶ [awaiting_payment] ──paid──▶ in_progress → delivered → completed
                                              (only with PAYMENTS_ENABLED=true)
```

- The enum value `awaiting_payment` sits **between acceptance and `in_progress`**
  (`20261204000001_mw006_enum_values.sql`: `add value 'awaiting_payment' before 'in_progress'`).
- The switch is the `p_require_payment` argument of `accept_offer`
  (`20261204000005_mw006_functions.sql`), passed from `config.PAYMENTS_ENABLED` by
  `acceptOffer` in `backend/src/services/clientOrders.ts`. Its default is `false`.
- Acceptance itself is unchanged: the offer becomes `accepted`, the others `not_selected`, the
  agreed totals are copied to the order, and the winner gets the client's contact data.
- An order in `awaiting_payment` already counts as an **active shipment** for the company
  (shipments list, "no deactivation with active shipments"), so nothing is lost while it waits.
- The order leaves `awaiting_payment` only through a recorded payment (`record_manual_payment`
  today; a webhook-driven function later).

## 6. The webhook endpoint

`POST /api/payments/webhook/:provider` (`backend/src/routes/payments.ts`,
`handleWebhook` in `services/payments/index.ts`):

- Mounted **before** every JSON parser and reads the **raw body** (`express.raw`, 64 KB):
  signatures are computed over the exact bytes.
- Flag off → `503 PAYMENTS_DISABLED`, before anything else.
- Flag on:
  1. unknown provider, or `manual` → `404`;
  2. `provider.verifyWebhook(rawBody, headers)` (constant-time comparison inside the provider);
  3. the event is inserted into `payment_webhook_events` with `signature_valid`. The unique
     `(provider, event_id)` makes a repeated delivery a no-op: the insert fails with `23505` and
     the endpoint answers `200 { received: true, duplicate: true }`;
  4. an invalid signature → `400` (the attempt is stored with a synthetic `invalid:<time>` id);
  5. valid → `processed_at` is set.
- **Not built yet:** step 5 does not update orders or transactions. That processing is written
  with the first real gateway (section 7, step 5).

## 7. Adding a real gateway

1. **Choose the model and the gateway with the Team Lead.** Commission (`platform_fees`),
   subscription, client prepayment and payouts each change who is charged and when. Confirm the
   gateway offers a **hosted checkout or tokenization** for EGP (and the foreign currencies if
   needed), webhooks with a signature, idempotency keys and refunds.
2. **Implement `PaymentProvider`** in `backend/src/services/payments/<gateway>.ts`:
   - `createPayment` creates the gateway's checkout session and returns its `checkoutUrl`;
     pass `idempotencyKey` through;
   - `verifyWebhook` checks the signature header over `rawBody` with the gateway secret and
     `crypto.timingSafeEqual` (and the timestamp tolerance, if the gateway sends one);
   - `parseWebhook` maps the gateway's event to `WebhookEvent` (keep `raw` free of card data).
3. **Register it** in `PROVIDERS` (`services/payments/index.ts`) and add its secrets to
   `backend/src/schemas/env.ts` + `.env.example` (API key, webhook secret). Never `VITE_*`.
4. **Start the payment after acceptance.** Add an endpoint for the client, e.g.
   `POST /api/orders/:ref/payment`: it checks the order is `awaiting_payment` and owned by the
   caller, takes the amount from `orders.agreed_*` (never from the request), inserts a
   `pending` `payment_transactions` row and returns the `checkoutUrl`. The web redirects to it;
   the `returnUrl` brings the client back to the order page, which shows the status from the API
   (never trusts the return URL alone).
5. **Process webhook events** in one SQL function per event type (like the marketplace
   functions: service role only, row locks, raising the API `ErrorCode`): on
   `payment.succeeded`, mark the transaction `succeeded`, set `payment_status = 'paid'` and move
   the order to `in_progress` with an order history row, then set `processed_at`. Make it safe to
   run twice; the unique event id already stops duplicates.
6. **Failures and refunds:** `payment.failed` → `payment_status = 'failed'` (the order stays in
   `awaiting_payment` so the client can retry); refunds insert a `refund` transaction and set
   `refunded` / `partially_refunded`. Decide with the Team Lead what happens to an order that is
   never paid (a scheduled job that cancels it after N days and notifies both sides).
7. **Invoices:** create the `invoices` + `invoice_lines` rows when a payment succeeds (or when
   the model says so), generate the PDF into a private bucket (`pdf_path`) and add the
   notification and email templates (bilingual, formal Arabic).
8. **Notifications:** add the payment events to `COMPANY_NOTIFICATION_TYPES` / `CLIENT_NOTIFICATION_TYPES` (`shared/src/notifications.ts`) and the preferences matrix.
9. **Tests:** provider unit tests with the gateway's sample signed payloads, a duplicate event, an
   invalid signature, the SQL functions on PGlite, and E2E with the gateway's sandbox.
10. **Turn it on per environment:** sandbox keys on staging with `PAYMENTS_ENABLED=true`, a full
    order journey, then production. Point the gateway's webhook at
    `https://<api>/api/payments/webhook/<provider id>`.

## 8. Files

| File                                                                   | What                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| `shared/src/money.ts`                                                  | The money utility (web + API)                               |
| `shared/src/payments.ts`                                               | Statuses, billing profile schema, `Invoice`                 |
| `backend/src/services/payments/provider.ts`                            | `PaymentProvider` and its types                             |
| `backend/src/services/payments/index.ts`                               | `ManualProvider`, registry, webhook handler, manual payment |
| `backend/src/routes/payments.ts`                                       | `POST /api/payments/webhook/:provider`                      |
| `backend/src/services/companySettings.ts`                              | Billing profile + invoices list (Settings → Billing)        |
| `backend/supabase/migrations/20261204000001_mw006_enum_values.sql`     | `awaiting_payment`                                          |
| `backend/supabase/migrations/20261204000003_money_offers_payments.sql` | Minor units, payment tables, RLS                            |
| `backend/supabase/migrations/20261204000005_mw006_functions.sql`       | `accept_offer(p_require_payment)`, `record_manual_payment`  |
