# exin-be — Star Bangla Trading API

NestJS 12 · PostgreSQL 16 · Prisma 6 · Cloudinary. **One company, many roles.**
Business rules follow the app repo's `docs/backend/01–08`; this README is how the code is laid out.

## Folder layout

```
prisma/
  schema.prisma          every table (no tenantId: this is one company's database)
  sql/01_constraints.sql CHECKs and partial unique indexes Prisma can't express
                         (one Company row, exactly one Superadmin, codes/barcodes unique …)
  sql/02_views.sql       reporting views
  sql/03_indexes.sql     speed indexes: barcode-scan expressions, GIN on receipts, partial, trigram
docker/entrypoint.sh     container start: migrations, then the API
Dockerfile               multi-stage image, non-root, read-only code, healthcheck
docker-compose.yml       API + tuned PostgreSQL 16
src/
  main.ts                entry: picks a free port, starts the worker cluster
  app.module.ts          table of contents: every module is listed here
  core/                  runs for every request – you rarely touch it
    bootstrap/           cluster (workers, restarts), port fallback, helmet/CORS/body limits
    config/env.ts        every setting, checked at startup
    filters/             the ONE place errors become { error, code, requestId, retryable }
    interceptors/        timeout; response shape (Decimal → number, DATE → 'YYYY-MM-DD')
    logger/              pino: console + rotating files in logs/
  infra/                 talking to the outside world
    prisma/              PrismaService (+ tx()), Prisma-error mapping, counters, row locks
    storage/             FileStore: Cloudinary in production, local disk in development
    mail/                how email leaves the server: SMTP, Resend, file or log (@nestjs/mail)
    crypto/              password hashing (scrypt), tokens
    audit/               who did what
  common/                small pure helpers: money, dates, phone/email, zod pieces, paging
  modules/<area>/        one folder per business area, always the same shape:
    <area>.module.ts       wires the parts together (the only file at the top)
    controllers/           HTTP only: route, access decorator, @Body({ schema }) → calls a service
    services/              the rules: one transaction per change, DomainError on refusal
    dto/                   zod schemas for what the client sends
    domain/                pure rules and calculations (no database, no HTTP) + their .spec.ts tests
    guards/ decorators/ types/     only in auth
  scripts/setup.ts       npm run setup
```

```
modules/
  auth/       controllers/auth · services/auth, session · guards/auth · decorators/auth · types/auth-context · dto/auth
  roles/      controllers/roles · services/roles · domain/permissions (+spec) · dto/roles
  users/      controllers/users, admins · services/users · domain/users.rules (+spec) · dto/users
  company/    controllers/company · services/company · dto/company
  setup/      services/setup (runs on start) · domain/setup (the steps, also used by npm run setup)
  files/      controllers/files, attachments · services/files, attachments · domain/file-types (+spec) · dto/files
  products/   controllers/products, categories · services/products, categories · dto/products, categories
  barcode/    controllers/scan, barcode · services/scan, barcode · domain/barcode (+spec) · dto/scan, barcode
  expenses/   controllers/expenses, expense-accounts · services/expenses, expense-accounts · domain/expense-calc (+spec) · dto/expenses
  email/      controllers/emails · services/email-outbox, email-sender, email-test · domain/email-templates, email-retry (+specs) · dto/emails
  health/     controllers/health · services/health
  purchasing/ controllers/suppliers, purchases, warehouse · services/purchasing, sites · domain/supplier-ledger, site-stock (+spec) · dto/purchasing
  sales/      controllers/dealers, invoices, delivery · services/dealers, invoices, delivery · domain/sales-calc (+spec) · dto/sales
  factory/    controllers/factory · services/factory · domain/factory-calc (+spec) · dto/factory
  trade/      controllers/trade · services/trade · domain/trade-calc (+spec) · dto/trade
  logistics/  controllers/logistics · services/logistics · dto/logistics          (transport, courier parcels, message log)
  people/     controllers/people · services/staff, presence · dto/people         (employees, payroll, attendance, leave, reports, my-work)
  finance/    controllers/finance · services/money, capital, reports · domain/finance-calc (+spec) · dto/finance
```

Where to make a change:

| I want to… | Edit |
|---|---|
| add or change a route | `controllers/` |
| change what a request may contain | `dto/` |
| change a business rule or a database query | `services/` |
| change a calculation or a permission rule | `domain/` (and its `.spec.ts`) |
| add a new area | copy the folder shape of `expenses/`, then add its module to `app.module.ts` |

