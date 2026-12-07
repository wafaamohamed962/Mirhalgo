# MirhalGo (مرحال جو)

Shipping marketplace built in Egypt.

- **MW_001** ([spec](docs/MW_001.md)): landing page, customer sign up with email OTP, login
  (email or phone), forgot password, persistent session.
- **MW_002** ([spec](docs/MW_002.md)): **A.** shipping-company registration (4-step wizard,
  documents, email OTP, application status, full stack) · **B.** customer portal (`/app`:
  New Request, My Orders, Companies, Account, Notifications, Help & Support), frontend only on
  an MSW mock API whose shapes match the future real API.
- **MW_003** ([spec](docs/MW_003.md), [PR notes](docs/MW_003-PR.md)): Arabic copy in MSA,
  company country → region, "Back to home" · **New Request, full stack**: reference data,
  request balance, server drafts + uploads, idempotent submit, 3 forms (international,
  domestic, China), success screen with print and PDF.
- **MW_004** ([spec](docs/MW_004.md), [plan](docs/MW_004-plan.md), [PR notes](docs/MW_004-PR.md)):
  one `/login` routed by role and company status (real `GET /api/me`) · a demo company seed
  script · the **company portal** (`/company`: Overview, Available requests, Our submitted
  offers, Competitor offers, Client inquiries, Account settings), frontend only on an MSW mock
  API that enforces the privacy rules and keeps the demo data per account.
- **MW_005** ([spec](docs/MW_005.md), [plan](docs/MW_005-plan.md), [PR notes](docs/MW_005-PR.md)):
  the **client ↔ company marketplace, full stack**. A submitted order reaches every approved
  company whose services match it; companies send offers; the client asks questions, rejects
  or accepts (final; the others become "not selected"); the winner marks it delivered and the
  client confirms (or it completes after 7 days, balance back to 5). Real company Overview
  (KPIs per period, requests, offers, inquiries, activity), Available requests, Our offers,
  Client inquiries, and the client's real My Orders. Competitor offers and the company settings
  saves stay mocked.
- **MW_006** ([spec](docs/MW_006.md), [PR notes](docs/MW_006-PR.md), [payments](docs/payments.md)):
  the **complete company dashboard, full stack**. A company is an organization with members
  (Owner, Manager, Agent; invitations; permissions checked by the server on every endpoint).
  New sections: Shipments (milestones, documents, the client's timeline), Reviews (the client
  rates after completion, the company replies), Reports (CSV export), Help & Support, and every
  Settings tab (profile, services, documents with expiry, account security, team, notifications,
  privacy, preferences, billing, danger zone). Competitor offers are real. In-app notifications
  (Realtime + polling) and emails through an outbox. Money is stored as integer minor units +
  ISO currency codes. Payment-ready foundations behind `PAYMENTS_ENABLED=false`.

```
React SPA (Vercel / Netlify / Cloudflare Pages)
   │  supabase-js (anon key only, session)      fetch → /api/*
   ▼
Node/Express API (Render, Frankfurt)  ── service-role key, SMTP, OTP logic
   ▼
Supabase (Central EU, Frankfurt): Auth + Postgres
```

| Folder                                | What                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------ |
| `frontend`                            | Vite + React 18 + TypeScript + Tailwind v4, React Router, TanStack Query |
| `frontend/src/mocks`                  | MSW handlers for the still-mocked customer sections (Account, Support)   |
| `frontend/src/features/requests`      | The New Request forms + success page (MW_003, real API)                  |
| `frontend/src/features/companyPortal` | The company portal (MW_004; real API since MW_005, complete in MW_006)   |
| `backend`                             | Express 4 API: auth, contact, company registration, own email OTP        |
| `shared`                              | Zod schemas + types used by **both** web and api (`@mirhalgo/shared`)    |
| `backend/supabase/migrations`         | Database schema + RLS (the only way to change the schema)                |
| `docs`                                | Specs, plans, PR notes, `payments.md`, image credits                     |

## Requirements

