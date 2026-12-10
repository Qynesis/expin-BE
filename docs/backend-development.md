# Backend development guide

For developers working on exin-be. The [README](../README.md) covers the folder layout, the
rules every module follows and the recipe for adding a feature. This guide adds four things:

1. which backend code serves each screen of the app;
2. the shared building blocks, and when to use each;
3. the checklist for a new field or table;
4. the working routine: migrations, tests and the test server.

The business rules come from the app repo (`exin-app/docs/backend/01–12` and
`shared/domain`). When this guide and the code disagree, the code wins; then fix this guide.

---

## 1. Every screen and its backend

Every screen reads the role-masked books (`GET /books`, checked every 15 s with `?v=`). The
"Read-outs" column lists the routes that work a screen's figures out on the server, using the same
calculations as the app (`modules/views`, `home`, `insights`, `notifications`). The "Writes" column
names the module whose routes save that screen's changes. All 137 actions in the app's
`shared/domain/actions.ts` reach a route; `exin-app/docs/backend/10-feature-functions.md`
(generated) lists them one by one.

| Screen (`PageId`) | Read-outs | Writes (module) |
|---|---|---|
| Dashboard (`dashboard`) | `GET /home`, `GET /dashboard`, `GET /notifications` | – |
| Products (`products`) | `GET /stock/overview?kind&days`, `GET /products/:id/details`, `GET /stock/check` | `products` (products, categories, stock adjust, productions, cost change) |
| **Raw materials** (`raw-materials`) | `GET /raw-materials/overview?kind&source&categoryId&q` (the whole screen), `GET /stock/overview?kind=materials` | `products`, plus the forms it borrows: `purchasing` (buy), `factory` (order), `trade` (import) |
| Warehouse (`warehouse`) | `GET /warehouse/overview`, `/warehouse/inbound`, `/warehouse/expected`, `/warehouse/sources[/:kind/:id/stock]`, `/warehouse/stock`, `/warehouse/to-receive` | `purchasing` (sites, transfers, receive) |
| Suppliers (`suppliers`) | `GET /suppliers?withDue`, `/suppliers/:id`, `/suppliers/:id/items`, `/reports/payables` | `purchasing` |
| Factory orders (`factory-orders`) | `GET /factories?withTotals`, `/factory-orders/:idOrNo`, `/products/:id/at-factory` | `factory` (incl. DELETE `/factory-orders/:id`) |
| Imports, trade (`imports`, `trade`) | `GET /trade/overview`, `/shipments/:idOrNo`, `/shipments/alerts` | `trade` |
| **Customs** (`customs`) | `GET /customs/overview?show&q` (stage, valuation, duty by regime, demurrage) | `trade` (customs, stages, docs, duties) |
| Sell (`sell`) | `GET /invoices?status&mine`, `/invoices/:idOrNo`, `/reports/sales-overview` | `sales` (bills with approval, estimates) |
| Dealers (`dealers`) | `GET /dealers?withDue`, `/dealers/:id`, `/receivables` | `sales` |
| Delivery (`deliveries`) | `GET /deliveries/overview`, `/deliveries/pending`, `/deliveries/loading-list` | `sales` (deliveries, returns, close the rest) |
| Courier, messages | `GET /courier/overview`, `/parcels/:id`, `GET /messages` | `logistics`, `integrations` |
| Transport (`transport`) | `GET /transport/overview`, `/transport/fleet`, `/transport/transporters`, `/transport/alerts` | `logistics` |
| Cashbook (`cashbook`) | `GET /cashbook`, `/cashbook/accounts`, `/cashbook/entries`, `/cashbook/dues` | `finance`, `expenses`, `people` (advances) |
| Expenses (`expenses`) | `GET /expenses/overview`, `/expenses/heads[/:head]`, `/expense-accounts[/:id]` | `expenses` |
| Accounts, tax (`accounts`) | `GET /tax`, `/tax/vat-report`, `/reports/chart-of-accounts` | `finance` |
| **Fixed assets** (`fixed-assets`) | `GET /fixed-assets/overview?month` (book values, depreciation due), `/fixed-assets/:id/schedule` | `finance` |
| **Investors** (`investors`) | `GET /capital/overview`, `/capital/split?amount` (distribution preview), `/investors/:id/statement` | `finance` |
| Reports (`reports`) | `GET /reports/pnl[-months]`, `/reports/profit-months`, `/reports/sales[-overview]` | – |
| Insights (`insights`) | `GET /insights/*` | – |
| Employees, attendance, reports | `GET /people/overview`, `/leave/overview`, `/attendance/month`, `/staff`, `/workplaces/overview`, `/employees/:id/profile` | `people` |
| My work (anyone linked to an employee; the Superadmin links their own login with PATCH `/me { employeeId }`) | `GET /my-work`; `GET /books` cut to the person's own pay, sales, attendance, leave and reports (`books-mask.ts`) | `people` (POST `attendance/check`, POST/DELETE `leave`, `work-reports` submit/edit/withdraw/reply) |
| Correct records | the lists above | `corrections` (Superadmin, or admins with a grant) |
| Company, users, roles | `GET /company`, `/users`, `/admins`, `/roles`, `/audit`, `/jobs`, `/emails` | `company`, `users`, `roles`, `settings`, `jobs` |

