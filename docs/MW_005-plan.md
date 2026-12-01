# MW_005 plan: Company Overview (full stack) + client ↔ company connection

Spec: `docs/MW_005.md` (copied from the developer's spec folder on 2026-12-01). It is the single
source of truth. Where the spec is silent, this plan proposes a default (§5).

Branch: `feature/mw-005` from `main` (`d26f15b`, MW_001–MW_004 merged).
Status: **approved by the developer on 2026-12-01 (all §5 defaults accepted).** In progress.

### Answers already given (2026-12-01, by the developer)

- **`feature/real-my-orders` is not in this clone.** The real My Orders is rebuilt inside MW_005,
  designed for offers from the start. That branch's full-order print / PDF is left for later.
- **Old orders** (`under_review`, submitted before MW_005, no matches) stay as they are:
  companies never see them; the client still sees them in My Orders. New orders start at
  `awaiting_offers`.
- **International scope must cover the order:** shipping-only order → company scope `shipping`
  or `both`; customs-only → `customs` or `both`; shipping + customs → `both` only.
- **Partner number is per order:** `#001`, `#002`… in the order the companies first offered on
  that order. A client cannot link one company across two orders.

### Rules carried over

- Commit locally after each phase. **No push and no PR until the developer says so**
  (`AbdulRhmanTech` has read-only access to the repo).
- **Every migration push to `mirhalgo_v1` and every seed / script run against it waits for the
  developer's OK** (it is the only Supabase project).
- Design tokens only, RTL logical utilities, all copy in i18n (formal MSA), shared Zod on both
  sides, `HttpError` codes, build + lint + tests after every phase.

---

## 1. Checklist (everything the spec asks for)

### Business rules (spec §1–§3)

- [ ] No admin step: a submitted order is `awaiting_offers` and visible to matched companies at
      once; an offer is visible to the client at once.
- [ ] Matches created once, inside the submit transaction, for every approved company with
      offer submission allowed and matching services (international: activity + mode + scope;
      domestic: activity + loading region or "all regions"; China: activity + site).
- [ ] No match → the order still saves; an `order_unmatched` log line (and a DB view) for the team.
- [ ] Order lifecycle `awaiting_offers → offers_received → in_progress → delivered → completed`,
      cancel only before acceptance; every change in `order_status_history`.
- [ ] Offer lifecycle `submitted | accepted | rejected | not_selected | order_cancelled`.
- [ ] Acceptance is final; the other offers become `not_selected` (not `rejected`).
- [ ] Identity: anonymous "MirhalGo Partner #NNN" until acceptance; then the client sees the
      winner's name + contact, and only the winner sees the client's contact.
- [ ] Completion: company marks delivered → client confirms, or automatically after 7 days →
      `completed` → balance reset to 5 (once per order). Cancelling never restores a request.
- [ ] `approve-company <email>` CLI (never automatic).

### Company Overview (spec §4)

- [ ] 4 KPI cards (submitted / accepted / rejected / completed orders); average response time
      and on-time rate removed. Each card opens _Our offers_ with the matching filter.
- [ ] Period selector: All time (default) · This month · Last 30 days. Offer cards by submission
      date, completed orders by completion date. One server-side aggregate.
- [ ] Requests awaiting our offer (≤ 8, newest first, "New" until opened, Submit offer).
- [ ] Our latest offers (5, live status) → opens the offer in _Our offers_.
- [ ] Inquiries awaiting reply → inquiry modal, reply saved.
- [ ] Recent activity (10, relative time "منذ 5 دقائق") from backend events (9 types).
- [ ] Sidebar badges from the same dashboard response.
- [ ] Refresh on window focus, every 30 s, and after every action.
- [ ] Skeleton, empty and error (+ Retry) state per block; suspended banner + disabled buttons.

### Company sections that become real (spec §5)

- [ ] Available requests + order details modal (contact data never returned before acceptance;
      winner gets it after).
- [ ] Offer form: submit + edit (edit only `submitted` and order open; multiple offers per order).
- [ ] Our offers: filters All · Awaiting response · Accepted · Rejected · Not selected ·
      Completed · Order cancelled; rejection reason; **Mark as delivered** (confirm).
- [ ] Client inquiries: list, modal, one final reply.
- [ ] Competitor offers and Account settings stay on mock data.

### Client (spec §6)

- [ ] My Orders: real list, status, offer count, last update, status filter, search by id,
      "New offer" indicator, sidebar badge = orders with unseen offers.
- [ ] Order details: Details tab; Offers tab (anonymous label, total, all template fields,
      submission date + "Updated", Accept with the final-confirmation modal, Reject with an
      optional reason ≤ 300, Ask a question, the Q&A under each offer, Compare offers); after
      acceptance the "Your shipment is in progress" banner, winner name + contact, others "Not
      selected"; Timeline tab.
- [ ] Cancel order (required reason, only `awaiting_offers` / `offers_received`).
- [ ] Confirm receipt (only `delivered`).

### Backend (spec §7–§9)

- [ ] 9 company endpoints + 7 client endpoints (spec tables).
- [ ] Transactions: submit order (+ matches + events), submit offer, accept (row lock,
      idempotent, never two accepted), cancel, complete (+ balance reset, unique per order).
- [ ] Storage: order columns, matches, offers, inquiries, activity events, history rows, indexes.
- [ ] Security: server-side scoping per company / client, no raw orders to company sessions,
      every action re-checks ownership + status, rate limits (offers 30/h/company, inquiries
      20/h/client, replies 60/h/company), plain-text length-limited inputs.
- [ ] Seed: demo client (`demo.customer@…`, password from env) + 2 more approved demo companies
      with different services; `approve-company` script.

### Deliverables

- [ ] Commits / PR notes (`docs/MW_005-PR.md`), migrations, README (seed + `approve-company`).
- [ ] Deployed preview (needs the developer's Render + static-host accounts).
- [ ] Demo video (recorded by the developer; a step list is in the PR notes).

---

## 2. Data model (migrations, all backend-only)

**Migration 1: `…_marketplace.sql`**

- `order_status` + `delivered`. `submit_order` inserts `awaiting_offers` (was `under_review`).
  `under_review`, `awaiting_approval` and `rejected` stay in the enum (old rows, no new use).
- `orders` + `accepted_offer_id`, `accepted_at`, `delivered_at`, `completed_at`,
  `completion_mode` (`manual | auto`), `cancelled_at`, `cancel_reason` (3–300), with checks that
  tie each column to its status.
- `companies` + `offer_submission` (`allowed | suspended`, default `allowed`).
- `order_company_matches` (order, company, `matched_at`, `first_viewed_at`; PK order + company;
  index company + matched_at).
- `offers`: id `OF-000001` (sequence), order, company, template, `details jsonb` (validated by
  the shared `offerSchemas[template]` on the server, the only writer), totals as columns
  (`foreign_amount`, `foreign_currency`, `egp_amount`), status, `rejection_reason` (≤ 300),
  `submitted_at`, `updated_at`, `decided_at`, `client_seen_at`. A partial unique index allows
  **one `accepted` offer per order** (the database itself refuses two). Indexes: company +
  status + submitted_at, order.
- `inquiries`: id `IQ-000001`, offer, order, company, customer, question (10–1000), reply
  (10–2000), status (`awaiting_reply | replied`), `asked_at`, `replied_at`. Index company +
  status + asked_at.
- `activity_events`: audience (`company | customer`), recipient id, type, order, offer, inquiry,
  actor type + id, `created_at`, `metadata jsonb`. Index recipient + created_at.
- `unmatched_orders` view (orders with no match) for the team.
- RLS enabled on every new table, all privileges revoked from `anon` / `authenticated`: the API
  (service role) is the only way in. Companies keep **no** access to `orders`.

**Migration 2: `…_marketplace_functions.sql`** (SECURITY DEFINER, `service_role` only, each one
transaction)

- `match_order(order)`: called by `submit_order`; inserts matches + `request_matched` events.
- `submit_offer`, `update_offer`, `accept_offer` (`select … for update` on the order; a repeat
  call on the same accepted offer returns success and changes nothing), `reject_offer`,
  `cancel_order`, `mark_delivered`, `complete_order(order, mode)`, `complete_overdue_orders`
  (delivered > 7 days), `ask_inquiry`, `reply_inquiry`.
- `company_dashboard(company, range)`: KPIs + badge counts in one aggregate query.
- Balance on completion: a `reset` ledger row with key `complete:<order>` to 5 (never lowers a
  balance above 5, see Q5).

---

## 3. Phases (commit + short report after each)

### Part A: backend

**A1. Shared contract** (`shared/`)

- New status / type constants: order statuses (+ `delivered`), offer statuses, inquiry statuses,
  activity types, period ranges, the company offer filters.
- Replace the MW_002 / MW_004 placeholder shapes the spec changes: customer `Offer`
  (`pending/selected/approved`) becomes the template-based offer seen by the client;
  `CompanyOrderStatus` / `CompanyOfferStatus` follow the new lifecycles; `CompanyKpis` loses the
  two removed cards; activity types match spec §4.5.
- Schemas: reject reason (≤ 300, optional), cancel reason (required), question, list queries
  (company requests / offers / inquiries, client orders), dashboard range.
- `toCompanyOrder` stays the single privacy filter; a second mapper for the winner.

**A2. Migrations** (tested on PGlite like earlier phases; push only with the developer's OK).

**A3. Company API** (`routes/company.ts`, `services/company/*`)

- The 9 spec endpoints + `GET /api/company/me` (real identity + `offerSubmission`, see Q2).
- `requireRole('company')` + approved status on every route; ids resolved through the match /
  ownership, never from the client.
- Rate limits: offers 30/h, replies 60/h per company.

**A4. Client API** (`routes/orders.ts` extended)

- `GET /api/orders` (filter, search, pages), `GET /api/orders/:ref` (details + offers +
  inquiries + timeline, marks offers seen), accept / reject / inquiries / cancel / confirm.
- Winner identity only after acceptance; no competitor data ever. Inquiries 20/h per client.

**A5. Scripts**

- `npm run approve-company -w backend -- <email> [--suspend | --allow] --yes` (dry run without
  `--yes`, prints the project ref, refuses production without `--allow-production`, like the
  demo seed).
- Demo seed: + demo client and 2 approved demo companies with different services (passwords
  from env, never printed).
- `npm run cleanup -w backend` also runs the 7-day completion.

### Part B: frontend

**B1. Company portal goes real**

- Remove the MSW handlers for every real endpoint (competitors + settings stay mocked).
- Overview: 4 KPIs + period selector (`?range=`), card links to _Our offers_ filters, server
  "New" (`first_viewed_at`) instead of the local `seen.ts` store for requests, relative times,
  `refetchInterval: 30_000` + focus + invalidation, per-block skeleton / empty / error.
- Requests, offer modal, Our offers (new tabs, rejection reason, Mark as delivered + confirm),
  Inquiries: wired to the API; suspended banner + disabled buttons from `offerSubmission`.

**B2. Client My Orders goes real**

- List (status tabs, search, "New offer" dot, sidebar badge).
- Details: Details / Offers / Timeline tabs; offer cards per template; accept (final modal),
  reject (reason), ask + Q&A thread, compare; after-acceptance banner + winner contact; cancel
  (reason), confirm receipt.
- Remove the fake orders / offers from the customer mocks (the rest of the customer mocks
  stay).

**B3. Tests, real run, docs**

- Backend: unit + HTTP tests for every endpoint, privacy (no contact key before acceptance, no
  competitor data for clients), concurrency (two accepts at once → one accepted), rate limits.
- Frontend unit tests + E2E for both portals (API mocked at the network level, as before).
- Real run on `mirhalgo_v1` (with OK): the full spec journey with the demo accounts, KPI numbers
  checked after each step, test data cleaned.
- README, `docs/MW_005-PR.md`, CLAUDE.md §17.

---

## 4. Conflicts with earlier work

- **MW_004 mocks:** company Overview / requests / offers / inquiries mocks are removed; the
  "Reset demo data" and suspension demo tools stop making sense for real data (Q3).
- **Competitor offers (mocked) vs real offers:** the comparison inside _Our offers_ uses mock
  competitor data, so it will not match real orders. Proposal: hide the Compare button on real
  offers until the competitors backend exists (Q4).
- **Customer portal `Offer` type and `awaiting_approval` tab** (MW_002) are replaced by the
  MW_005 lifecycle; the tab goes away.
- **Company "New" store (`seen.ts`)** stays only for offers' status changes; requests use the
  server's `first_viewed_at`.
- **Balance "X of 5"** stays fixed at 5 (spec).
- **`useOrderSections` (company) and the customer details** share one sections builder.

---

## 5. Open questions (proposed defaults; say "OK" or change)

1. **Offer details storage:** `jsonb` validated by the shared Zod schema, totals as real columns
   (KPIs and sorting use the columns). The order itself stays fully columnar. OK?
2. **`GET /api/company/me` becomes real** (legal name, email, status, `offerSubmission`; alias
   null, `hideOffers` false). Settings _saves_ stay mocked (spec: out of scope), so a mocked
   change does not survive a reload. OK?
3. **Demo tools:** remove "Reset demo data" and the browser suspension switch for the real
   sections; suspension is set with `approve-company <email> --suspend | --allow`. OK?
4. **Compare on real offers:** client-side compare uses real offers (spec §6). Company-side
   competitor comparison stays mocked, so the Compare button in _Our offers_ is hidden for now.
   OK?
5. **Balance reset on completion:** set to 5 when below 5; a balance already ≥ 5 is left as is
   (no admin grants exist yet, so in practice always "back to 5"). OK?
6. **Asking a question:** allowed on `submitted` or `accepted` offers until the order is
   completed or cancelled; a reply is allowed while the inquiry is open, whatever the order
   status. Question 10–1000 chars (the existing customer `questionSchema`).
7. **All offers rejected:** the order stays `offers_received` (new offers may still come); the
   client can still cancel.
8. **Edited offer after the client saw it:** shows the "Updated" tag; it does not count as a new
   unseen offer again.
9. **Client activity events** are written (spec §7.4) but the customer Notifications page stays
   mocked (notifications are out of scope).
10. **Unmatched orders:** an `order_unmatched` audit log line + the `unmatched_orders` view. No
    email.
11. **Demo emails:** `demo.customer@mirhalgo.com`, `demo.company2@mirhalgo.com`,
    `demo.company3@mirhalgo.com` (same domain question as MW_004). Passwords from
    `DEMO_CUSTOMER_PASSWORD` / `DEMO_COMPANY_PASSWORD`.
12. **No new libraries** are planned (relative time uses `Intl.RelativeTimeFormat`).