- Node.js 22.12+ and npm 10+ (MSW 3 needs 22.12)
- [Supabase CLI](https://supabase.com/docs/guides/cli) (to push migrations)
- Gmail account `mirhalgov1@gmail.com` with 2-Step Verification and an **App Password**

## 1. Install

```bash
git init            # if not already a git repo (needed for the Husky pre-commit hook)
npm install
npm run build -w shared   # required before running web/api, and after editing shared
```

## 2. Environment variables

Copy the blocks from [`.env.example`](.env.example) into two files. **Never commit them.**

**`frontend/.env`** (public, ends up in the browser bundle):

| Variable                     | Value                                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`          | `https://wpcpxmwkihaismxbdxip.supabase.co`                                                         |
| `VITE_SUPABASE_ANON_KEY`     | Supabase → Project Settings → API keys → **anon / publishable**                                    |
| `VITE_API_URL`               | `http://localhost:4000` (prod: the Render URL)                                                     |
| `VITE_USE_MOCKS`             | `true`: customer-portal data from the MSW mocks (until the API exists). New Request is always real |
| `VITE_SHOW_COMPANY_IDENTITY` | `true` (default) · `false` hides company names in the directory                                    |

**`backend/.env`** (secret, server only):

| Variable                    | Value                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `PORT`                      | `4000`                                                                                        |
| `SUPABASE_URL`              | same project URL                                                                              |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → API keys → **service_role / secret** (never in web)                                |
| `SMTP_HOST` / `SMTP_PORT`   | `smtp.gmail.com` / `465`                                                                      |
| `SMTP_USER`                 | `mirhalgov1@gmail.com`                                                                        |
| `SMTP_PASS`                 | the 16-character Gmail **App Password**                                                       |
| `CONTACT_TO`                | `mirhalgov1@gmail.com`                                                                        |
| `OTP_PEPPER`                | random, 32+ chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `CORS_ORIGINS`              | comma-separated web origins, e.g. `http://localhost:5173`                                     |

MW_006 adds (all optional, defaults in brackets):

| Variable               | Value                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `APP_URL`              | the web app, for links in emails (invitations, notifications) [`http://localhost:5173`]                            |
| `PUBLIC_API_URL`       | this API as the internet sees it, for the email unsubscribe links [`http://localhost:4000`]                        |
| `SUPPORT_INBOX`        | where new tickets and company messages are emailed (`mirhalgov1@gmail.com`). Unset = not emailed; empty is refused |
| `MAIL_PROVIDER`        | `smtp` (Gmail) or `log` (development: prints the subject only) [`smtp`]                                            |
| `PAYMENTS_ENABLED`     | `false`. Keep it off until a gateway is integrated: see [`docs/payments.md`](docs/payments.md) [`false`]           |
| `JOBS_ENABLED`         | run the scheduled jobs inside the API; `false` when an external scheduler runs them [`true`]                       |
| `DEMO_MEMBER_PASSWORD` | the demo Manager and Agent (`seed:demo-history`). Development / staging only, never committed                      |

The API validates these at startup and exits with the list of missing names (values are
never printed).

## 3. Supabase setup (once)

The Supabase project lives in `backend/supabase/`. Run the CLI **from `backend/`** (or pass
`--workdir backend` from the root):

```bash
cd backend
npx supabase login
npx supabase link --project-ref wpcpxmwkihaismxbdxip
npx supabase db push --remote     # applies backend/supabase/migrations to mirhalgo_v1
npx supabase migration list --remote   # local vs remote
```

Dashboard settings (Authentication):

- **Confirm email: ON** (unverified users cannot log in).
- **Allow new users to sign up: OFF**: signup only through our backend (Admin API).
- Supabase's own email templates are unused: we create users through the Admin API and send
  our own OTP emails.

The migrations also create the private Storage buckets `company-documents` (5 MB, PDF/JPG/PNG)
and `company-logos` (2 MB), plus a restrictive policy: only the backend can read or write them.

The MW_003 migrations add:

- **Reference data** (countries, regions, cities, ports, airports, container / truck types,
  shipping lines, transit estimates), readable by everyone, written only by migrations. Truck
  types, container types and shipping lines are **placeholder** lists (`-- PLACEHOLDER` in
  `…20261122000003_reference_logistics.sql`) until the demo lists arrive.
- **Request balance:** `customer_balances` + the append-only `balance_ledger` (5 on email
  verification).
- **Orders:** `order_drafts`, `order_uploads`, `orders` and their detail tables, plus the
  `submit_order` function (one transaction).
- The private bucket **`order-attachments`** (10 MB; PDF, DOC/DOCX, XLS/XLSX, CSV, JPG, PNG,
  WEBP), backend only like the company buckets.

**Cleanup** (MW_003 B3): the API runs it every hour while it is running (one instance at a time,
through a lease row). It removes:

- uploads never attached to a draft or an order, after 24 h;
- drafts not saved for 30 days, with their files;
- unverified company applications after 7 days;
- **MW_005:** orders the company marked delivered more than 7 days ago without the client's
  confirmation are completed automatically (`complete_overdue_orders()`, the request balance
  goes back to 5 once per order).

Run it by hand with `npm run cleanup -w backend` (companies only:
`npm run cleanup:companies -w backend`). On a host that sleeps (Render free), also schedule
`npm run cleanup -w backend` as a cron job.

### Demo company account (MW_004)

One approved demo company lets the team log in to the company portal from the normal `/login`
page. **Development and staging only.** Production gets it only with the Team Lead's approval.

- Company: "أليكس إكسبريس للشحن الدولي واللوجستيات", Egypt / Alexandria, international
  shipping and customs.
- Email `demo.company@mirhalgo.com`, phone `+201000000001`, commercial register `9990000001`,
  tax number `999000001`. These are clearly fake values, but they are unique in the database:
  override them with `DEMO_COMPANY_EMAIL` / `_PHONE` / `_CR` / `_TAX` if needed.
- The password comes from **`DEMO_COMPANY_PASSWORD`** in `backend/.env`. It must meet the sign-up
  password policy. Share it with the team privately and **never commit it**. The script never
  prints it.

The script uses the same code as a real company sign-up (shared schema, placeholder PDF
documents checked like uploads, the `create_company_registration` function). It then verifies
the email and moves the application to `approved` (actor `system`). It sends no email.

```bash
npm run build -w shared && npm run build -w backend   # the script runs from dist/
npm run seed:demo-company -w backend                  # dry run: validates, touches nothing
npm run seed:demo-company -w backend -- --yes         # creates (or re-approves) the account
npm run seed:demo-company -w backend -- --yes --reset-password   # also sets the password again
npm run seed:demo-company -w backend -- --remove --yes            # deletes it (rows + files)
```

- Without `--yes` it is a dry run: nothing is read from or written to the database.
- It always prints the target Supabase project.
- It refuses `NODE_ENV=production` unless `--allow-production` is given.
- Running it again is safe:
  - an existing demo account is only re-approved;
  - its password changes only with `--reset-password`;
  - an email that belongs to any other account (a customer, or a company with other legal
    numbers) is never changed.
- `--remove` deletes only that demo company.

### Demo accounts for the marketplace (MW_005)

`seed:demo-company` now seeds **three approved demo companies** with different services and
**one demo client**, so the whole journey (two companies offering, "not selected", comparison)
can be shown. Same commands and safety rules as above; `--remove` removes the client first
(its orders and files), then the companies.

| Account                      | Services                                                  | Receives                        |
| ---------------------------- | --------------------------------------------------------- | ------------------------------- |
| `demo.company@mirhalgo.com`  | international sea / air / land, shipping + customs        | sea, air, land orders           |
| `demo.company2@mirhalgo.com` | international sea / land (shipping + customs) + domestic  | sea, land, every domestic order |
| `demo.company3@mirhalgo.com` | international air (shipping only) + SHEIN / Chinese sites | air shipping-only, China orders |
| `demo.customer@mirhalgo.com` | the demo client (5 requests)                              |                                 |

- Companies: password **`DEMO_COMPANY_PASSWORD`** (all three). Phones `+20100000000{1,2,3}`,
  commercial registers `999000000{1,2,3}`, tax numbers `99900000{1,2,3}`.
- Client: password **`DEMO_CUSTOMER_PASSWORD`** (required to seed, same policy, never
  printed); optional `DEMO_CUSTOMER_EMAIL` / `DEMO_CUSTOMER_PHONE` (default `+201000000010`).
- A sea order therefore reaches companies 1 and 2; an air shipping order 1 and 3.
- Removing a company whose offer a real client accepted fails on purpose (the order keeps
  its accepted offer): remove or complete those orders first.

### Approving companies (`approve-company`, MW_005)

There is no admin panel yet: a company application is approved **only** from this CLI, never
automatically. It can also suspend or allow a company's offers (a suspended company sees a
banner and cannot submit or edit offers).