### Rules every module follows

1. **Controllers hold no logic.** Validate with `@Body({ schema })`, call the service, return.
2. **Every route is closed by default.** Open it with a decorator from `modules/auth/decorators.ts`:
   `@Public()`, `@SuperadminOnly()`, `@AdminOnly()`, `@Access('expenses', 'edit')`.
3. **Every change runs in `this.prisma.tx(async (tx) => …)`** – all or nothing – and writes an audit row.
4. **Refuse with `throw new DomainError(400, 'Message for people')`.** The error filter maps
   everything else; never return error objects.
5. **Money is `Decimal`.** Use `d()`, `round2()`, `sumD()` from `common/money.ts`. Never `Float`.
6. **Changing stock = lock rows (`lockProducts`), write a `StockMove`, update `Product.stock`,
   bump the books version, write the audit row – in one transaction.**
7. **Pure calculations get their own file and a `.spec.ts`**, matching the app's `shared/domain`.

New area: copy the `expenses/` folder shape, then add its module to `app.module.ts`.

## Roles and accounts

| Role | How many | Can do | Created by |
|---|---|---|---|
| **Superadmin** | exactly 1 (enforced by the database) | everything, and is the only one who manages admins | `.env` on first start |
| **Admin** | any | everything except managing admins and the Superadmin | the Superadmin |
| **Accountant, Sales, Warehouse, Staff, custom** | any | the screens an admin gives the role (none / view / edit) | an admin or the Superadmin |

- Everyone signs in with **email or phone** + the password they were given.
- Admins and the Superadmin set passwords, change roles, and **put accounts on hold** (the person is
  signed out everywhere at once). Nobody holds, removes or re-roles themselves.
- The Superadmin sees the **registry of admins** at `GET /api/admins`.
- 8 wrong passwords lock the account for 10 minutes; sign-in is also rate-limited per IP.
- The Superadmin changes their own password at `POST /api/me/password`. If it is lost:
  `npm run setup -- --reset-password`.

## API (all under `/api/v1`)

| | Route |
|---|---|
| Public | `GET health/live` · `GET health/ready` · `GET status` · `POST login { login, password }` |
| Signed in | `GET me` · `POST logout` · `POST logout-others` · `POST me/password` · `GET company` |
| Superadmin | `GET/POST admins` · `PATCH me` (own name, email, phone) |
| Email (admins) | `GET emails` (log) · `POST emails/test` · `POST emails/:id/retry` |
| Admin | `users` (list, create, edit, `/:id/password`, `/:id/hold`, `/:id/release`, `/:id/unlock`, delete) · `roles` (+ `roles/pages`) · `PATCH company` |
| Files (point 8) | `POST files` · `GET files?id=` · `GET files/:id/download` · `GET files/:id/link` · `DELETE files?id=` · `POST attachments/attach` · `POST attachments/detach` |
| Products | `products` (+ `/:id/stock-moves`, `/archive`, `/restore`) · `POST stock/adjust` · `categories` |
| Barcodes (point 7) | `POST scan` · `GET scans` · `POST barcodes/new` · `POST barcodes/labels` |
| Expenses (point 9) | `expenses` · `expenses/heads` · `expenses/overview` · `expenses/heads/:head` (one click) · `expense-accounts` (+ `/:id` statement) · `expense-entries` |
| Buying | `suppliers` (+ `/:id` ledger, `/:id/items`) · `supplier-payments` · `purchases` (+ `/:id/receive`) · `warehouse/to-receive` |
| Warehouse | `warehouses` · `warehouse/stock` (per site) · `stock-transfers` |
| Selling | `dealers` (+ `/:id` ledger) · `receivables` · `collections` · `quotes` (+ `/:id/status`) · `invoices` (+ `/:idOrNo`, `/:id/close-remainder`) |
| Delivery | `deliveries` (+ `/pending`, `/loading-list`, undo) · `returns` |
| Factory | `factories` · `factory-estimates` · `factory-orders` (+ `/amend`, `/receive`, `/bills`, `/payments`, `/settle`) · `productions` · `products/:id/at-factory` |
| Trade | `shipments` (+ `/alerts`, `/basics`, `/trade`, `/steps/:key`, `/costs`, `/duties`, `/customs`, `/customs/docs`, `/customs/stages/:stage`, `/events`, `/realise`) |
| Transport, courier | `vehicles` (+ `/stats`) · `transport/alerts` · `trips` (+ `/status`) · `transport/costs` · `parcels` (+ `/status`) · `messages` |
| People | `employees` (+ `/status`, `/history`) · `advances` · `payroll` (+ `/runs`) · `workplaces` · `staff-transfers` · `attendance` (+ `/register`, `/day`, `/check`) · `leave` (+ `/decide`, `/balance`, `/quota`) · `work-reports` · `my-work` · `sales-targets` |
| Money | `cashbook` (+ `/entries`, `/accounts`, `/opening`) · `account-transfers` · `tax` (+ `/rates`, `/settings`, `/country`, `/payments`, `/vat-report`) · `change-notes` · `products/cost-change` · `fixed-assets` (+ depreciation, dispose) · `investors` · `investor-money` · `profit-distributions` |
| Reports | `dashboard` · `reports/pnl` · `reports/pnl-months` · `reports/sales` · `reports/payables` |

