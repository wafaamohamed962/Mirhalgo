# MW_005 PR notes: Company Overview (full stack) + client ↔ company connection

Spec: [`docs/MW_005.md`](MW_005.md) · Plan: [`docs/MW_005-plan.md`](MW_005-plan.md) (approved
2026-12-01, all defaults) · Branch: `feature/mw-005` from `main` (`d26f15b`).

## What changed

### Database (3 migrations, pushed to `mirhalgo_v1` on 2026-12-01, 18/18)

- `20261201000001_order_status_delivered.sql`: the `delivered` status (own migration: a new
  enum value cannot be used in the transaction that adds it).
- `20261201000002_marketplace.sql`:
  - `orders`: `category` (derived once, backfilled), `accepted_offer_id` / `accepted_at`,
    `delivered_at`, `completed_at` + `completion_mode` (`manual | auto`), `cancelled_at` +
    `cancel_reason`, each tied to its status by a check; new orders start at `awaiting_offers`.
  - `companies.offer_submission` (`allowed | suspended`).
  - `order_company_matches`, `offers` (one **accepted** offer per order: unique index; an
    offer only on a matched order: foreign key to the match), `inquiries`, `activity_events`,
    the `unmatched_orders` view. All backend-only (RLS on, no policies, privileges revoked).
- `20261201000003_marketplace_functions.sql`: `submit_order` (now matches companies),
  `match_order`, `submit_offer`, `update_offer`, `accept_offer` (order row lock, idempotent),
  `reject_offer`, `cancel_order`, `mark_delivered`, `complete_order` (balance back to 5 through
  the ledger, once per order, never lowered), `confirm_receipt`, `complete_overdue_orders`,
  `ask_inquiry`, `reply_inquiry`, and the reads `company_requests`, `company_dashboard_stats`,
  `customer_orders`. Service role only; errors are the API `ErrorCode`s.

### API

- `/api/company/*` (approved companies, re-checked on every call): `me`, `dashboard?range=`,
  `requests`, `requests/:id` (marks viewed), `POST requests/:id/offers`, `offers?status=&q=`,
  `PATCH offers/:id`, `POST offers/:id/delivered`, `inquiries?status=&q=`,
  `POST inquiries/:id/reply`.
- `/api/orders` (customers): list, `/:ref` (marks offers seen), accept, reject, inquiries,
  cancel, confirm-receipt.
- Privacy in one place (`shared/src/companyPortal.ts` `splitClientData`): name, phone,
  WhatsApp, business name, receiver and every street address leave the order before a company
  sees it; only the accepted company gets them back.
- Rate limits: offers 30/h/company (submit + edit), replies 60/h/company, questions 20/h/client.
- Scripts: `approve-company <email> [--suspend | --allow]`, the demo seed (3 companies + the
  demo client), the 7-day completion inside `npm run cleanup` (and the hourly in-API run).

### Web

- Company portal on the real API: Overview (4 KPIs linked to their filter, period selector,
  per-block states, relative times, server "New", 30 s / focus / after-action refresh,
  suspended banner), Available requests, the offer form, Our offers (MW_005 filters, Mark as
  delivered), Client inquiries. The order modal shows the client contact to the winner only.
- Client My Orders on the real API: list (filters, search, pages, New offer, sidebar badge) and
  details (submitted data in form-step sections, offers with every template field, accept /
  reject / ask / compare, Q&A, winner contact, cancel, confirm receipt, real timeline).
- Still mocked (out of scope): Competitor offers, the company settings saves (merged into the
  real account), the rest of the customer portal (companies directory, account, notifications,
  support).

## Assumptions (the plan's §5 defaults + answers, for the Team Lead)

1. `feature/real-my-orders` was not in this clone: My Orders was rebuilt in MW_005 (that
   branch's full-order PDF stays for later).
2. Orders from before MW_005 stay `under_review`, unmatched (spec: matches at submission only).
3. International scope must cover the order (shipping → shipping|both, customs →
   customs|both, shipping + customs → both).
4. "MirhalGo Partner #N" is per order, by first offer.
5. Offer details are JSON validated by the shared schema; totals are columns.
6. `GET /api/company/me` is real; settings saves stay mocked (a mocked change is lost on reload).
7. Demo tools removed; suspension via `approve-company --suspend | --allow`.
8. The company-side comparison stays on the mocked Competitor offers page (the Compare buttons
   on real requests / offers were removed); the client-side comparison uses real offers.
9. Completion sets the balance to 5 when below 5; never lowers it.
10. Questions allowed on submitted / accepted offers until the order is completed or cancelled;
    a reply is allowed while the inquiry is open; question 5–1000 characters (the existing
    MW_002 rule; the plan text said 10).
11. All offers rejected → the order stays `offers_received`.
12. An edited offer shows "Updated" but is not "new" again for the client.
13. Client events are stored; the customer Notifications page stays mocked.
14. Unmatched orders: `order_unmatched` log line + the `unmatched_orders` view, no email.
15. Demo emails `demo.company2@`, `demo.company3@`, `demo.customer@mirhalgo.com`.
16. "Completed" in Our offers = our accepted offer on a completed order; the KPI periods use
    Cairo for "this month".
17. A cancelled order's reason is stored on the order and in the status history.
18. **A company whose offer submission is suspended is not matched** to orders submitted
    during the suspension, and allowing it again does not bring those orders back. This is the
    spec's literal rule (§3: "approved, and offer submission is allowed"; matches are created
    once). Alternative for the Team Lead: match suspended companies too and only block their
    offers (already enforced by `submit_offer` / `update_offer`).