```bash
npm run build -w shared && npm run build -w backend
npm run approve-company -w backend -- company@example.com            # dry run
npm run approve-company -w backend -- company@example.com --yes      # approve
npm run approve-company -w backend -- company@example.com --suspend --yes
npm run approve-company -w backend -- company@example.com --allow --yes
```

- Approval follows the application rules (`pending_review` / `changes_requested` → `approved`,
  actor `admin`); an unverified or rejected application is refused.
- Same safety as the seed: dry run without `--yes`, the target project is printed,
  `NODE_ENV=production` needs `--allow-production`, the email is printed masked.
- Matching happens when an order is submitted: a company approved later does not receive
  older orders (spec §3). Unmatched orders are logged (`order_unmatched`) and listed in the
  `unmatched_orders` view.

### MW_006: team, demo history, CLI scripts and jobs

The MW_006 migrations (`20261204000001`–`000006`) add the company organization (members,
invitations), shipments, reviews, notifications + the email outbox, support tickets, the
security logs, the audit log, the payment tables, and the private bucket **`company-files`**
(10 MB; PDF, JPG, PNG, WEBP: shipment documents, inquiry and ticket attachments), backend only.
**They are not pushed to `mirhalgo_v1` yet.**

**Team.** The person who registered the company is its **Owner**. The Owner invites Managers and
Agents from Settings → Team (email link valid 7 days, single use). An invited member sets a
password and logs in from the normal `/login`. Permissions per role: `shared/src/team.ts`.