Every change accepts an `Idempotency-Key` header: a retried request gets the first answer back instead of running twice (24 hours, per signed-in person).

Errors are always `{ "error": "Message for people", "code": "DUPLICATE", "requestId": "…", "retryable": false }`.
`code` is stable (see `src/common/errors/error-codes.ts` and the integration guide §6); `retryable: true`
means the same request with the same `Idempotency-Key` may be sent again safely.

## Setup

> ⚠ This machine's global npm was found tampered with (hidden code in
> `~/.nvm/versions/node/v20.19.5/lib/node_modules/npm/lib/cli.js`). Reinstall Node first
> (`nvm uninstall 20.19.5 && nvm install 22`) and check that file is under 1 KB.

```bash
npm install                          # installs THIS project's Prisma 6.19 – never let npx fetch "latest"
cp .env.example .env                 # fill in, including SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD
```

**Database – Neon (recommended)**: Neon dashboard → Connect → copy the **pooled** string into
`DATABASE_URL` and the same string **without `-pooler`** into `DIRECT_URL`. Then:

```bash
npx prisma validate
npx prisma migrate dev --name init                        # creates every table on Neon
npx prisma migrate dev --create-only --name constraints   # an empty migration for the raw SQL:
cat prisma/sql/01_constraints.sql prisma/sql/02_views.sql prisma/sql/03_indexes.sql \
  >> prisma/migrations/*_constraints/migration.sql
npx prisma migrate dev                                    # applies it
npm run start:dev                    # first start creates the company, roles and the Superadmin
```

Tips for Neon:
- `migrate dev` makes a temporary "shadow" database; the default `neondb_owner` role may do that.
  For production, use a separate Neon **branch** and run only `npx prisma migrate deploy` there.
- The server adds `pgbouncer=true`, `connect_timeout=15` and the pool size to `DATABASE_URL` itself
  (`src/infra/prisma/pool-url.ts`) – keep the strings exactly as Neon gives them.
- A sleeping Neon database wakes up on the first request (a few seconds); `/api/health/ready` shows it.

**Database – local instead**: `docker compose --profile local-db up -d db`, and set both URLs to
`postgresql://exin:exin@localhost:5432/exin?schema=public`.

Then **remove `SUPERADMIN_PASSWORD` from `.env`** and change the password after the first sign-in.

Tests: `npm test` (unit) · `npm run test:e2e` · `npm run typecheck` · `npm run lint`.

## Docker

```bash
npm install                          # once, so package-lock.json matches package.json (npm ci needs it)
npx prisma migrate dev ...           # once, to create prisma/migrations (see Setup) – the image applies them
docker compose up -d --build         # API on :3000 + PostgreSQL; migrations run when the API starts
docker compose logs -f api
docker compose run --rm api node dist/scripts/setup.js --reset-password
```

- The image runs as the `node` user; its code is read-only, only `logs/` and `storage/` are writable.
- Compose adds: no extra Linux capabilities, `no-new-privileges`, read-only root filesystem,
  1 GB memory limit, 20 s to finish requests on shutdown, Postgres reachable only from this machine.
- `tini` is PID 1, so `docker stop` triggers the graceful shutdown.
- Inside Docker the port is fixed (`PORT_SCAN_RANGE=0`); change the published port with `API_PORT`.