19. Questions on a cancelled or completed order stay answerable but no longer count as
    "awaiting reply" (badge + Overview).
20. Without mocks, the company Settings saves (out of scope) are shown as "coming soon".

## Fixes after the code review (2026-12-01)

- Company Settings saves no longer flip back: the mock keeps them per account and answers
  `GET /company/me` with the real account + the changes; without mocks they are not offered
  (they had no endpoint → 404). The test harness now orders handlers like the browser (the
  app mocks before the real API).
- "New" offer tags stay for the whole visit (the 30 s refresh used to clear them); the server
  stamps "seen" only on the offers it returned (one arriving meanwhile stays new).
- Open questions on cancelled / completed orders leave the "awaiting reply" badge (migration
  `20261201000004_dashboard_open_inquiries.sql`) and the Overview list.
- `seed:demo-company` runs without `DEMO_CUSTOMER_PASSWORD` (the client is skipped with a
  message); `--remove` refuses up front, naming the orders, when a client's order keeps the
  company's accepted offer (instead of a foreign-key error half way).
- The `order_delivered` audit line carries the order reference; README demo-tools text removed.
- Each fix has a regression test that fails on the old code.

## Tests

| Suite             | Before | After |
| ----------------- | -----: | ----: |
| shared (Vitest)   |    140 |   150 |
| backend (Vitest)  |    146 |   188 |
| frontend (Vitest) |    222 |   221 |
| E2E (Playwright)  |     97 |    97 |
| PGlite SQL checks |      — |    36 |

- PGlite (`scratchpad/pg/check.mjs`, outside the repo like earlier phases): matching rules,
  every transition and error, idempotent repeats, one accepted offer, ledger once per order,
  KPIs per range, privileges, an old order through the upgrade.
- Backend: an in-memory supabase fake (`backend/test/fakeDb.ts`); a deliberate leak of the
  winner identity / client contact fails 3 tests.
- Frontend: fakes of the real company and orders APIs (`test/company/fakeCompanyApi.ts`,
  `test/portal/fakeOrders.ts`), also served to Playwright (`e2e/marketplace.ts`), so unit
  tests and E2E share one contract.
- Frontend total went down: the MW_004 mock-API tests (15) were replaced by 5 tests of what
  the mock still serves; the real rules are now tested in the backend and on PGlite.

## Real run on `mirhalgo_v1`

_Pending: needs `DEMO_CUSTOMER_PASSWORD` in `backend/.env`, then the demo seed and the
journey script._

## Open items

- Migration `20261201000004_dashboard_open_inquiries.sql` is written and checked on PGlite
  (36 checks) but **not pushed** to `mirhalgo_v1` yet (waiting for the developer's OK).

- Deployed preview (needs the Render + static-host accounts) and Lighthouse there.
- Demo video (the developer records it; steps below).
- The mocked customer Notifications still link to the old fake orders (`ord_118`…).
- Removing a demo company fails while a real client's order keeps its accepted offer.
- No admin panel: approvals and suspensions only through the CLI.
- zod 4 upgrade still separate.

## Demo video (spec deliverable 3)

1. Log in as the demo client → New Request → an international **sea** shipping order.
2. Log in as `demo.company@` and `demo.company2@` (two browsers): the request is on both
   Overviews ("New"); each submits an offer; Offers submitted +1.
3. Client: My Orders shows "New offer"; open the order → two anonymous offers; Compare.
4. Client asks company 2 a question → company 2 Overview → reply → the client sees it.
5. Client rejects company 2's offer (reason) → company 2 Offers rejected +1, reason visible.
6. Client accepts company 1's offer (final) → banner + company 1 contact; company 2 sees
   "Not selected" (Offers rejected unchanged); company 1 Offers accepted +1 and the client
   contact in the order details.
7. Company 1 → Our offers → Mark as delivered → client confirms receipt → Completed orders +1,
   the client's balance back to 5. Show the Overview numbers after every step.
