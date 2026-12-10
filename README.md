# exin-be — Star Bangla Trading API

NestJS 12 · PostgreSQL 16 · Prisma 6 · Cloudinary. **One company, many roles.**
Business rules follow the app repo's `docs/backend/01–12`; this README is how the code is laid out.
The backend developers' guide is [docs/backend-development.md](docs/backend-development.md): which backend code serves each
screen, the building blocks, the books checklist and the working routine. The app developers' guide is
[docs/frontend-integration.md](docs/frontend-integration.md).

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
  shared/                GENERATED copy of exin-app/shared (domain rules + calc, courier, messaging,
                         assistant tools) – `npm run sync:shared`; never edit here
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
  settings/   controllers/settings · services/settings · dto/settings            (custom fields, account heads, courier/messaging settings)
  books/      books.service (tables → the app's Db, cached) · books-sql · books-projection · books-mask · present (+spec)
  home/       controllers/home · services/home                                    (the whole home screen in one call)
  insights/   controllers/insights · services/insights · dto/insights            (Business insights: 5 tabs + forecast)
  notifications/ controllers/notifications · services/notifications · dto       (the bell, read state per person)
  views/      controllers/views · services/views · dto/views                     (read-only screens: warehouse, products, transport, trade, reports, people)
  samples/    controllers/samples · services/samples                             (sample delivery and courier data)
  integrations/ controllers/integrations · services/integration-keys, courier, messaging · dto   (Steadfast/Pathao/RedX, WhatsApp/SMS, encrypted keys)
  assistant/  controllers/assistant · services/assistant · dto/assistant          ("Ask": Claude or the built-in answerer)
```

Where to make a change:

| I want to… | Edit |
|---|---|
| add or change a route | `controllers/` |
| change what a request may contain | `dto/` |
| change a business rule or a database query | `services/` |
| change a calculation or a permission rule | `domain/` (and its `.spec.ts`) |
| add a new area | copy the folder shape of `expenses/`, then add its module to `app.module.ts` |

### Two kinds of code: writes and read-outs

- **Writes** (every change) live in the area's `services/`: one `prisma.tx()` per change, rows locked
  in id order, `DomainError` for refusals, `bumpBooksVersion(tx)` and an audit entry at the end.
- **Read-outs that the app works out from its books** (dashboard, insights, notifications, warehouse
  log, chart of accounts, forecast…) do **not** re-implement the maths. `BooksService.get()` builds
  the app's own `Db` from the tables in one SQL round trip (cached until the books change) and the
  service calls the app's function from `src/shared/domain/calc`. The numbers therefore always match
  the app. `present(result, who)` removes cost/profit figures the role may not see.
- `GET /books` gives the app the same books, masked per role (`books/books-mask.ts`).

### Adding a feature – the recipe

1. **A new figure or screen read-out**: if the app has (or gets) a calc function for it, add a method to
   `modules/views/services/views.service.ts` (`requireLevel` → `books.get()` → calc → `present`) and a
   route in `views.controller.ts`. Nothing else.
2. **A new change people can make**: add a zod schema in the area's `dto/`, a method in its service
   (transaction, rules, `moveStock`/`moveStockMany` for stock, `bumpBooksVersion`, audit), and a
   route in its controller with `@Access(page, 'edit')` or a `requireLevel` call.
3. **A new table or column**: edit `prisma/schema.prisma`, `npx prisma migrate dev --create-only`, read
   the SQL, then `npx prisma migrate deploy`. If the app's books have it, map it in
   `books/books-sql.ts` (table list) and `books/books-projection.ts`.
4. **A rule that also lives in the app**: change it in exin-app's `shared/`, run `npm run sync:shared`.
5. Tests: pure rules get a `*.spec.ts` next to them; `npm test`, `npm run typecheck`, `npm run lint`.

### Rules every module follows

1. **Controllers hold no logic.** Validate with `@Body({ schema })`, call the service, return.
2. **Every route is closed by default.** Open it with a decorator from `modules/auth/decorators.ts`:
   `@Public()`, `@SuperadminOnly()`, `@AdminOnly()`, `@Access('expenses', 'edit')`.
3. **Every change runs in `this.prisma.tx(async (tx) => …)`** – all or nothing – and writes an audit row.
4. **Refuse with `throw new DomainError(400, 'Message for people')`.** The error filter maps
   everything else; never return error objects.
5. **Money is `Decimal`.** Use `d()`, `round2()`, `sumD()` from `common/money.ts`. Never `Float`.
6. **Changing stock = lock rows (`lockProducts`), write a `StockMove`, update `Product.stock`,
   bump the books version, write the audit row – in one transaction.** Inside `prisma.tx()` the
   version bump and the audit rows are held and sent as one statement just before COMMIT
   (`infra/prisma/tx-finish.ts`): one round trip instead of two.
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
| Signed in | `GET me` · `POST logout` · `POST logout-others` · `POST me/password` · `GET company` · `GET me/sessions` · `DELETE me/sessions/:id` (sign out one other device) |
| Superadmin | `GET/POST admins` · `PUT admins/:id/grants` (`records.edit` / `records.delete` for an admin) · `PATCH me` (own name, email, phone) |
| Superadmin, or an admin with the grant | correct saved records (`modules/corrections`, reason required, audited): `PATCH`/`DELETE` `collections` · `supplier-payments` · `factory-payments` · `factory-bills` · `expenses` · `advances` · `payroll/runs` `/:id`; `PATCH tax/payments/:id` · `PATCH account-transfers/:id`; `DELETE returns/:id` · `stock/adjustments/:id` · `productions/:id` (stock put back); `DELETE invoices/:id` on a final bill with nothing on it |
| Email (admins) | `GET emails` (log) · `POST emails/test` · `POST emails/:id/retry` |
| Admin | `POST invoices/:id/approve` · `POST invoices/:id/decline` (bills sent for approval; only admins make a bill final – docs 11) · `users` (list, create, edit, `/:id/password`, `/:id/hold`, `/:id/release`, `/:id/unlock`, delete) · `roles` (+ `roles/pages`) · `PATCH company` · `GET audit` (+ `audit/actions`) · `GET jobs` · `POST jobs/:name/run` (background jobs: courier poll, stock check, clean-up, reminders; on with `JOBS_ENABLED`) · `POST/DELETE company/logo` (PNG/JPEG/WebP ≤ 512 KB; served public at `GET company/logo/:id`, cached) |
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
| Reports | `dashboard` · `reports/pnl` · `reports/pnl-months` · `reports/sales` · `reports/payables` (suppliers, factory orders, transporters) · `reports/chart-of-accounts` · `reports/sales-overview` · `reports/profit-months` |
| Books | `books?v=` (the app's books, masked per role) · `books/version` · `export/books` (admin backup) · `books/restore?dryRun=&confirm=replace` (Superadmin: a backup replaces every record in one transaction, checked figure by figure against the file; any difference rolls back; emptying or halving the books needs `confirm=replace`) · `books/restore/last` · `books/restore/undo` (the books as they were before the last restore) |
| Home | `home` (every tile and panel of the home screen) |
| Insights | `insights/overview` · `/decisions` · `/products` (+ `/:id/months`) · `/dealers` (+ `/:id/months`) · `/cash` · `/suppliers` · `/trade` · `/forecast` |
| Alerts | `notifications` (+ `/count`, `/read`, `/unread`, `/read-all`) |
| Screens | `warehouse/overview` · `/inbound` · `/expected` · `/sources` (+ `/:kind/:id/stock`) · `stock/overview` · `products/:id/details` · `transport/overview` · `/transporters` · `/fleet` · `trade/overview` · `employees/:id/profile` · `workplaces/overview` · `staff` · `people/overview` · `leave/overview` · `attendance/month` · `deliveries/overview?days=` · `courier/overview` · `parcels/:id` · `cashbook/dues` · `raw-materials/overview` · `fixed-assets/overview` (+ `/:id/schedule`) · `capital/overview` · `capital/split` · `investors/:id/statement` · `customs/overview` |
| Samples | `samples` · `samples/deliveries` (POST load, DELETE remove) · `samples/parcels` |
| Courier, SMS | `courier/keys` (admin) · `courier/book` · `/status` · `/track` · `/areas` · `/balance` · `/test` · `parcels/:id/refresh` · `messages/keys` (admin) · `messages/send` |
| Assistant | `assistant` · `assistant/chat` |

Every change accepts an `Idempotency-Key` header: a retried request gets the first answer back instead of running twice (24 hours, per signed-in person).

Errors are always `{ "error": "Message for people", "code": "DUPLICATE", "requestId": "…", "retryable": false }`.
`code` is stable (see `src/common/errors/error-codes.ts` and the integration guide §6); `retryable: true`
means the same request with the same `Idempotency-Key` may be sent again safely.

## Performance rules

Every database round trip costs ~0.25 s while the database is in us-east-2, so the code counts
round trips, not milliseconds:

- **No `pgbouncer=true`.** Neon's pooler keeps prepared statements; pgbouncer mode wrapped every query
  in BEGIN/DEALLOCATE/COMMIT (~5 round trips). `DB_PGBOUNCER_MODE=1` only for an old PgBouncer.
- **`relationJoins` is on.** `include` loads all relations in one query.
- **Sign-ins are cached** for `AUTH_CACHE_TTL_MS` (15 s). Any user, role or session change clears the cache.
- **Independent reads go in one `Promise.all`.** Never `await` inside a loop over rows; load what every
  row needs once (see `TradeService.list`, `DealersService.ledgers`).
- **Many-line stock changes use `moveStockMany`** (2 queries for any number of lines). Many-row
  upserts use one `INSERT … ON CONFLICT` (see `upsertDays`).
- **Month-by-month work uses `mapLimit(items, 3, fn)`**, so one request cannot take the whole pool.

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
`postgresql://exin:exin@localhost:5432/exin?schema=public` when running the API on the host.

Then **remove `SUPERADMIN_PASSWORD` from `.env`** and change the password after the first sign-in.

Tests: `npm test` (unit) · `npm run test:e2e` · `npm run typecheck` · `npm run lint`.

## Docker

Copy `.env.example` to `.env` for a fresh setup. On a server, set `NODE_ENV=production` and configure
the production CORS origins, authentication and encryption keys, Cloudinary, and SMTP. Set an
explicit `CLUSTER_WORKERS` count for the container's 1 GB memory limit. Start with two workers
and size `DB_POOL_SIZE` for the total across workers.

**Neon or another external PostgreSQL instance.** Set `DATABASE_URL` and `DIRECT_URL` in `.env`.
For Neon, use the pooled URL for `DATABASE_URL` and the direct URL for `DIRECT_URL`.

```bash
docker compose up --build --wait --wait-timeout 180
```

**Local PostgreSQL 16.** Set `DOCKER_DATABASE_URL=postgresql://exin:exin@db:5432/exin?schema=public`
in `.env`. Match the `POSTGRES_*` settings and URL-encode special characters in the credentials.
Compose uses this URL for both application queries and migrations.

```bash
docker compose --profile local-db up --build --wait --wait-timeout 180
docker compose --profile local-db down
```

**Deploy and operate.** Re-run the appropriate `up` command to deploy new code or apply changes
to `.env`. The API applies committed Prisma migrations before it starts. To run migrations as
a separate deployment step, set `RUN_MIGRATIONS=false` in `.env`, then run
`docker compose build api` and `docker compose run --rm api npm run db:deploy` before `up`.
Include `--profile local-db` for commands that use the local database.

```bash
docker compose ps
docker compose logs --tail=100 -f api
docker compose run --rm api node dist/scripts/setup.js --reset-password
```

- `--wait` waits for the API's `/api/v1/health/live` probe. Check `/api/v1/health/ready` after a
  deployment to verify the database and storage. Both routes follow `API_PREFIX`.
- The API listens on container port 3000. Set `API_PORT` to change the host port or
  `API_BIND_ADDRESS=127.0.0.1` to publish only to a reverse proxy on the host. PostgreSQL is
  published on host loopback at port 5432.
- The API runs as a non-root user with a read-only root filesystem. Compose mounts persistent
  volumes at `/app/logs` and `/app/storage`. Development file mail goes to `/app/logs/mail`.
  Docker rotates the JSON console logs. `docker compose down` preserves the named volumes.
- `tini` forwards the stop signal. Compose gives the API 45 seconds to exit by default.
  Keep `API_STOP_GRACE_PERIOD` longer than the application's `SHUTDOWN_TIMEOUT_MS`.
- Start the disposable test database with
  `docker compose --profile test up --wait db-test`. It listens on host loopback at port 5433.
- To use a separate environment file, pass it to both Compose and the API service, for example
  `API_ENV_FILE=.env.server docker compose --env-file .env.server up --build --wait`.

### Production with `docker run`

Build the image with `docker build --pull -t exin-be:production .`. On the deployment host, supply
a `.env.production` file with plain `KEY=value` entries. Set the production frontend origin in
`CORS_ORIGINS`, use an external PostgreSQL address reachable from the container, and provide the
Cloudinary, SMTP, and application secrets. Use unquoted `DATABASE_URL` and `DIRECT_URL` values
because `docker run --env-file` preserves quote characters.

```bash
docker run -d --name exin-api \
  --env-file .env.production \
  -e NODE_ENV=production -e HOST=0.0.0.0 -e PORT=3000 -e PORT_SCAN_RANGE=0 \
  -e CLUSTER_WORKERS=2 -e LOG_PRETTY=false -e LOG_DIR=/app/logs \
  --publish 8000:3000 --restart unless-stopped --stop-timeout 45 \
  --read-only --tmpfs /tmp:size=64m --cap-drop ALL --security-opt no-new-privileges \
  --log-driver local --mount type=volume,src=exin-api-logs,dst=/app/logs \
  exin-be:production
```

Use `--publish 127.0.0.1:8000:3000` when a reverse proxy on the same host handles public traffic.
The API applies migrations on startup. Check `docker logs --tail 100 exin-api` and
`curl -fsS http://localhost:8000/api/v1/health/ready` after startup.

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
| Docker image + Compose | supports Neon, local PostgreSQL 16, and a disposable test database |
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
