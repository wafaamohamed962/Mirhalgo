# MW_006 PR notes: Complete company dashboard (full stack, payment-ready)

**Spec:** `docs/MW_006.md` · **Branch:** `feature/mw-006` · **Payments:** [`docs/payments.md`](payments.md)

> **Merge order:** `feature/mw-006` was branched from `feature/mw-005`. MW_005 is **not in `main`
> and not pushed** yet. Merge MW_005 first (or review this PR as MW_005 + MW_006).

## What changed

### Database (6 migrations, `20261204000001`–`000006`, **not pushed to `mirhalgo_v1`**)

| Migration                      | Contents                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `000001_mw006_enum_values`     | New enum values: offer `withdrawn` / `expired`, order `awaiting_payment` (before `in_progress`), currencies `SAR` / `AED`, and the new activity events.                                                                                                                                                                                                                       |
| `000002_company_organization`  | `company_members` (owner / manager / agent, active / deactivated), `company_invitations` (token hash, 7 days), `companies.max_members` (default 10), profile fields, document expiry + versions, `company_service_changes` (pending activities).                                                                                                                              |
| `000003_money_offers_payments` | Money in **minor units + ISO codes** (offers, orders, cargo value, target price; existing data × 100), offer validity / terms / member / withdrawal, agreed totals on orders, `company_hidden_requests`, inquiry reply file, and the payment tables (`docs/payments.md`).                                                                                                     |
| `000004_shipments_reviews_…`   | `shipment_milestones` (reference list per service and mode), `shipment_updates`, `shipment_documents`, `reviews` + `review_reports`, `notifications` (Realtime publication), preferences, quick replies, `email_outbox`, `support_tickets` / `support_messages`, `login_history`, `email_change_requests`, `audit_log`, private bucket `company-files` (10 MB, PDF / images). |
| `000005_mw006_functions`       | Every write as one SQL function (service role only): offers (withdraw, expire, accept with the payment switch), shipments (forward-only milestones), reviews, team, settings, documents job, outbox, daily summary, support, `record_manual_payment`, `hide_request`.                                                                                                         |
| `000006_mw006_reads`           | Read functions: member context, requests page, competitors, reports, dashboards.                                                                                                                                                                                                                                                                                              |

Every new table: RLS on. Backend-only tables have no policies and no client grants. Two read
policies exist: `notifications` (the recipient, for Realtime) and `shipment_milestones` (active
rows, a reference list).

### API

- **Membership on every company endpoint** (`middleware/requireMember.ts`): JWT role `company`
  → `member_context` (one read) → active member of an approved, active company → the
  permission of the route (`can(role, permission)`, `shared/src/team.ts`). 403 `FORBIDDEN` /
  `ACCOUNT_DEACTIVATED` otherwise. Every write records the member.
- **All §13.1 endpoints** under `/api/company` (requests hide / restore, withdraw / duplicate,
  shipments, competitors, reviews, reports + CSV, profile / logo / services / documents, account,
  team, settings, billing, deactivation, notifications, support), plus
  `POST /api/invitations/:token/accept`, `GET/PATCH` the client review
  (`/api/orders/:ref/review`), milestones and shared files on `GET /api/orders/:ref`, the real
  companies directory (`/api/companies`, `/:id`, `/:id/reviews`), `/api/notifications` and the
  signed unsubscribe link.
- **Jobs** (`services/jobs.ts`, leased, idempotent): expire offers (15 min), complete orders
  (hourly), documents (daily), outbox (every minute), daily summary (9:00 Cairo), invitations
  (daily). Run inside the API (`JOBS_ENABLED`) or with `npm run jobs -w backend -- <job | all>`.
- **Email:** outbox written in the same transaction as the event; the worker retries with
  backoff (1, 5, 30 min, 2 h, 12 h; failed after 6 attempts). `MailProvider` interface,
  `MAIL_PROVIDER=smtp | log`. Bilingual templates, unsubscribe link except for security mails.
- **Payments:** `PaymentProvider`, `ManualProvider`, `POST /api/payments/webhook/:provider`
  (503 while `PAYMENTS_ENABLED=false`), `accept_offer(p_require_payment)`. See `docs/payments.md`.
- **CLI** (`dist/scripts/adminCli.js`, dry run without `--yes`): `approve-change`,
  `approve-document`, `ticket-reply`, `record-payment`; `approve-company` from MW_005.