**Demo history** (development / staging only, after `seed:demo-company`):

```bash
npm run seed:demo-history -w backend              # dry run
npm run seed:demo-history -w backend -- --yes     # writes
```

It adds `demo.manager@mirhalgo.com` and `demo.agent@mirhalgo.com` to the first demo company
(password **`DEMO_MEMBER_PASSWORD`**), a completed order with a review and the company's reply,
an active shipment with milestones, an open order with a withdrawn and an expired offer, a
commercial register expiring in 10 days, and two support tickets. Safe to run twice.

**Protected CLI scripts** (no admin panel yet). Same safety as `approve-company`: dry run
without `--yes`, `NODE_ENV=production` needs `--allow-production`.

```bash
npm run approve-change   -w backend -- <change id> --yes        # a new activity (Settings → Services)
npm run approve-document -w backend -- <document id> --yes      # a replaced document
npm run ticket-reply     -w backend -- TK-000001 "<message>" [--status=in_progress|resolved] --yes
npm run record-payment   -w backend -- MG1001 1250.50 EGP <reference> --yes   # docs/payments.md
```

**Scheduled jobs.** They run inside the API (`JOBS_ENABLED=true`), each under a lease, and are
safe to run twice:

| Job               | Every                                                     |
| ----------------- | --------------------------------------------------------- |
| `outbox`          | minute (emails, retry with backoff, failed after 6 tries) |
| `expire-offers`   | 15 minutes                                                |
| `complete-orders` | hour (the cleanup above + 7-day completion)               |
| `documents`       | day (expiry reminders 30 / 7 / 0 days, auto-suspension)   |
| `daily-summary`   | day, 9:00 Cairo                                           |
| `invitations`     | day (expired invitations)                                 |

Run them by hand with `npm run jobs -w backend -- <job | all>`. On a host that sleeps (Render
free), schedule `npm run jobs -w backend -- all` as a cron job.

## 4. Run (development)

```bash
npm run dev:api     # http://localhost:4000/api/health
npm run dev:web     # http://localhost:5173
```

## 5. Quality

| Command                        | What it does                                          |
| ------------------------------ | ----------------------------------------------------- |
| `npm run build`                | Build shared → api → web                              |
| `npm run lint`                 | ESLint (web) + type-check (api)                       |
| `npm test`                     | Vitest: shared schemas, API (supertest), web (RTL)    |
| `npm run test:e2e -w frontend` | Playwright: critical flows on desktop + 360 px mobile |
| `npm run format`               | Prettier                                              |