## Email

Emails go out for account events – nobody's password is ever in an email:

| When | Email |
|---|---|
| an account is created (by an admin or the Superadmin) | welcome, with the sign-in email/phone and role |
| an admin sets a new password | "your password was changed – ask your admin for the new one" |
| someone changes their own password | security notice |
| an account is put on hold / released | notice, with the reason |
| too many wrong passwords lock an account | warning to the account's owner |

**How it works** (`src/modules/email`): the change writes an `EmailMessage` row in the *same*
transaction (a rolled-back change sends nothing). A background sender in each server process claims
due rows with `FOR UPDATE SKIP LOCKED` (never twice), sends them, and retries failures after
1 min, 5 min, 30 min, 2 h, 6 h – then marks them failed for an admin to retry. Sent emails are
deleted after `EMAIL_KEEP_DAYS`. Phone-only accounts get no email.

**Set up** (`.env`): `MAIL_DRIVER=log` in development writes emails to the log. For real email:

```bash
MAIL_DRIVER=smtp
MAIL_FROM=Star Bangla Trading <you@gmail.com>
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=<Gmail App Password – Google Account → Security → App passwords>
APP_URL=https://your-app-address
```

or `MAIL_DRIVER=resend` with `RESEND_API_KEY`. Then sign in as an admin and call
`POST /api/emails/test` – it sends right away and answers with the result or the provider's error.

**New email**: add a template to `domain/email-templates.ts` (and its sample to the spec), then
`await this.emails.queue({ to, toName, template, data }, tx)` from any service.

## Database performance

- **Every foreign key has an index** (Postgres does not add them by itself): deletes, "is this
  product used?" checks and loading a bill's lines stay fast as tables grow.
- **Expression indexes** for barcode scanning, **GIN** indexes for "is this receipt attached?",
  **partial** indexes for open bills, pending purchases and low stock, **trigram** indexes for search.
- **Pool per worker**: `DB_POOL_SIZE` (default 10). Total connections = `CLUSTER_WORKERS × DB_POOL_SIZE`;
  keep it under Postgres `max_connections`.
- **Slow queries** over `DB_SLOW_QUERY_MS` (500 ms) are logged with their SQL, never their values.
  In Postgres: `SELECT calls, round(mean_exec_time) ms, query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20;`
- On a database that already has data, create new indexes with `CREATE INDEX CONCURRENTLY`.

## Status

| Area | State |
|---|---|
| Server: cluster, port fallback, security headers, logs, health | done, tested (headers tested end to end) |
| Email: outbox, retries, templates, admin log/test/retry | done; needs `npm install` + one migration |
| Docker image + compose | written; `docker compose config` valid, image not built here (no Docker access) |
| Indexes: all 57 foreign keys, scan/receipt/partial/search indexes, pool, slow-query log | done |
| Schema (80 tables) + constraints | written; run `npx prisma validate` after install |
| Neon: pooled + direct URLs, pgbouncer mode, wake-up timeout | done |
| Sign-in, Superadmin, admins, users, roles, holds, lockout | done; rules unit-tested |
| Files on Cloudinary + receipts on payments (point 8) | done |
| Products, stock adjustments, stock ledger | done |
| Barcode scanning at every desk + labels (point 7) | done |
| Expenses: one-time, regular accounts, due/advance, one-click (point 9) | done |
| Buying: suppliers, bills, payments, receiving, warehouses, stock per site, transfers | done, end-to-end tested |
| Selling: dealers and dues, estimates, bills (taxes, credit limit), collections, delivery, close rest, returns | done, end-to-end tested |
| Factory: estimates, orders, lots, freight in cost, bills, payments, materials; workshop production | done, end-to-end tested |
| Trade: imports, exports, steps in order, costs, customs duty by country, deposits, tracking, proceeds | done, end-to-end tested |
| Transport, courier parcels, message log | done (records); live courier booking and SMS/WhatsApp sending need provider keys |
| People: employees, history, advances, payroll, workplaces, transfers, attendance + check-in, leave, reports, my-work | done, end-to-end tested |
| Money: cashbook (one SQL view), accounts, transfers, tax/VAT, notes, fixed assets, investors; P&L, sales, payables, dashboard | done, end-to-end tested |
| Idempotency-Key on every change | done |
| Redis rate limits, job queues | not yet (docs 06) – in-memory per worker today |