- **Seed:** `npm run seed:demo-history -w backend -- --yes` (after `seed:demo-company`): a
  Manager and an Agent (`DEMO_MEMBER_PASSWORD`), a completed order with a review and a reply, an
  active shipment with milestones, a withdrawn and an expired offer, a commercial register
  expiring in 10 days, two support tickets.

### Web

- **Company portal:** the 10 sections of §1 on the real API, hidden and route-blocked by role;
  top-bar bell (Realtime + 30 s polling), full notifications page, portal-wide banners
  (suspended, document expired, pending service change), Overview card row. **No MSW mocks left
  in the company portal** (`src/mocks/company` removed).
- **Settings:** 12 tabs (`/company/settings/:section`, `/company/settings` opens `profile`),
  each with its own Save, unsaved-changes guard, validation and toast.
- **Client side:** the review on a completed order (once, editable for 14 days), the timeline
  with the company's milestones, notes and shared files, the real directory (averages, reviews,
  sort), real notifications.

## Assumptions (for the Team Lead)

Choices made where the spec was silent. Each one is easy to change.

1. **Members** log in with role `company` (`app_metadata.role`). The company comes from
   `company_members`, not from the user id. The member limit is a column (`max_members`, default
   10), so "configurable" means per company, set in the database.
2. **Existing offers** got a validity during the migration: open ones today + 7 days (so the new
   job does not expire them at once), decided ones submission + 7 days.
3. **Existing amounts** were converted with `round(x × 100)` (every currency has 2 decimals).
4. **Totals keep the MW_004 model:** one optional foreign total (USD, EUR, SAR, AED) and one
   optional EGP total, at least one. Never summed across currencies.
5. **Default offer validity** (Settings → Preferences) is typed freely and limited to 1–60 days
   on blur and on save; an empty value goes back to the last valid one.
6. **The review edit window** (14 days) counts from the review's creation; the reply edit window
   (24 h) from the reply.
7. **"Top rated"** in the directory = average ≥ 4.5 with at least 3 reviews.
8. **Competitor labels** ("Competitor #N") are numbered per order, stable for that order, and
   carry no company id.
9. **Required documents** for suspension: commercial register and tax card. Each reminder (30,
   7 and 0 days) is sent once per document version.
10. **Sessions** are Supabase Auth sessions, read and revoked through SQL functions.
    "Approximate location" is the IP address only: the server never calls a geolocation service.
11. **"New device"** = a browser + operating system pair not seen in the member's last 200
    successful logins. The very first login does not send the alert.
12. **Reports cache** is in memory per API instance (5 minutes). With one Render instance this
    matches the spec; several instances would each keep their own cache.
13. **Invoice numbers** are `INV-YYYY-000001` from one sequence that does not restart each year.
14. **Webhook events with a bad signature** are stored (`signature_valid = false`) for auditing
    and answered with 400.
15. **Additions beyond the spec:** `approve-document` (a replaced document is approved like a
    service change), `record-payment` (the ManualProvider's entry point), `npm run jobs`,
    `seed:demo-history`, `MAIL_PROVIDER=log` (development) and `JOBS_ENABLED` (an external
    scheduler can run the jobs instead).

## Tests

| Suite            | Total                 | MW_006 additions                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shared           | 167                   | money (minor units, parsing), team permissions, reviews, settings / shipments / support / reports / notifications inputs (`mw006.test.ts`)                                                                                                                                                                                                                                        |
| backend          | 213                   | `mw006Api.test.ts`: permissions per role, deactivated member, competitors privacy, withdraw / duplicate, shipment visibility, CSV, notifications + unsubscribe, invitations, ownership transfer, webhook 503, expired offer, CLI parsing; `directoryApi.test.ts` (6)                                                                                                              |
| frontend         | 306                   | roles (8), shipments (11), reviews (9), reports (7), support (7), notifications (6), settings (12), team (10), services / documents (11), account / preferences (9), client review form (5)                                                                                                                                                                                       |
| E2E (Playwright) | 115 passed, 3 skipped | the 10 sections in the drawer, suspension banner, settings routes; `portalCompanySections.spec.ts` (18 runs: 7 flows + an AR / EN overflow sweep of 21 pages, each at desktop and 360 px): Shipments update + delivery, Reviews reply, Reports + CSV with BOM, Settings save, Team invite / revoke, Notifications, Support ticket. The 3 skips are tests limited to one viewport. |
| PGlite           | 94 checks             | the 6 migrations against the real schema (run before the migrations were finished, commit `e6bd0f0`)                                                                                                                                                                                                                                                                              |

`npm run build` and `npm run lint` pass.

The frontend tests run against **test fakes of the real API** (`frontend/test/company/fake*.ts`,
`frontend/test/portal/fake*.ts`) that copy the server's rules (permissions, forward-only
milestones, one review, edit windows, invitation conflicts). The backend and SQL are tested
in `backend/` and on PGlite.