The E2E tests build the app and mock the API + Supabase at the network layer, so they need
no credentials. The customer portal runs on a second build with `VITE_USE_MOCKS=true`, like the
preview. First run: `npx playwright install chromium`.

**Customer portal mocks:** `frontend/src/services/api/portal.ts` is the service layer (one
function per future endpoint, typed with `@mirhalgo/shared/portal`). MSW answers them from
`src/mocks` with ~400 ms latency; mutations change the mock state until the page is reloaded.
**Exception: the user's own identity is real.** `getMe` / `updateProfile` read and write the
logged-in user's `profiles` row through RLS (`services/api/ownProfile.ts`): first/last name,
gender, email, phone. Only the avatar image is still mocked. Email/phone are read-only (the
"Change email/phone" buttons are hidden until the real API supports it).
**New Request is real** (MW_003), also with mocks on: the forms, drafts, uploads, orders,
reference lists and `/me/summary` pass through MSW to the API (`onUnhandledFrame: 'bypass'`).
**My Orders is real too since MW_005** (`services/api/orders.ts`): the fake orders and offers
were removed from the mocks. **Since MW_006 the Companies directory (with its reviews) and the
Notifications are real.** Still mocked: the avatar image, Account (security, addresses,
notification preferences, data export, delete) and Help & Support.

**Company portal: fully real since MW_006.** `frontend/src/services/api/company.ts`
(`companyApi`) calls the real `/api/company/*` endpoints for every section, including
Competitor offers and every Settings tab. `src/mocks/company` was removed. Suspend or allow a
company with `npm run approve-company -w backend -- <email> --suspend | --allow`. The demo
accounts: see "Demo accounts for the marketplace" and "MW_006" above.

The unit and E2E tests use **test fakes of the real API** (`frontend/test/company/fake*.ts`,
`frontend/test/portal/fake*.ts`) with the server's rules, not the MSW mocks.

When the real API exists: implement the same endpoints, set `VITE_USE_MOCKS=false` and delete
`src/mocks` (+ `public/mockServiceWorker.js`). Demo codes in the mocks: OTP `123456`
(change email/phone, hidden for now), password `wrong` = error state.

## 6. Security summary

- Passwords are stored and hashed by **Supabase Auth** only.
- OTP is ours: 6 digits from `crypto.randomInt`, stored as `HMAC-SHA256(code, OTP_PEPPER)`,
  compared with `timingSafeEqual`, 10 min expiry, single use, 5 attempts (counted atomically
  in SQL), new code invalidates older ones, 60 s cooldown, max 5 codes / hour / email.
- No user enumeration: signup, resend and forgot password always answer the same way; login
  errors are always "Invalid email/phone or password".
- RLS on every table. Users read their own profile and may update only name/gender.
  `email_otps` and `contact_messages` are backend-only.
- Rate limits per IP + identifier (`express-rate-limit`), helmet, strict CORS allowlist,
  10 kb JSON limit, HTML-escaped user content in emails, audit logs without passwords/codes.
- Company registration (MW_002): shared Zod schema on both sides, files checked by **real
  content** (magic bytes) + size, images re-encoded with sharp (metadata stripped), PDFs never
  parsed, private buckets with random UUID names, all-or-nothing creation (one SQL transaction +
  compensation), 3 registrations / hour / IP. Duplicate email/phone → neutral answer; duplicate
  commercial register / tax number → `COMPANY_ALREADY_REGISTERED`.
- Roles live in `app_metadata.role` (only the backend can write it); a company can never open
  the customer portal. A password reset signs out every session.
- New Request (MW_003):
  - Every authenticated call is checked with `supabase.auth.getUser`, so revoked sessions are
    refused.
  - The same Zod schema validates on both sides; the server recomputes every derived value.
  - Order files are checked by content and never opened on the server. DOCX/XLSX with macros
    are refused.
  - Submit is one transaction with a balance lock and an `Idempotency-Key`: a double click or
    two tabs never create two orders or spend twice.
  - The ledger can't be changed or deleted, even by the service role.
  - Storage paths and idempotency keys are never sent to clients.