Names that would clash with a `/:id` route use another path: `people/overview` (not
`employees/overview`) and `capital/overview` (not `investors/overview`). Two-segment paths such as
`investors/:id/statement` are fine.

---

## 2. Building blocks

| Need | Use | Where |
|---|---|---|
| A change saved all or nothing | `this.prisma.tx(async (tx) => …)`. Inside it, `bumpBooksVersion(tx)` and `audit.inTx(...)` are held and sent as **one** statement just before COMMIT, and no isolation statement is sent (Postgres default is READ COMMITTED). Saves 2 round trips per change | `infra/prisma/prisma.service.ts`, `tx-finish.ts` |
| Business numbers | `nextNo(tx, 'inv')` inside the same transaction (a rollback gives the number back) | `infra/prisma/counters.ts` |
| Change stock | `lockProducts(tx, ids)` first, then `moveStock` / `moveStockMany` (one StockMove per change; SUM(StockMove) = Product.stock) | `infra/prisma/stock.ts` |
| Undo something that moved stock | put back the record's **own** moves with the opposite sign, same item, kind, warehouse and date; refuse when stock would go below zero | `corrections.service.ts` `reverseMoves`, `factory.service.ts` `removeOrder`, `delivery.service.ts` `undo` |
| Who may do it | `requireLevel(who, pages, 'view' \| 'edit')`; admins: `isAdminUser`; saved-record corrections: `requireCorrection(who, 'records.edit' \| 'records.delete')` (Superadmin always, admins only with a grant in `User.grants`) | `common/access.ts` |
| Refuse | `throw DomainError.badRequest / conflict / forbidden / notFound(...)` with a message written for people; it is shown as it is | `common/errors` |
| Safe retries | automatic for every POST/PUT/PATCH/DELETE with an `Idempotency-Key` (answers remembered 24 h per user) | `core/interceptors/idempotency.interceptor.ts` |
| A screen's figures | a views method: `this.db(who, pages)` → `calc.*` from `shared/domain` → `present(result, who)` (drops cost/profit for roles that may not see them) | `modules/views` |
| Alerts | the app's `notifications(db)`; server-only alerts (bill approval) are added in `NotificationsService.mine` | `modules/notifications` |
| A bill becoming final | `InvoicesService.finalizeInTx` – free stock, number, frozen lines, office costs → expenses, estimate billed, credit-limit warning, deliverNow. Used by an admin's `final: true` and by approve | `modules/sales` |
| Something on a schedule | add a job to `JobsService` (runs once per slot across servers, claimed in `IdempotencyKey`); off unless `JOBS_ENABLED` | `modules/jobs` |
| An action by the system | `SYSTEM_ACTOR`; audited as `actorType: 'system'` | `modules/jobs`, `infra/audit` |

Not on the server on purpose: courier auto-booking and the automatic invoice/payment/delivery/
estimate messages run in the app right after the change. A server copy would do them twice.

---