Bugs found by the tests and fixed:

- The shipment "Add update" select kept the step just added, so a second update got
  `409 MILESTONE_NOT_FORWARD` (`0bc047b`).
- The offer validity field clamped on every keystroke: clearing it gave 1, typing 14 saved 60
  (`d55ecf1`).
- The Shipments page subtitle used the "Note (optional)" field label (`0bc047b`).

## Not done yet

- **Migrations are not pushed to `mirhalgo_v1`** and `seed:demo-history` has not been run there.
  Both need the developer's OK. No real-backend run of MW_006 has been done yet.
- **Deployed preview, demo video, Lighthouse:** not done (deliverables 3 and 4).
- The PGlite run covered the migrations as committed in `e6bd0f0`; re-run it after any change.

## Open questions

1. **Payment model:** commission, subscription or client prepayment? This decides how
   `platform_fees`, invoices and `awaiting_payment` are used (`docs/payments.md` §7).
2. **Mail provider:** Gmail SMTP allows about 500 emails a day. Which transactional provider
   (and sending domain) should replace it? Only a new `MailProvider` and env vars are needed.
3. **Client timeline "in real time":** the client's order page refreshes every 30 s and on
   focus; the Realtime channel refreshes the notifications (and the company's lists) at once.
   Should a new notification also refresh the open order page immediately? It is a small change.
4. **Customer portal leftovers:** the client's Account (security, addresses, notification
   preferences, data export, delete) and Help & Support tickets are still MSW mocks. The spec
   lists client notifications for a changed email / password, a new device and a ticket reply.
   Should these move to the real API in MW_006 or in a later task?
5. **Webhook with a bad signature:** today each attempt is stored with an id built from the
   time. When payments are on, should these be rate-limited or only logged? Two bad requests in
   the same millisecond would also share an id.
6. **Hosting:** the rate limiter and the reports cache are in memory, so the API must stay a
   single instance. On a sleeping free Render instance, the jobs need an external scheduler
   (`npm run jobs -w backend -- all`, e.g. a Render Cron Job). Which plan will production use?
7. **Location in "Active sessions":** is the IP address enough, or should a country be shown
   (that needs an offline GeoIP database, since the server never calls outside services)?
8. **Document approval:** a replaced document waits for `approve-document`. Who runs it until the
   admin panel exists, and how quickly?

## Demo video (spec deliverable 4)

Arabic and English, desktop and 360 px mobile. Prepare: push the migrations, run
`seed:demo-company` and `seed:demo-history` on staging.

1. **Team:** the Owner invites a Manager and an Agent → both accept the email link and log in
   from `/login` → the Agent sees no Competitor offers or Reports, cannot reply to reviews or
   open the company tabs of Settings, and a direct URL is blocked (the server answers 403).
2. **Order journey:** the client submits an order → the company sends an offer (validity,
   includes / excludes, terms) → the client accepts → the company adds milestones with a note
   and a shared file (plus an internal one) → the client sees the shared ones in the timeline →
   Mark as delivered → the client confirms → the client rates → the company replies once.
3. **Offers:** withdraw, duplicate, an expired offer the client cannot accept.
4. **Every settings tab**, including a locked legal field ("Request a change" → ticket), a new
   activity "Pending review" → `approve-change`, a document replacement, the expiring document
   banner.
5. **Reports:** each period, the per-currency business volume, CSV opened in Excel (Arabic).
6. **Notifications:** the bell updating live, the full page filters, an email.
7. **Support:** a new ticket → the support inbox email → `ticket-reply` → the reply in the
   ticket view.