- Marketplace (MW_005):
  - Matches, offers, inquiries and events are backend-only tables (RLS on, no policies);
    companies never read the orders table. Every change goes through one SQL function = one
    transaction that re-checks ownership and the current status.
  - A company sees an order only through its match; client name, phone, WhatsApp, receiver
    and every street address are removed on the server (`splitClientData`) unless its offer
    was accepted. The client sees a company's identity only on the accepted offer, never a
    competitor's.
  - Accepting locks the order row and a unique index allows one accepted offer per order: a
    double click or two tabs never accept twice.
  - Rate limits: offers (submit + edit) 30 / hour / company, replies 60 / hour / company,
    questions 20 / hour / client. Every text is plain text with length limits, shown escaped.

- Company dashboard (MW_006):
  - Every `/api/company/*` call checks the **membership, role and company status** on the server
    (`middleware/requireMember.ts`); hiding a button is never the only check. A deactivated member
    is refused at once and signed out of every session.
  - Invitation and email-change tokens are random, single use, stored as hashes, and expire.
  - Client contact data reaches only the winning company's members, only in Shipments. Shipment
    files marked internal are never returned to the client.
  - Files: private buckets, signed URLs of at most 5 minutes, content (magic bytes) checks.
  - Rate limits: invitations 10 / day / company, email change 3 / hour, one review per order,
    tickets 10 / day / company, report exports 20 / hour.
  - The audit log records every settings, team, document, privacy and billing change (who,
    what, before → after, when, IP). Links are limited to http / https and the server never
    fetches a user-supplied URL. CSV exports neutralise spreadsheet formulas.
  - Card and bank data are never stored or handled (`docs/payments.md`).

## 7. Deploy

### API → Render (region **Frankfurt**)

1. New **Web Service** from the repo, root directory = repo root, region Frankfurt.
2. Build command: `npm ci && npm run build -w shared && npm run build -w backend`
3. Start command: `npm run start -w backend`
4. Health check path: `/api/health`
5. Environment: every `backend/.env` variable above. Set `CORS_ORIGINS` to the deployed web
   origin(s) and `NODE_ENV=production`.

The rate limiter and the reports cache use in-memory storage: keep a **single instance** (or add
a shared store before scaling out). On a plan that sleeps, add a cron job for
`npm run jobs -w backend -- all` (MW_006 jobs). Keep `PAYMENTS_ENABLED=false`.

### Web → Vercel, Netlify or Cloudflare Pages

| Host                           | Settings                                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Netlify / Cloudflare Pages** | Base: repo root · Build: `npm run build -w shared && npm run build -w frontend` · Publish: `frontend/dist`. SPA fallback: `frontend/public/_redirects`.     |
| **Vercel**                     | Root directory: `frontend` · Build: `cd .. && npm run build -w shared && npm run build -w frontend` · Output: `dist`. SPA fallback: `frontend/vercel.json`. |

Environment: the `VITE_*` variables (`VITE_API_URL` = the Render URL, `VITE_USE_MOCKS=true`
for the preview).

After the domain is known:

- Replace `https://mirhalgo.com` in `frontend/public/robots.txt` and `sitemap.xml`.
- Add `og:url` / `og:image` in `frontend/index.html`.
- Add the web origin to the API's `CORS_ORIGINS`.

## 8. Images

Originals (4K, commercial-use licensed) live in `frontend/src/assets/images/` (`hero/`,
`about/`, `services/`). They are never shipped: the site uses AVIF + WebP exports.

```bash
npm run images -w frontend   # → frontend/public/images/<name>-{640,1280,1920,3840}.{avif,webp}
```

The script (`frontend/scripts/optimize-images.mjs`, uses `sharp`, dev-only) never upscales and
writes `frontend/src/lib/images.json` (real size + available widths) for the `srcset`. Commit the
generated files. To replace a photo: overwrite the original, run the command, and update
[`docs/image-credits.md`](docs/image-credits.md) (source, author, license). The hero preload in
`frontend/index.html` points at `/images/hero-*.avif`.

## Design tokens

All colors, typography, radius, shadows and motion live in
`frontend/src/styles/tokens.css` (the only file with hex values) and are mapped into
Tailwind in `globals.css`. The default Tailwind palette is disabled.