## 3. A new field or table that the books carry

A field the app's `Db` has must go through **all** of these, or it disappears on the next poll or on a
restore:

1. `prisma/schema.prisma` + migration (section 4).
2. The service that writes it (DTO in `dto/`, the write in `services/`).
3. `books/books-sql.ts` – add a new **table** to `BOOK_TABLES` (columns of an existing table come
   with `'*'`).
4. `books/books-projection.ts` (`toDb`) – map the row to the app's shape (ids of numbered records
   through `id()` / `oid()`, business days with `day()`, moments with `tday()`).
5. `books/books-mask.ts` – hide it from roles that may not see it.
6. `books/books-import.ts` (`fromDb`) – the reverse mapping, so a backup restores it. The restore
   replaces every table in `BOOK_TABLES` (except Company, User, Role, Counter) and orders inserts by
   foreign keys by itself.
7. A unit test, and a restore dry run of the current books (`POST /books/restore?dryRun=true`),
   which must answer 200 with no differences.
8. `docs/frontend-integration.md` – the field, who sees it, and any new error message.

When the app changes `shared/`, run `npm run sync:shared` first; everything that counts money,
stock or tax must still count only what the app counts (e.g. bills: `final` only).

---

## 4. Working routine

**The development database is real data.** Never create, change or delete records on it to test,
unless the owner agrees for that test. Use a separate database for tests that save.

**Migrations**:

1. `npx prisma migrate dev --create-only --name <change>` and read the SQL. Add what Prisma cannot
   express, such as `CHECK` constraints and partial indexes.
2. Dry-run it in a transaction that is rolled back. Send the statements **one at a time**
   (`$executeRawUnsafe` takes one statement), and count the rows it touches.
3. `npx prisma migrate deploy`, then `npx prisma generate`.
4. Additive changes only (new nullable columns or defaults, new tables, new enum values), so the
   running server keeps working until it restarts.

**Tests**: `npm test` (Vitest), `npm run typecheck`, `npm run lint`. Pure rules and read-outs get a
`*.spec.ts`. Read-outs can be tested with a small `Db` from `completeDb()` and a stub
`BooksService` (see `views/screen-readouts.spec.ts`).

**Test server**: never stop or restart the server on :3000; it belongs to the person working on the
app. Build, then start a copy on another port so that node itself holds the port:

```bash
npm run build
(cd exin-be && PORT=3470 APP_PORT=3470 exec node dist/main.js > /tmp/test-server.log 2>&1) &
# … checks against http://localhost:3470/api/v1 …
kill $(ss -ltnp | grep ':3470' | grep -o 'pid=[0-9]*' | cut -d= -f2)
ss -ltnp | grep ':3470' || echo 'stopped'
```

Always check that the port is free afterwards. A test server left running keeps answering with an
old build, and checks pass for the wrong reason.

**After adding or changing routes**: in exin-app, `npm run gen:api` and `npm run gen:features`
regenerate `09-api-reference.md` and `10-feature-functions.md`. `10` fails when a screen does
something no route serves.

---

## 5. Checklist for a pull request

- [ ] The rule matches `shared/domain/actions.ts` (or the app spec), including its messages.
- [ ] One transaction; rows locked in id order; numbers from `nextNo`; stock through `moveStock*`.
- [ ] `bumpBooksVersion` and an audit entry with the record's main fields (and the reason for corrections).
- [ ] Access checked in the service (`requireLevel`, `isAdminUser`, `requireCorrection`).
- [ ] New fields carried through the books (section 3).
- [ ] Unit tests; typecheck and lint clean; read-only checks on a test server.
- [ ] `docs/frontend-integration.md` updated; the README route table updated.

---

## 6. Still open

- An isolated database for end-to-end tests that save (a Neon branch, or Docker). Until then, the
  flows that write (bill approval, corrections, deletes) are tested in units and through their
  refusals only.
- Redis for rate limits and caches shared between servers.
- Optionally `@nestjs/schedule` / `@nestjs/locks` instead of the in-house job timer (needs the owner's
  yes to install).
- Moving the database next to the server (same region) – the biggest single speed-up for saves.
