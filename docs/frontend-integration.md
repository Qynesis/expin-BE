# Frontend integration: the exin-be API

How the React app talks to the NestJS backend (`exin-be`): setup, sign-in, permissions, every
endpoint, errors, and the patterns to follow when you build a screen.

The integration code lives in **`src/core/backend/`** in the React app. Screens import everything
from `@/core/backend` and never call `fetch` themselves.

> The code is in the React app (`exin-app`) at `src/core/backend/`. This guide is the only
> frontend document; keep it next to the API so it changes together with the routes.

## Contents

1. [Setup](#1-setup)
2. [How it is built](#2-how-it-is-built)
3. [Sign-in and sessions](#3-sign-in-and-sessions)
4. [Roles and permissions](#4-roles-and-permissions)
5. [Data rules: dates, money, paging](#5-data-rules-dates-money-paging)
6. [Errors](#6-errors)
7. [Limits](#7-limits)
8. [Endpoint reference](#8-endpoint-reference)
9. [Patterns for screens](#9-patterns-for-screens)
10. [Adding an endpoint](#10-adding-an-endpoint)
11. [Rules and checklist](#11-rules-and-checklist)
12. [Troubleshooting](#12-troubleshooting)

---

## 1. Setup

**Run the backend** (in `exin-be/`):

```bash
npm install
npm run start:dev          # API on http://localhost:3000 (the next free port if 3000 is taken)
```

**Point the app at it** (in this repo):

```bash
npm install                # includes @reduxjs/toolkit and react-redux
# .env
VITE_API_URL=http://localhost:3000
npm run dev                # app on http://localhost:5173
```

The backend allows requests from `http://localhost:5173` in development (`CORS_ORIGINS` in its
`.env`). Add your production app address there before deploying.

If `VITE_API_URL` is not set, the app calls `/api/v1` on its own address. Use that only behind a
rewrite or proxy that forwards `/api` to the backend.

**Wrap the app once** in `src/main.tsx`:

```tsx
import { BackendProvider } from '@/core/backend'

createRoot(root).render(
  <StrictMode>
    <BackendProvider>
      <App />
    </BackendProvider>
  </StrictMode>,
)
```

`BackendProvider` provides the Redux store. It also confirms a remembered session with
`GET /api/me`, and signs this tab out when another tab signs out.

---

## 2. How it is built

**Redux Toolkit + RTK Query.** RTK Query is a data layer: you describe an endpoint once and it
generates a typed React hook, with caching, request de-duplication and automatic refreshing.

```
src/core/backend/
  config.ts             API address, timeout, cache time, upload limits
  types.ts              every request and response shape (mirrors the backend)
  errors.ts             ApiQueryError + errorMessage() / fieldErrors()
  baseQuery.ts          token header, 30 s timeout, 401 handling, safe retries
  api.ts                the RTK Query API + cache tag names
  endpoints/            one file per backend area – hooks are generated here
    auth.api.ts  users.api.ts  roles.api.ts  company.api.ts  files.api.ts
    products.api.ts  barcode.api.ts  expenses.api.ts  system.api.ts
  session/              authSlice (who is signed in) · tokenStorage (remember me)
  store.ts              the store + session side effects
  hooks/                useSession · useCan · useCanSee · useDebouncedValue · useScanDesk
  utils/files.ts        prepareUpload · downloadFile
  BackendProvider.tsx   wrap the app once
  index.ts              everything screens may import
```

### What you get for free

| Feature | What it means for you |
|---|---|
| **Caching** | Data is kept for 60 s after the last screen stops using it. Reopening a screen within 30 s of its last fetch shows it instantly. |
| **De-duplication** | Ten components calling `useGetRolesQuery()` make one request. |
| **Automatic refresh** | After a change, exactly the affected data reloads. Holding a user refreshes that user and the user lists, nothing else. You never call `refetch()` after a mutation. |
| **Retries** | Reads (GET) retry twice when offline, timed out, or the server is busy (429, 502–504). Writes are **never** retried, so nothing is saved twice. |
| **Reconnect** | When the network comes back, visible data refetches. |
| **Code splitting** | Each `endpoints/*.api.ts` injects itself; a screen only loads what it imports. |

### Hook names

For an endpoint named `getUsers`, RTK Query generates:

| Hook | Use |
|---|---|
| `useGetUsersQuery(args, options?)` | Load on render, cache, refresh |
| `useLazyGetUsersQuery()` | Load when you call the trigger (e.g. on a button) |
| `useCreateUserMutation()` | Returns `[trigger, state]` for changes |

`options` worth knowing: `skip: true` (don't load yet), `pollingInterval: 60_000`,
`refetchOnMountOrArgChange: true`, and `selectFromResult` (re-render only when a part changes).

---

## 3. Sign-in and sessions

People sign in with **email or phone** and the password an admin gave them. The phone can be
typed in any form: `01711-223344`, `+8801711223344` and `8801711223344` all work.

```tsx
const [login, { isLoading, error }] = useLoginMutation()
const { reason } = useSession()   // why the last session ended, e.g. account on hold

await login({ login: emailOrPhone, password, remember }).unwrap()
```

`remember: false` keeps the session only until the tab closes. Offer it as "Keep me signed in" and
default it to off on shared computers.

### Session states (`useSession().status`)

| Status | Meaning | Show |
|---|---|---|
| `anonymous` | No token | Sign-in screen |
| `checking` | A remembered token is being confirmed (`GET /me`) | A loading screen – do not flash the sign-in screen |
| `signedIn` | Confirmed; `user` holds the profile and access levels | The app |
| `expired` | The server refused the token | Sign-in screen with `reason` |

```tsx
function Root() {
  const { status, reason } = useSession()
  if (status === 'checking') return <Splash />
  if (status !== 'signedIn') return <SignIn notice={reason} />
  return <App />
}
```

### When a session ends by itself

The server ends sessions immediately when:
- an admin puts the account on hold;
- an admin sets a new password for it;
- the account is deleted;
- the person changes their own password (other devices only);
- the token passes 30 days without use.

The next request then gets **401**. The app signs out everywhere at once and **wipes all cached
data**. You don't handle this per screen.

Signing out:

```tsx
const [logout] = useLogoutMutation()
await logout()    // signs out locally even if the server can't be reached
```

### Wrong passwords

After **8** wrong passwords the account is locked for **10 minutes** (status 429, with a message
saying how long). The owner gets an email, and an admin can unlock it early. The sign-in route also
allows only **10 attempts per minute per IP**.

### Forgot password

Three public calls; build them as three small screens on the sign-in page.

```tsx
const [forgot] = useForgotPasswordMutation()
const [verify] = useVerifyResetCodeMutation()
const [reset] = useResetPasswordMutation()

// 1. "Email or phone" → always the same answer, so show `message` and go to the code screen
const { message, expiresInMinutes } = await forgot({ login }).unwrap()

// 2. "6-digit code" (optional step – lets you show the code screen's error before asking for a password)
await verify({ login, code }).unwrap()

// 3. "New password" → every session of the account ends; send them to sign in
const { message: done } = await reset({ login, code, password }).unwrap()
```

How it behaves:
- The code is emailed to the account's **email** (an account with only a phone number gets no
  email: they ask an admin).
- The answer to step 1 is identical whether the account exists or not. Never say "no such account".
- A code works for **10 minutes**, **once**, with **5 tries** (step 2 and 3 each count as a try).
  Wrong code → `"The code is wrong. N tries left."`; then `"Too many wrong codes. Ask for a new one."`.
- At most one code a minute and five an hour per account; a new code cancels the previous one.
  "Send again" can simply call step 1 again (after 60 s).
- Spaces and dashes in the code are ignored (`042 917` works). Use `inputMode="numeric"` and
  `autoComplete="one-time-code"` on the input.
- Accounts on hold cannot reset (`403`, "Your account is on hold").
- After the reset the person gets a "your password was changed" email.

---

## 4. Roles and permissions

| Role | How many | Can do |
|---|---|---|
| **Superadmin** | exactly one | Everything. The only one who creates, edits and deletes people and roles, and manages admins. |
| **Admin** | any | Every screen and company settings. Sees people and roles; sets passwords and holds, releases or unlocks staff accounts (not admins or the Superadmin). Cannot create, edit or delete people or roles. Corrects or removes **saved records** only when the Superadmin allows it (below). |
| **Accountant, Sales, Warehouse, Staff, custom** | any | The screens an admin gives the role: `none`, `view` or `edit` per screen. |

### Use the profile, not the role name

`GET /api/me` returns `access`: the level for **every** screen, computed by the server with the
same rules it enforces. Base menus and buttons on it:

```tsx
const canEdit = useCan('expenses', 'edit')     // false → hide "Add expense"
const canSee = useCan('reports')               // 'view' or better
const showCost = useCanSee('cost')             // buying prices
const { isAdmin, isSuperadmin } = useSession()
```

Never write `if (user.role.key === 'accountant')`. Admins can change what each role may do at any
time, and `access` already reflects that.

Hiding a button is only for the user's convenience. **The server checks every request again**, so
treat a 403 as normal: show the message.

### Correcting saved records (Superadmin, and admins the Superadmin allows)

Payments, expenses, returns and the like are kept as they were saved. Normal roles correct a
mistake with a new entry (a return, a closed remainder, a cost change). **Changing or removing
the saved record itself** is a separate right with two parts:

| Right | Lets you | Who has it |
|---|---|---|
| `records.edit` | edit a non-final invoice or its approved replacement list, change a saved payment, expense, advance, transfer, tax payment, factory bill or payroll run | the Superadmin always; an admin only when the Superadmin gave it |
| `records.delete` | remove those, plus dealer returns, stock adjustments, workshop runs and final bills | the Superadmin always; an admin only when the Superadmin gave it |

Nobody else can hold them, whatever their screens. The rights belong to the Admin role: when an
admin's role changes, the server drops them.

`GET /me` tells the app what this person may do:

```ts
me.records   // { edit: boolean, delete: boolean }  – show the "Edit" / "Remove" buttons on saved records
me.grants    // ['records.edit', 'records.delete'] for the Superadmin, the admin's own list, [] for everyone else
```

Base the buttons on `me.records`, never on the role name. A person without the right gets **403**
with a message such as "Only the Superadmin can change a saved record, unless they allow you to.
Ask the Superadmin."

The Superadmin sets the rights on **Admins**: PUT `/admins/:id/grants` with
`{ grants: ['records.edit', 'records.delete'] }`. The list replaces the old one, and `[]` takes
every right away. The change is live at once, and the admin's next `GET /me` shows it.

### Screen ids (`PageId`)

`dashboard`, `factory-orders`, `suppliers`, `imports`, `trade`, `customs`, `products`,
`raw-materials`, `warehouse`, `transport`, `courier`, `deliveries`, `messages`, `sell`, `dealers`,
`sales-analytics`, `insights`, `cashbook`, `employees`, `attendance`, `staff-reports`, `expenses`,
`accounts`, `fixed-assets`, `investors`, `reports`, `settings` (admins only), `my-work` (anyone
linked to an employee).

Some screens **inherit** from others until an admin sets them. For example, `deliveries` follows
`sell`, `products` and `transport`, and `expenses` follows `cashbook`. `access` already includes
this.

### My work (everyone linked to an employee)

My work is the screen for everyone whose login is linked to an employee: managers, sales officers,
warehouse staff, workers, admins, and the Superadmin too when they are on the staff list. A login
with no employee sees "Your login is not linked to an employee". Access is automatic
(`my-work: view`); roles never set it.

Linking: the Superadmin links a staff login with POST `/users` / PATCH `/users/:id`
`{ employeeId }` (only the Superadmin for admins' logins); the Superadmin links **their own** login
with PATCH `/me { employeeId }`. Superadmins and admins see the full books anyway; My work only adds
their own page.

What `GET /books` carries for a role whose only people/sales screen is My work:

| Collection | What the person gets |
|---|---|
| `employees` | their own record in full (pay, NID, address, history); others: name, job, workplace only, pay 0 |
| `attendance`, `leaveRequests` | their own |
| `workReports` | their own and their direct reports' |
| `payroll` | runs that paid them, with **only their own lines**; `advances`: their own |
| `invoices`, `collections` | bills they sold (`soldBy`) or for dealers they handle (`Dealer.salesId`), and those dealers' collections, plus collections they took |
| `returns`, `deliveries` | for those dealers and bills (so "Dealers you handle" shows the right due) |
| `workplaces`, `staffTransfers` | all (the Workplace tab) |

Roles that also open Employees / Cashbook / Reports / Accounts (pay) or Sell / Dealers / Cashbook…
(sales) get those collections in full, as before.

The changes it makes, all for the person's own records only:

| Action on screen | Route | Notes |
|---|---|---|
| Check in / Check out | POST `attendance/check` `{ op: 'in', lat?, lng?, tz }` / `{ op: 'out', work?, output?, tz }` | 403 when the login has no employee or the person has left |
| Apply for leave | POST `leave` `{ kind, from, to, half, reason }` (no `employeeId` = myself) | |
| Withdraw leave | DELETE `leave/:id` | only their own request; an approved one comes off the register |
| Write / edit a report | POST `work-reports`, PUT `work-reports/:id` | edit while `submitted` or `changes` |
| Withdraw a report, reply | POST `work-reports/:id/withdraw`, POST `work-reports/:id/reply` | |
| (read-out) | GET `my-work` | today, this month, leave balance, recent pay and reports, worked out on the server |

### Costs and profit

Roles without "see costs" **do not receive** cost fields at all: `Product.cost` is missing from the
response, and so is `StockMove.unitCost`. Always treat them as optional:

```tsx
{product.cost !== undefined && <Money value={product.cost} />}
```

---

## 5. Data rules: dates, money, paging

| Kind | In JSON | Example |
|---|---|---|
| Business day | `'YYYY-MM-DD'` string | `"2026-11-25"` – send and display as is; **never** `new Date()` it (time zones shift the day) |
| Moment | ISO timestamp | `"2026-11-25T08:15:02.123Z"` – show in local time |
| Money | number, at most 2 decimals | `1500.5` |
| Quantity | number, at most 3 decimals | `12.125` |
| Ids | UUID strings; file ids are short strings | |
| "Today" | the business day in **Asia/Dhaka** | Future dates are refused for expenses and stock adjustments |

Today's business day for a date input:

```ts
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date()) // '2026-11-25'
```

### Paging

Every list takes `?page=1&size=25` (`size` is at most 200) and returns:

```json
{ "items": [ ... ], "page": 1, "size": 25, "total": 134, "pages": 6 }
```

While the next page loads, the hook's `data` keeps the previous page. Use `isFetching` for a small
spinner, not a full loading state.

### Empty values

In edit forms, send `""` or `null` to **clear** an optional field (`email`, `phone`, `employeeId`,
`barcode` …). Leave the key out to **keep** the current value.

---

## 6. Errors

Every error from the server has the same body:

```json
{ "error": "Only 30 pcs of Soap is left on SB-1042", "code": "BAD_REQUEST", "requestId": "3f1c…", "retryable": false }
```

- `error` is written for people. **Show it as it is.**
- `code` is the stable reason for code to check (`isCode(err, 'DUPLICATE')`). Never match on the message text.
- `requestId` finds the exact line in the server logs; show it in a "details" area for support.
  Every answer carries it, even "not valid JSON".
- `retryable: true` means sending the **same** request again (same `Idempotency-Key`) is safe and may
  work. The app does this by itself (below).
- Validation errors add `field` and `issues`:
  `{ "error": "email: Enter a valid email", "code": "VALIDATION_FAILED", "field": "email", "issues": [{ "path": "email", "message": "Enter a valid email" }] }`
- Duplicates add `fields` (`["email"]`); a broken database rule adds `constraint`.

| `code` | Status | Meaning | Retryable |
|---|---|---|---|
| `VALIDATION_FAILED` | 400 | A field is missing or wrong (`issues`) | no |
| `INVALID_JSON` | 400 | The body is not JSON | no |
| `BAD_REQUEST` | 400 | A business rule refused it | no |
| `UNAUTHENTICATED` | 401 | Signed out | no |
| `FORBIDDEN` | 403 | The role may not do this | no |
| `NOT_FOUND` | 404 | No such record | no |
| `ROUTE_NOT_FOUND` | 404 | No such API route: the app and server versions differ | no |
| `CONFLICT` | 409 | Clashes with the current data | no |
| `CONFIRM_REQUIRED` | 409 | A big destructive change (a restore that empties the books): ask, then repeat with `confirmWith` | no |
| `DUPLICATE` | 409 | A unique value is taken (`fields`) | no |
| `CONCURRENT_UPDATE` | 409 | Saved by someone else at the same moment | **yes** |
| `IN_PROGRESS` | 409 | The same change is still being saved | **yes** |
| `IDEMPOTENCY_MISMATCH` | 422 | The key was used for a different body | no |
| `PAYLOAD_TOO_LARGE` / `UNSUPPORTED_MEDIA_TYPE` | 413 / 415 | Too big / wrong type | no |
| `RATE_LIMITED` | 429 | Too many requests; wait `Retry-After` | **yes** |
| `INTERNAL` | 500 | Server bug; quote `requestId` | no |
| `PROVIDER_FAILED` | 502 | File store, mail, courier or SMS provider failed | no |
| `DB_UNAVAILABLE` / `UNAVAILABLE` | 503 | Database down or busy; `Retry-After` given | **yes** |
| `TX_TIMEOUT` | 503 | Saving took too long and was rolled back. Nothing was saved | **yes** |
| `TIMEOUT` | 504 | Still running; it may finish. Retry with the same key to get the result | **yes** |

**Retries in the app** (`baseQuery.ts`): reads are retried on transient failures. A write is sent
again (at most twice, with backoff) only when signed in, and only when its outcome is unknown
(timeout, connection lost) or the answer says `retryable`. It always reuses the same
`Idempotency-Key`, so the server returns the first answer and nothing is saved twice. Sign-in and
password-code routes are never repeated.

In the app every hook error is an `ApiQueryError`:

```ts
interface ApiQueryError {
  status: number          // HTTP status; 0 = no connection or timeout
  message: string         // show this
  requestId?: string
  code?: string           // the server's stable reason, e.g. 'DUPLICATE'
  retryable?: boolean
  issues?: { path: string; message: string }[]
  kind: 'http' | 'network' | 'timeout' | 'parse'
}
```

```tsx
const [createUser, { error }] = useCreateUserMutation()
const errors = fieldErrors(error)                 // { email: 'Enter a valid email' }
<Input name="email" error={errors.email} />
{error && !errors.email && <Alert>{errorMessage(error)}</Alert>}
```

| Status | Meaning | Do |
|---|---|---|
| 0 | Offline or timed out | "Check your connection" + retry button (already retried where safe) |
| 400 | Refused by a rule or bad input | Show `message`; put `issues` next to fields |
| 401 | Session ended | Nothing – the app signs out by itself |
| 403 | Not allowed | Show `message` ("Your role is view-only here.") |
| 404 | Not found (or not yours) | Show `message`, go back to the list |
| 409 | Duplicate or conflict ("That email is already used.") | Show `message`; usually next to the field |
| 413 / 415 | File too big / wrong type | Show `message` |
| 429 | Too many requests or too many wrong passwords | Show `message`; wait |
| 500 | Server bug | "Something went wrong" + `requestId` |
| 503 | Database waking up or unreachable, or saving timed out (`TX_TIMEOUT`, nothing saved) | Retry shortly (the app retries by itself) |
| 504 | Took too long; may still finish | Retry: the same key returns the result |

Use `.unwrap()` when the next step depends on success, such as closing a dialog:

```tsx
try {
  await holdUser({ id, reason }).unwrap()
  closeDialog()
} catch (e) {
  setFormError(errorMessage(e))
}
```

---

## 7. Limits

| What | Limit |
|---|---|
| Requests per IP | 300 per minute (429 above) |
| Sign-in | 10 per minute per IP; 8 wrong passwords lock the account for 10 minutes |
| Own password change | 5 per minute |
| Forgot password | 5 per minute per IP; 1 code a minute and 5 an hour per account; a code lasts 10 minutes with 5 tries |
| Test email | 5 per minute |
| Barcode scans | 600 per minute (a fast scanner is fine) |
| JSON body | 2 MB (uploads: 5 MB; `books/restore`: 30 MB) |
| Company logo | 512 KB – PNG, JPEG or WebP |
| Assistant | 20 questions a minute |
| Uploaded file | 3 MB after shrinking – photos (JPEG, PNG, WebP, GIF) and PDF only |
| Receipts per payment | 10 |
| Request time | 30 s, then 504 `TIMEOUT` (`books/restore`: 200 s) |
| Session | 30 days, extended while in use |
| Page size | 200 |

---

## 8. Endpoint reference

**Every route, generated: [api-reference.md](api-reference.md)** – all routes with who may call them,
every body and query field (from the zod DTOs), and the app's hook. Regenerate it with
`npm run gen:api` in exin-app after any change to a route or DTO.

New in this version (settings module, categories, products):

| Route | Who | What |
|---|---|---|
| PATCH `/categories/:id` · DELETE `/categories/:id` | products or raw-materials: edit | rename or move; delete only an empty category |
| DELETE `/products/:id` | edit on its screen | only a product never used in any record (otherwise archive) |
| GET `/fields?entity` · POST `/fields` · DELETE `/fields/:id` | signed in · admin · admin | custom fields on products, suppliers, dealers, shipments, factory orders |
| GET `/account-heads?group&archived` · POST · PUT `/:id` · POST `/:id/archive` | expenses, cashbook or accounts: view · expenses or accounts: edit | the company's own expense and income heads; a rename renames the expenses that use it |
| GET/PUT `/courier/settings` | courier, sell or deliveries: view · admin | default courier, auto-booking, test mode (no keys) |
| GET/PUT `/messages/settings` | messages, sell or dealers: view · admin | WhatsApp/SMS modes, automatic messages, reminder days, templates |

All paths are under `/api/v1`. **Who**: *public* = no sign-in; *signed in* = anyone signed in;
*admin* = Admin or Superadmin; *superadmin*; or a screen and level such as `expenses:edit`.

### Auth – `endpoints/auth.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useLoginMutation` | POST `/login` | public | `{ login, password, remember? }` → `{ token, user: Me }` |
| `useLogoutMutation` | POST `/logout` | signed in | → `{ ok }` |
| `useLogoutOthersMutation` | POST `/logout-others` | signed in | → `{ ok, ended }` |
| `useMeQuery` | GET `/me` | signed in | → `Me` (profile, `isAdmin`, `isSuperadmin`, `see`, `access`) |
| `useUpdateOwnProfileMutation` | PATCH `/me` | superadmin | `{ name?, email?, phone?, employeeId? }` → `Me`. `employeeId` links the Superadmin's own login to an employee (`null` unlinks), so an owner on the staff list gets My work (`access['my-work']`: `view` when linked, `none` when not). 404 "That employee was not found.", 400 "That employee has left.", 409 "That employee already has a login (Rina)." |
| `useChangeOwnPasswordMutation` | POST `/me/password` | signed in | `{ current, next }` → `{ ok }` (other devices signed out) |
| `useForgotPasswordMutation` | POST `/password/forgot` | public | `{ login }` → `{ ok, message, expiresInMinutes }` |
| `useVerifyResetCodeMutation` | POST `/password/verify-code` | public | `{ login, code }` → `{ ok }` |
| `useResetPasswordMutation` | POST `/password/reset` | public | `{ login, code, password }` → `{ ok, message }` |

### Creating a role and assigning a login

Show both creation actions when the signed-in user's `isSuperadmin` is true. Superadmins also have
`isAdmin: true`. Use the same Bearer session for both requests under `/api/v1`.

1. Build the editor from GET `/roles/pages`. Send only returned IDs as permission keys. Exclude
   `settings` and `my-work`, even when their level is `none`.
2. POST `/roles` with the following JSON body. Expect HTTP 201 and save the returned `id`.

```json
{"name":"Sales rep","perms":{"sell":"edit","products":"view"},"see":{"cost":false}}
```

3. Refresh the role options. POST `/users` with the following body, replacing the example UUID
   with that `id` and supplying a unique password. Use the UUID directly in `roleId`.
   Send the fields at the JSON root. The role key, label and nested role object are invalid substitutes.

```json
{"name":"Rina","email":"rina@example.com","password":"<generated password>","roleId":"00000000-0000-4000-8000-000000000123"}
```

4. On HTTP 201 refresh users and role counts. On failure show the response's `error` and keep
   the form open. Check fields for 400, session for 401, Superadmin access for 403 and duplicate
   login details or employee links for 409. If only the second request failed, reuse the created role.

### Users and admins – `endpoints/users.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useGetUsersQuery` | GET `/users` | admin | `?page&size&q&status&roleId` → `Page<User>` |
| `useGetUserQuery` | GET `/users/:id` | admin | → `User` |
| `useCreateUserMutation` | POST `/users` | **Superadmin** | `{ name, email?, phone?, password, roleId, employeeId? }` → `User` |
| `useUpdateUserMutation` | PATCH `/users/:id` | **Superadmin** | `{ id, body: { name?, email?, phone?, roleId?, employeeId? } }` → `User` |
| `useSetUserPasswordMutation` | POST `/users/:id/password` | admin | `{ id, password }` → `{ ok }` |
| `useHoldUserMutation` | POST `/users/:id/hold` | admin | `{ id, reason }` → `User` |
| `useReleaseUserMutation` | POST `/users/:id/release` | admin | `id` → `User` |
| `useUnlockUserMutation` | POST `/users/:id/unlock` | admin | `id` → `User` |
| `useDeleteUserMutation` | DELETE `/users/:id` | **Superadmin** | `id` → `{ ok }` |
| `useGetAdminsQuery` | GET `/admins` | superadmin | `?page&size&q&status` → `Page<User>` (the admin registry) |
| `useCreateAdminMutation` | POST `/admins` | superadmin | `{ name, email?, phone?, password }` → `User` |
| `useAdminsGrantsMutation` | PUT `/admins/:id/grants` | **Superadmin** | `{ id, body: { grants: ('records.edit' \| 'records.delete' \| 'subInvoices.approve')[] } }` → `User` (with `grants`). Only an admin's account: 400 for anyone else. Replaces the list; `[]` = none |

Every `User` in these answers has `grants: string[]` (empty unless the Superadmin gave an admin rights).

Account rules (the server refuses with a message otherwise):
- An account needs an email, a phone, or both. Passwords are 8–128 characters.
- Only the Superadmin can create, change, hold or delete **admins**, or give the Admin role.
- Nobody can change the Superadmin's account here; the Superadmin uses `PATCH /me` and
  `POST /me/password`.
- Nobody can hold, delete or change the role of **their own** account.
- `employeeId` (POST `/users`, PATCH `/users/:id`; `null` unlinks): one login per employee
  (409 "That employee already has a login (Rina)."), and not a person who has left (400 "That
  employee has left."). The app's My work for that person opens on the next poll: every change to a
  login (create, change, hold, release, delete, and the Superadmin's own `PATCH /me`) moves the books
  version, since `users[]` in the books carries name, email, role and `employeeId`.

### Roles – `endpoints/roles.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useGetRolesQuery` | GET `/roles` | admin | → `Role[]` (with `perms`, `see`, user count) |
| `useGetRolePagesQuery` | GET `/roles/pages` | admin | → `{ id, label }[]` for the role editor |
| `useCreateRoleMutation` | POST `/roles` | **Superadmin** | `{ name, perms?, see? }` → `{ id, key, name }` |
| `useUpdateRoleMutation` | PATCH `/roles/:id` | **Superadmin** | `{ id, body }` → role (optimistic: the editor updates at once) |
| `useDeleteRoleMutation` | DELETE `/roles/:id` | **Superadmin** | `id` → `{ ok }` (refused while accounts use it) |

`perms` looks like `{ sell: 'edit', products: 'view' }`. The Superadmin and Admin roles are fixed
(`system: true`) and can't be edited or deleted.

### Company – `endpoints/company.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useGetCompanyQuery` | GET `/company` | signed in | → `Company` |
| `useUpdateCompanyMutation` | PATCH `/company` | admin | `{ name?, tagline?, phone?, address?, invoicePrefix?, invoiceNote?, businessTypes? }` → `Company` |
| (generated) | POST `/company/logo` | admin | `{ type: image/png \| image/jpeg \| image/webp, data (base64) }` → `Company` with the new `logoUrl` |
| (generated) | DELETE `/company/logo` | admin | → `Company` with `logoUrl: ''` |
| – | GET `/company/logo/:id` | **public** | the picture. Put `logoUrl` straight into `<img src>` (prefix it with the API origin); no token needed, cached for a year because the id changes on every upload |

The logo is checked by its bytes, not its name: a PDF renamed `.png` gets 415. Old books may still
hold a `data:` URL in `logoUrl`; show it as it is.

### Files and receipts – `endpoints/files.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useUploadFileMutation` | POST `/files` | edit on any screen | `{ name, type, data (base64) }` → `{ id, name, type, size }` |
| `useGetFileLinkQuery` | GET `/files/:id/link` | signed in | → `{ url (5 min) \| null, fallback }` |
| `downloadFile()` helper | GET `/files/:id/download` | signed in | the bytes, as a download |
| `useDeleteFileMutation` | DELETE `/files?id=` | edit on any screen | → `{ ok }` (only while not on a saved payment) |
| `useAttachFileMutation` | POST `/attachments/attach` | edit on the payment's screen | `{ target, id, file }` → `{ attachments }` |
| `useDetachFileMutation` | POST `/attachments/detach` | edit on the payment's screen | same → `{ attachments }` |

`target` is one of: `collection`, `supplierPayment`, `factoryPayment`, `expense`, `advance`,
`investorTxn`, `transfer`, `taxPayment`, `expenseEntry`.

### Products and stock – `endpoints/products.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useGetProductsQuery` | GET `/products` | products or raw-materials: view | `?page&size&q&kind&categoryId&archived&lowStock` → `Page<Product>` |
| `useGetProductQuery` | GET `/products/:id` | view on its screen | → `Product` |
| `useGetStockMovesQuery` | GET `/products/:id/stock-moves` | view on its screen | `{ id, page?, size? }` → `Page<StockMove>` |
| `useCreateProductMutation` | POST `/products` | edit on its screen | `ProductBody` → `Product` |
| `useUpdateProductMutation` | PATCH `/products/:id` | edit on its screen | `{ id, body }` → `Product` |
| `useArchiveProductMutation` / `useRestoreProductMutation` | POST `/products/:id/archive` · `/restore` | edit | `id` → `Product` |
| `useAdjustStockMutation` | POST `/stock/adjust` | edit | `{ productId, qty (±), reason, note?, date }` → `{ stock, warning }` |
| `useGetCategoriesQuery` | GET `/categories` | products: view | → `Category[]` |
| `useCreateCategoryMutation` | POST `/categories` | products: edit | `{ name, parentId? }` → `Category` |

Notes:
- Raw materials (`kind: 'raw'`) belong to the `raw-materials` screen; everything else to
  `products`. A list without `kind` shows only the kinds the person may see.
- Products that were used are **archived**, never deleted.
- A stock adjustment may take stock below zero. Show `warning` when it is set.
- Only roles with "see costs" may change `cost`.

### Barcodes (point 7) – `endpoints/barcode.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useScanMutation` | POST `/scan` | depends on `mode` | `{ mode, text, ref?, counted? }` → `ScanResult` |
| `useGetScansQuery` | GET `/scans` | warehouse or deliveries: view | `?mode&ref&page&size` → `Page<ScanLogEntry>` |
| `useNewBarcodeMutation` | POST `/barcodes/new` | products: edit | → `{ barcode }` (next in-house EAN-13) |
| `useLabelsMutation` | POST `/barcodes/labels` | products or warehouse: view | `{ productIds, kind: 'unit' \| 'carton' }` → what to print |

Scan modes:

| `mode` | `ref` | The server refuses | Who |
|---|---|---|---|
| `lookup` | – | – (just finds the product) | anyone |
| `stock_count` | – | – | products or warehouse: view |
| `delivery` | bill no `SB-1042` | more than is left on the bill or in stock | deliveries: edit |
| `return_in` | challan `DL-58` or bill | more than went out | deliveries: edit |
| `factory_receive` | order `FO-12` | more than the factory still owes | admin or warehouse: edit |
| `purchase_receive` | supplier bill id | more than billed | admin or warehouse: edit |

Labels:
- A plain label (`2000000000015`) counts 1.
- A **carton** label (`2000000000015*24`) counts 24 in one scan.
- Scanning a bill or challan number returns `document` instead of a product.

Use the `useScanDesk` hook, not `useScanMutation` directly (see [§9](#9-patterns-for-screens)).

### Expenses (point 9) – `endpoints/expenses.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useGetExpensesQuery` | GET `/expenses` | expenses: view | `?head&from&to&page&size` → `Page<Expense>` + `totalAmount` |
| `useAddExpenseMutation` | POST `/expenses` | expenses: edit | `{ date, head, details?, amount, method, attachments?: fileIds }` → `Expense` |
| `useGetExpenseHeadsQuery` | GET `/expenses/heads` | expenses: view | → `string[]` |
| `useGetExpenseOverviewQuery` | GET `/expenses/overview` | expenses: view | `?from&to` → totals per head, due, paid ahead |
| `useGetExpenseHeadQuery` | GET `/expenses/heads/:head` | expenses: view | `{ head, from?, to? }` → every record of one head ("one click") |
| `useGetExpenseAccountsQuery` | GET `/expense-accounts` | expenses: view | → accounts with balance + totals |
| `useGetExpenseStatementQuery` | GET `/expense-accounts/:id` | expenses: view | `{ id, upTo? }` → charges, entries, balance |
| `useCreateExpenseAccountMutation` | POST `/expense-accounts` | expenses: edit | `ExpenseAccountBody` → account |
| `useUpdateExpenseAccountMutation` | PATCH `/expense-accounts/:id` | expenses: edit | `{ id, body }` → account |
| `useAddExpenseEntryMutation` | POST `/expense-entries` | expenses: edit | `{ accountId, date, kind, period?, amount, method?, note?, attachments? }` |
| `useRemoveExpenseEntryMutation` | DELETE `/expense-entries/:id` | expenses: edit | `{ id, accountId }` → `{ ok }` |

Expense rules:
- **One-time** expenses are paid when entered.
- **Regular accounts** (rent, electricity) charge automatically every day, week, month or year.
  `variable` accounts are charged only by bills.
- `balance > 0` means **due** (বকেয়া); `balance < 0` means **paid ahead** (অগ্রিম).
- Entries:
  - `bill` needs `period` (`'2026-11'`, `'2026'` or a date), one per period;
  - `payment` needs `method`;
  - `adjustment` needs a `note` and may be negative.
- Dates can't be in the future. In a range, `from` can't be after `to`. Both default to this month.

### Email and status – `endpoints/system.api.ts`

| Hook | Method & path | Who | Body / params → response |
|---|---|---|---|
| `useGetEmailsQuery` | GET `/emails` | admin | `?status&to&template&page&size` → email log |
| `useSendTestEmailMutation` | POST `/emails/test` | admin | `{ to? }` → the real result (`sent` or the provider's error) |
| `useRetryEmailMutation` | POST `/emails/:id/retry` | admin | `id` → the email (failed → queued) |
| `useGetStatusQuery` | GET `/status` | public | → `{ ok, time }` |

Emails are sent by the server on its own when:
- an account is created;
- an admin sets a password;
- the person changes their own password;
- an account is put on hold or released;
- an account locks after too many wrong passwords.

The app never sends these. No email ever contains a password.

### Business areas (REST)

These routes are live on the server. The app has typed read hooks per area (`sales.api.ts`,
`purchasing.api.ts`, `factory.api.ts`, `trade.api.ts`, `logistics.api.ts`, `people.api.ts`,
`finance.api.ts`) and a generated hook for every other route (`more.api.ts`); see
[api-reference.md](api-reference.md). Every list takes `?page&size&q`
(size ≤ 200) and answers `{ items, page, size, total, pages }`; date filters are `from` / `to`
(`YYYY-MM-DD`). Records with business numbers (`SB-1042`, `FO-12`, `IMP-007`) can be read by id or
by number. Send an `Idempotency-Key` header on every change (the app's `baseQuery` already does).

| Area | Routes (all under `/api/v1`) | Screen (view / edit) |
|---|---|---|
| Suppliers | GET/POST `suppliers` (`?withDue`) · GET/PUT/DELETE `suppliers/:id` (ledger: bills with paid/due) · GET `suppliers/:id/items` · GET/POST `supplier-payments` | suppliers |
| Supplier bills | GET/POST `purchases` (`pending` defaults to true) · POST `purchases/:id/receive` `{ date, siteId?, short?, note }` · DELETE `purchases/:id` (waiting and unpaid only) · GET `warehouse/to-receive` | suppliers; receiving = warehouse edit or admin |
| Warehouses | GET/POST `warehouses` · PUT/DELETE `warehouses/:id` · GET `warehouse/stock` (`?siteId&supplierId`) · GET/POST `stock-transfers` · DELETE `stock-transfers/:id` | warehouse (code: admin) |
| Dealers and dues | GET/POST `dealers` (`?withDue&owing&area&salesId`) · GET/PUT/DELETE `dealers/:id` (ledger with due dates, overdue days) · GET `receivables` · GET/POST `collections` | dealers; collect = cashbook or sell edit |
| Estimates | GET/POST `quotes` · PUT/DELETE `quotes/:id` · POST `quotes/:id/status` `{ status: sent \| approved \| rejected, date, answer? }` | sell |
| Bills | GET/POST `invoices` (`?status=draft\|pending\|declined\|final&mine&dealerId&pending&sample`) · GET `invoices/:idOrNo` (lines, taxes, deliveries, returns, collections, `toGo`, `deliveryStatus`, `due`, `officeCosts`) · PUT `invoices/:id` (draft, pending, declined) · POST `invoices/:id/approve` · POST `invoices/:id/decline` (admins) · DELETE `invoices/:id` – see **Bill approval** below | sell; final / approve / decline = admin |
| Delivery | GET `deliveries/pending` · GET `deliveries/loading-list` · GET/POST `deliveries` · DELETE `deliveries/:id` (undo) · POST `invoices/:id/close-remainder` `{ date, credit, note }` · GET/POST `returns` | deliveries |
| Factory | `factories` (+ `/:id/archive`, `/restore`, `?withTotals`) · `factory-estimates` (+ `/:id/status`) · `factory-orders` (+ `/:idOrNo`, `/:id/amend`, `/:id/receive`, `/:id/bills`, `/:id/payments`, `/:id/settle`) · DELETE `factory-orders/:id` (see below) · GET `products/:id/at-factory` · GET/POST `productions` | factory-orders; receive = warehouse edit or admin; production = products edit |
| Imports and exports | `shipments` (`?direction&next&open`) · GET `shipments/alerts` · GET `shipments/:idOrNo` · PATCH `:id/basics` · PUT `:id/trade` · POST/PATCH `:id/steps/:key` · POST/PUT/DELETE `:id/costs[/:costId]` · POST `:id/duties` · POST `:id/costs/:costId/refund` · PUT `:id/customs` · POST `:id/customs/docs` · POST `:id/customs/stages/:stage` · POST/PUT/DELETE `:id/events[/:eventId]` · POST `:id/realise` · DELETE `:id` | imports / trade; customs work = customs; arrival = warehouse |
| Transport | `vehicles` (+ `/:id/stats`, `/archive`, `/restore`) · GET `transport/alerts` · `trips` (+ `/:id/status`) · GET/POST `transport/costs` | transport |
| Courier, messages | `parcels` (+ `/:id/status`, DELETE `parcels/test`) · GET/POST `messages` | courier · messages |
| Employees and pay | `employees` (+ `/:id/status`, `/:id/history`) · PUT `sales-targets` · GET/POST `advances` · GET `payroll?month=` · POST `payroll` · GET `payroll/runs` · `workplaces` · `staff-transfers` | employees |
| Attendance and leave | GET `attendance` (`?date` gives a day board) · PUT `attendance/register` · PUT `attendance/day` · POST `attendance/check` `{ op: in \| out, tz, lat?, lng? }` · `leave` (+ `/:id/decide`, DELETE `/:id`) · GET `leave/balance` · PUT `leave/quota` (admin) | attendance / employees; check-in and own leave: anyone linked to an employee |
| Written reports | GET/POST `work-reports` · GET/PUT `work-reports/:id` · POST `/:id/withdraw` · `/:id/review` · `/:id/reply` | writer, line manager, staff-reports |
| My work | GET `my-work` | anyone linked to an employee (only their own rows) |
| Cashbook | GET `cashbook?date` · GET `cashbook/entries` (`?from&to&head&account`) · GET `cashbook/accounts` · PUT `cashbook/opening` (admin) · `account-transfers` | cashbook |
| Tax and notes | GET `tax` · POST/PUT `tax/rates[/:id]` (a change needs a `note`) · PUT `tax/settings` · PUT `tax/country` (admin) · `tax/payments` · GET `tax/vat-report` · `change-notes` · POST `products/cost-change` | accounts |
| Fixed assets | `fixed-assets` (+ PUT/DELETE `/:id`, POST `/depreciation`, `/depreciation/undo`, `/:id/dispose`, `/:id/undo-dispose`) | fixed-assets |
| Investors | `investors` (+ `/:id/status`) · POST/DELETE `investor-money` · `profit-distributions` | investors (distribute needs "see profit") |
| Reports | GET `dashboard` · GET `reports/pnl?month` · GET `reports/pnl-months?from&to` · GET `reports/sales?from&to&grain` · GET `reports/payables` | dashboard · reports (P&L needs "see profit") |

**Masked figures.** For roles without "see costs" the server leaves out buying rates, product cost,
factory money, shipment money and stock value. Without "see profit" it leaves out profit. Build the screens
so a missing field shows as "—".

**Numbering.** Bills get `invoicePrefix + n` when made final; `DL-n` deliveries, `CL-n` closed rests,
`RT-n` returns, `QT-1nn` estimates, `FO-n` factory orders, `EST-1nn` factory estimates, `IMP-nnn` /
`EXP-nnn` shipments, `TR-1nnn` trips, `TR-nnn` stock transfers, `ST-nnn` staff transfers, `LV-nnn` leave,
`WR-nnn` reports, `FA-yyyy-nnnnn` assets, `PD-n` profit distributions.


### Read-outs computed from the books

These routes return whole screens' numbers in one call. The server works them out with **the app's
own calculation code** (`shared/domain/calc`, copied to the backend by `npm run sync:shared`), over
the books built from the tables. So a card on the screen and the same figure from the API are always
equal. Each route checks the screen it belongs to and leaves out cost, profit and pay figures the
role may not see (the field is missing – show "—").

They are cheap to call again: the books are cached per version, and nothing is rebuilt until
something changes. Poll `GET /books/version` (a few bytes) if you need to know when to refresh.

**Books and backup**

| Method & path | Who | Answer |
|---|---|---|
| GET `/books?v=` | signed in | `{ version, db }` – the books this person may see, in the app's `Db` shape. With `?v=<current version>` → `{ same: true, version }` and nothing is sent |
| GET `/books/version` | signed in | `{ version }` – changes whenever anything changes |
| GET `/export/books` | admin | the whole books as a JSON download (`books-YYYY-MM-DD.json`) – the Backup button |
| POST `/books/restore?dryRun=true\|false&confirm=replace` | **Superadmin** | body = a backup file → `{ ok, dryRun, rows, checks, differences, ms }` (see "Restore a backup" in §9). Emptying the books, or removing more than half of the records, needs `confirm=replace` (otherwise 409 `CONFIRM_REQUIRED`) |
| GET `/books/restore/last` | **Superadmin** | `{ saved: false }` or `{ saved: true, savedAt, version, records }` – the books kept from just before the last restore |
| POST `/books/restore/undo` | **Superadmin** | puts that copy back (and keeps the current books first, so undo can be undone) → same report as restore; 404 when nothing is kept |

In `GET /books`, numbered records use their number as `id` (`INV-2311`, `FO-12`, `DL-5`) and carry
the database `uuid` too: write routes that take an id accept either.

**Home and alerts**

| Method & path | Who | Answer |
|---|---|---|
| GET `/home` | signed in | the dashboard in one call: `tiles` (only screens the role can open), `today`, `orderBook`, `sales14`, `stockValue`, `cash` (with accounts), `balances` (dealer, supplier, factory and transport dues, `weOwe`, `owedToInvestors`), `toCollect`, `toPay`, `trade`, `factoryOrders`, `attention` |
| GET `/notifications?unread&kind` | signed in | `{ items: Notice & { read }, unread, total, kinds }` – only alerts for screens the role can open, plus the person's own (`forEmployee`) |
| GET `/notifications/count` | signed in | `{ unread }` – the bell badge |
| POST `/notifications/read` · `/notifications/unread` | signed in | `{ ids }` → `{ unread }` |
| POST `/notifications/read-all` | signed in | → `{ unread: 0 }` |

Read state is stored per person on the server, so it follows them to every device. Alert ids are
stable for their situation: an alert that comes back after it was solved is new again.

**Business insights** – `?days=30|90|180|365` (default 90; anything else → 400). Needs `insights` or `reports`.

| Method & path | Answer |
|---|---|
| GET `/insights/overview` | headline, 3-month forecast, top dealers, what moved sales |
| GET `/insights/decisions` | the To do list, ranked (items with money the role can't see are left out) |
| GET `/insights/products` · `/insights/products/:id/months?months=12` | ABC class, stock cover, turns, health · one item month by month |
| GET `/insights/dealers` · `/insights/dealers/:id/months?months=12` | RFM segments, ageing of dues, concentration · one dealer month by month |
| GET `/insights/cash` | DSO, DIO, DPO, cash cycle, 90-day forecast |
| GET `/insights/suppliers` · `/insights/trade` | price rises, short deliveries, lateness · shipment lead times |
| GET `/insights/forecast?ahead=3` | sales forecast with its 80% range |

**Screen cards and panels**

| Screen | Method & path | Who (view) | Answer |
|---|---|---|---|
| Delivery | GET `/deliveries/overview?days=30\|90\|365` | deliveries, sell or dealers | `waiting { bills, units, over3Days }`, `partDelivered`, `delivered30Days`, `returns30Days { credit, count, units }`, `samplesLoaded`, `returns { days, from, to, count, credit, units, byDealer[], byProduct[], byReason[] }` |
| Courier | GET `/courier/overview` | courier or deliveries | `testMode`, `onTheWay { count, waitingForPickup }`, `deliveredThisMonth { count, collected }`, `cashToCome`, `returned30Days`, `samplesLoaded` |
| Courier → parcel sheet | GET `/parcels/:id` | courier, deliveries or sell | `{ parcel, history (newest first), invoice { id, uuid, date } \| null, dealer { id, name, phone } \| null }` |
| Cashbook | GET `/cashbook/dues` | cashbook, accounts or reports | `collect { total, rows[{ dealerId, name, due, days, overdue, status, oldestBill }] }`, `pay { total, rows[{ kind: supplier \| factory \| transport, name, meta, due, … }], advances[{ orderId, name, amount }], advanceTotal }` |
| Cashbook | GET `/cashbook/accounts?date` | cashbook | per account: `opening, in, out, dayIn, dayOut, balance` – `dayIn`/`dayOut` are the "In this day" / "Out this day" columns |
| Employees | GET `/people/overview` | employees or attendance | `staff { count, canSignIn }`, `workers { count, daily, contract }`, `today { date, marked, present }`, `toPay { month, salary, commission, wages, contracts, total } \| null` (null without employees or cashbook), `leaveWaiting` |
| Employees → Leave | GET `/leave/overview` | employees or attendance | `waiting`, `awayToday { count, names }`, `approvedThisYear { count, days }`, `quota` |
| Attendance / register | GET `/attendance/month?month=YYYY-MM` | attendance or employees | `{ month, days[], rows[{ employeeId, name, role, kind, payType, cells[{ date, day, late, hours, off }], present, absent, leave, …, wages }] }` – the month grid and "at a glance" |
| Employees → profile | GET `/employees/:id/profile` | employees (or the person themself) | six months of sales, bills, collections, commission, target, pay, advances, dealers, and `posting` |
| Employees | GET `/staff?date` · GET `/workplaces/overview` | employees or attendance | the people list for a day (pay fields need employees) · places, who works there, transfer orders |
| Warehouse | GET `/warehouse/overview` · `/warehouse/inbound?from&to&month&kind&siteId&q` · `/warehouse/expected` · `/warehouse/sources?kind&q` · `/warehouse/sources/:kind/:id/stock` | warehouse and buying screens | cards · "Received" log · what is still due in · source directory · stock by source |
| Products | GET `/stock/overview?kind&days` · `/products/:id/details` | products, raw-materials or warehouse | the product cards and health list · one item: stock by site, origins, history, prices |
| Raw materials | GET `/raw-materials/overview?kind=all\|raw\|packaging\|low\|archived&source=import\|supplier\|factory\|workshop&categoryId&q` | raw-materials, products or warehouse | the whole screen. `summary { stockValue, raw, packaging, onTheWay { total, supplier, import, factory }, lyingAtFactoriesValue, low, archived }`, `sources[{ source, count }]` (the three source cards), `incoming[]` (the "On the way" card), `items[{ id, name, code, kind, unit, archived, category, categoryId, sources[], usualSupplier, stock, lowAt, low, usage { out, daysLeft, … }, lasts, onTheWay, incoming[], atFactories, goesInto[{ id, name, qty }], cost, value }]`. `cost`, `value` and `stockValue` are left out without see-cost |
| Fixed assets | GET `/fixed-assets/overview?month=YYYY-MM` · `/fixed-assets/:id/schedule` | fixed-assets or accounts | `summary { count, active, cost, accumulated, nbv, monthly, byCategory[] }`, `due { month, total, items[{ assetId, name, amount }] }` (what "Run depreciation" would book for that month, default this month), `items[]` (each asset with `calc { accumulated, nbv, monthly, months, lastMonth, fullyDepreciated, gain, statusText }`) · one asset: `{ asset, calc, schedule[{ month, date, amount, booked, nbv }] }` |
| Investors | GET `/capital/overview` · `/capital/split?amount=` · `/investors/:id/statement` | investors | `pool { total, distributed, pool, capital, months[] }`, `totals { capital, waiting, active }`, `items[{ investor, capital, ownership (0–1), shared, taken, available, lastDate }]` · the distribution preview: `{ amount, pool, fits, shares[{ investorId, name, amount, ownership }] }` (nothing is saved; `amount` > 0, else 400) · one investor: `{ investor, now, entries[{ …txn, capital, available }] }` oldest first. `pool` is left out without see-profit |
| Customs | GET `/customs/overview?show=open\|all&q` | customs or imports | `regime { code, label, country, duties }` (the company's customs rules), `summary { open, dutyEstimate, demurrage, overFreeDays }`, `items[{ id, uuid, supplier, country, productName, qty, unit, lcNo, customs, calc { stages, dates, next, released, invoiceTk, freightTk, insuranceTk, cif, landing, av, costDuty, recoverable, tti, duties[], dutyTotal, suspended, deposit, docs[], docsOk, daysAtPort, overDays, demurrage, stageText, tone } }]`. `open` (default) = not released yet |
| Transport | GET `/transport/overview?month` · `/transport/transporters` · `/transport/fleet` | transport or deliveries (transporters: also cashbook) | month totals · hired transporters with dues · vehicles with stats |
| Trade | GET `/trade/overview` | imports, trade or customs | open shipments by step, alerts, money |
| Reports | GET `/reports/chart-of-accounts?from&to` · `/reports/sales-overview?grain=day\|month\|year&anchor` · `/reports/profit-months?month` | accounts or reports · sales-analytics, reports, sell or dashboard · reports, accounts or cashbook | chart of accounts · sales analytics · 12 months of P&L |

`employees/overview` is **not** a route (it would clash with `employees/:id`); use `people/overview`.
Likewise `investors/overview` is not a route (it would clash with `investors/:id`); use `capital/overview`.

**Sample data**

| Method & path | Who | Answer |
|---|---|---|
| GET `/samples` | deliveries, courier or sell: view | `{ deliveries, sampleBills, sampleParcels }` |
| POST `/samples/deliveries` · DELETE `/samples/deliveries` | deliveries: edit | load SMP-1…6 with deliveries and returns (409 if already loaded) · remove every sample row |
| POST `/samples/parcels` | courier: edit | 14 sample parcels; turns courier test mode on |

Sample rows never change stock, sales, cash or dues.

**Courier and messages (real sending)**

| Method & path | Who | Answer |
|---|---|---|
| GET/PUT `/courier/keys` | admin | per courier `{ hints, configured, fromServer, fields }` · `{ provider, values, clear? }` – an empty box keeps the saved key. Keys never come back, only `•••• 1234` |
| POST `/courier/book` | edit on any screen | `{ provider?, invoice, name, phone, address, cod?, weight?, quantity?, areaId?…, save?, invoiceId?, dealerId? }` → `{ consignmentId, trackingCode, trackingUrl, status, charge?, parcelId? }`. With `save: true` the parcel is recorded too |
| POST `/courier/status` · `/courier/track` · `/courier/areas` | courier, deliveries or sell: view | ask the courier now |
| POST `/courier/balance` | courier: view | `{ provider? }` → `{ balance }` – a number |
| POST `/courier/test` | admin | checks the keys work → `{ message }` |
| POST `/parcels/:id/refresh` | courier or deliveries: view | asks the courier; a new status adds a dated history row |
| POST `/parcels/refresh` | courier or deliveries: view | **"Update all statuses"**: every parcel still on its way, four at a time → `{ checked, changed, failed[{ parcelId, consignmentId, error }] }`. One courier failing doesn't stop the rest |
| POST `/messages/reminders?dryRun=true\|false` | messages: view (list) · edit (send) | due reminders, same rules as the app's daily reminders → `{ dryRun, channels, reminderDays, lastRun, items[{ dealerId, name, phone, due, status, ref, text }], sent, failed }`. Defaults to `dryRun=true`; a real run needs a reminder channel that sends by itself (400 otherwise) |
| GET/PUT `/messages/keys` | admin | WhatsApp and SMS keys, as for couriers |
| POST `/messages/send` | edit on any screen | `{ channel: whatsapp \| sms, to, text, kind?, dealerId?, name?, ref?, test? }` → the log row, `sent` or `failed` |

In test mode (courier or messaging settings, or `test: true`) nothing leaves the server; answers
are simulated. A provider's refusal comes back as 502 `PROVIDER_FAILED` with its own message: show it.
WhatsApp in `link` mode stays in the browser (`wa.me` link) – log it with POST `/messages`.

**Factory order and estimate bodies** – `type` takes the books' number (`1` = raw material supplied,
`2` = direct) or the word (`material_supplied` / `direct`). `estimateId` on POST `/factory-orders` takes the
estimate's number as the books show it (`EST-101`) or its `uuid`. A blank `expected` means none; an
`expected` before `placed` is refused ("Pick a date on or after the order date (today), or leave it empty").

**Deleting a factory order** – DELETE `/factory-orders/:id` (factory-orders: edit) → `{ ok, stockMoves, removedPayments }`

Only for an order nothing came of yet. Otherwise 409 with a message to show as it is:
- "FO-12 has goods received. It cannot be deleted; use Change order to stop waiting for the rest."
- "FO-12 has a factory bill. It cannot be deleted; correct the bill under Correct records first."
- "FO-12 has material taken back or written off. It cannot be deleted."

In one transaction:
- The materials handed over come back into stock. Each one gets an opposite stock move, noted "FO-12 deleted".
- The order's payments (the advance) are removed and leave the cashbook.
- The estimate it came from goes back to `approved`.
- Linked trips and transport costs are kept but no longer point to the order.

Audit action: `factory_order.removed`.

**Bill approval, office copy and customer copy** (spec: exin-app `docs/backend/11-invoice-approval.md`)

A bill has four states: `draft` → `pending` (sent for approval) → `final` (approved) or `declined`
(sent back with a reason). Only **final** bills count anywhere: sales, dues, cash, tax, stock
reservations and insights. Stock still moves only when the warehouse delivers (`POST /deliveries`).

| Method & path | Who | Body → answer |
|---|---|---|
| POST `/invoices` | sell: edit | the bill body (below) → `{ id, no, status, total, net, tax, warnings[] }`. Neither `final` nor `submit` → `draft`. `submit: true` → `pending`. `final: true` → final at once, **admins only**. Anyone else gets 403 "Only an admin can make a bill final. Send it for approval." |
| PUT `/invoices/:id/replacements` | `records.edit` | Replace the full replacement list on a final invoice with `{ date, lines }` |
| PUT `/invoices/:id` | `records.edit` | the same body, while `draft`, `pending` or `declined`. A final bill → 409 "This bill is already approved. Correct it under Correct records, or record a return." Saving a pending bill without `submit` takes it back to `draft`; with `submit` a declined bill is sent again |
| POST `/invoices/:id/approve` | **admin** | `{ date, note? }` → the bill (`status: 'final'`, `no`) + `warnings[]`. Only from `pending` (409 "Only a bill waiting for approval can be approved.") |
| POST `/invoices/:id/decline` | **admin** | `{ reason }` (3–500 characters; 400 "Write why the bill is declined (at least 3 characters).") → the bill, `status: 'declined'`. Only from `pending` |
| DELETE `/invoices/:id` | sell: edit; the person who sent it, or an admin | `draft`, `pending`, `declined`: no reason → `{ ok }`. `final`: corrections rule (above) |
| GET `/invoices?status=pending` | sell: view | the approval queue (admins act on it) |
| GET `/invoices?status=declined&mine=true` | sell: view | the caller's own sent-back bills |

Use `records.edit` from the signed-in user for both PUT actions, including resubmission.
Approval and decline use `isAdmin` (includes Superadmin) independently of that grant.

Bill body additions:

| Field | Type | Notes |
|---|---|---|
| `submit` | boolean | send for approval |
| `officeNote` | string | ≤ 1000. Office copy only |
| `officeCosts` | `{ kind, label?, amount, method }[]` | ≤ 20. `kind`: `transport` \| `cod` \| `loading` \| `packing` \| `other`; `label` ≤ 200; `amount` > 0 (400 "Each company cost needs an amount above zero."); `method` 1–40 (Cash, Bank, bKash, Courier deduction …) |

What happens when a bill becomes final (an admin's `final: true`, or approve), all in one transaction:
1. **Free stock** must cover every line. Otherwise 400 "Only 30 pcs of Soap is free to sell (50 in
   the warehouse, 20 waiting for delivery)." and nothing is saved. Sample dealers are not checked.
   This used to be only a warning.
   A **cash-on-delivery dealer** gets no credit. If the bill's terms are `credit`, the dealer's terms
   are `cod` and something is still due, the server answers 400 "Rahim Traders is cash on delivery
   only. Take the full amount or change the dealer's terms." Drafts, bills sent for approval and
   sample dealers are not checked.
2. The bill gets its number, and the line name, unit and cost are frozen.
3. Each office cost becomes an **expense** dated on the bill date. The heads are *Delivery transport*,
   *COD collection charge*, *Loading and unloading*, *Packing* and *Other sales cost*. `details` is
   "Bill SB-1042 · label", and the expense carries `invoiceId`. So the costs reach the cashbook (by
   `method`) and P&L, but **never the dealer's due**. Correct one later as an expense (`PATCH`/`DELETE
   /expenses/:id`, corrections).
4. The estimate is marked billed; `deliverNow` hands the goods over; the credit-limit warning comes back in `warnings`.

In the books (`GET /books`): `Invoice.status` can be `pending` or `declined`. A bill can also carry
`officeCosts`, `officeNote` and
`approval: { submittedBy, submittedByName, submittedOn, decidedBy, decidedByName, decidedOn, note }`
(`note` = the decline reason or the approval note). `Expense.invoiceId` is set on posted office
costs. **The office copy** (`officeCosts`, `officeNote`) reaches only people who see costs and
admins; for everyone else these fields are missing, so show "—". The same masking applies to GET `/invoices` and `/invoices/:idOrNo`.

Alerts (`GET /notifications`, kind `sales`):
- Admins get "Bill waiting for approval: Rahim Traders, Tk 1,500" while a bill waits.
- The person who sent the bill gets "Bill SB-7 approved" or "Bill declined: <reason>" for a week.

Audit actions: `invoice.submitted`, `invoice.approved`, `invoice.declined`, `invoice.finalized`
(an admin's own final bill), `invoice.withdrawn` (pending back to draft), `invoice.draft_removed`,
`invoice.final_removed`.

**Account, audit and checks**

| Method & path | Who | Answer |
|---|---|---|
| GET `/me/sessions` | signed in | `{ items[{ id, createdAt, lastSeenAt, expiresAt, ip, userAgent, current }] }` – "Where you're signed in" |
| DELETE `/me/sessions/:id` | signed in | signs out that device (own sessions only; the current one uses POST `/logout` → 400 here) |
| GET `/audit?page&size&action&actorId&target&from&to` | admin | the audit log, newest first, with `actorName`. `action` and `target` match from the start (`invoice.` gives every invoice change); `id` is a string |
| GET `/audit/actions` | admin | `{ items[{ action, count }] }` for the filter list |
| GET `/stock/check` | products, raw-materials or warehouse: view | `{ ok, checked, differences[{ productId, name, code, unit, stock, ledger, difference, moves }] }` – stock vs the stock ledger; `ok: false` means something to look into |
| GET `/jobs` | admin | `{ items[{ name, what, schedule, enabled, running, lastRun, next }] }` – the background jobs (below). `lastRun` is `{ slot, startedAt, ms, ok, result?, error? }` or `null`; `next` is an ISO time, `null` while off |
| POST `/jobs/:name/run` | admin | runs one job now, also while the schedule is off → that job's state with `lastRun.result`. `name`: `courier-poll`, `stock-check`, `cleanup`, `reminders`. 409 `IN_PROGRESS` while it runs |

**Correcting saved records** (Superadmin, or an admin with the right – see §4; everyone else 403)

Edits send **only the fields that change**, plus `reason` (3–500 characters). Removals take
`?reason=`. Both answer 404 for an unknown id, and 400 when nothing changes or the reason is
missing. The reason, and the values before and after, go to the audit log (`GET /audit`,
actions ending in `.corrected` or `.removed`).

| Method & path | Right | Body (all optional, at least one) → answer |
|---|---|---|
| PATCH `/collections/:id` | edit | `{ date, amount, method, invoiceId (a final bill of the same dealer, or null), collectedById (or null), reason }` → the payment |
| DELETE `/collections/:id?reason=` | delete | → `{ ok }` |
| PATCH `/supplier-payments/:id` | edit | `{ date, amount, method, note, purchaseId (a bill of the same supplier, or null), reason }` |
| DELETE `/supplier-payments/:id?reason=` | delete | → `{ ok }` |
| PATCH `/factory-payments/:id` | edit | `{ date, amount, method, note, reason }` |
| DELETE `/factory-payments/:id?reason=` | delete | → `{ ok }` |
| PATCH `/factory-bills/:id` | edit | `{ date, billNo, amount, receiptId (a lot of the same order, or null), reason }` |
| DELETE `/factory-bills/:id?reason=` | delete | → `{ ok }` |
| PATCH `/expenses/:id` | edit | `{ date, head, details, amount, method, reason }`; a transport cost keeps its head. Freight entered with a factory receipt is refused (400) |
| DELETE `/expenses/:id?reason=` | delete | one-time expenses and transport costs; same freight rule |
| PATCH `/advances/:id` | edit | `{ date, amount, method, reason }` |
| DELETE `/advances/:id?reason=` | delete | → `{ ok }` |
| PATCH `/payroll/runs/:id` | edit | `{ date, method, reason }`; to change amounts, remove the run and pay again |
| DELETE `/payroll/runs/:id?reason=` | delete | the whole salary payment with its lines |
| PATCH `/tax/payments/:id` | edit | `{ date, kind, period, amount, method, ref, note, reason }` |
| PATCH `/account-transfers/:id` | edit | `{ date, from, to, amount, note, reason }`; `from` ≠ `to` |
| DELETE `/returns/:id?reason=` | delete | restocked goods leave stock again; the credit comes off the dealer → `{ ok, no, stockMoves }` |
| DELETE `/stock/adjustments/:id?reason=` | delete | the adjustment is reversed in stock → `{ ok, stockMoves }` |
| DELETE `/productions/:id?reason=` | delete | the goods made leave stock and the materials come back. The item's cost per unit is left as it was (use a cost change) → `{ ok, stockMoves, note }` |
| DELETE `/invoices/:id?reason=` | delete (final bills) | Draft, pending or declined: Sell edit, no reason (see Bill approval). **Final bill**: the right plus a reason, and only while nothing hangs on it. Otherwise 409 "Bill SB-1042 has deliveries, payments against it. Remove those first." Its number is not reused, the estimate it came from goes back to `approved`, and the expenses posted from its office costs are removed with it → `{ ok, no, removedExpenses }` |

Stock removals are refused (400) when an item would go below zero, for example when the returned
goods were sold again. A removal adds opposite stock moves dated like the original, so the stock
history shows the correction. Receipts attached to a removed payment stay stored.

The deletes that already existed keep their own rules for normal roles: tax payments,
transfers, deliveries, investor money and the rest.

**Webhooks** (public, for the providers, not the app): POST `/hooks/courier/:provider/:key`,
GET/POST `/hooks/whatsapp`. Statuses they report show up in the books like any refresh.

**Background jobs** (docs 06 §6.7) run on the server by themselves once the backend sets
`JOBS_ENABLED=true`. They are off on a developer machine. Times are Asia/Dhaka:

| Job | When | Does |
|---|---|---|
| `courier-poll` | every 30 min | the same as "Update all statuses"; a changed status shows up in the books |
| `stock-check` | daily 02:00 | the same as GET `/stock/check`; a difference is logged for the backend team |
| `cleanup` | daily 02:30 | deletes expired sessions |
| `reminders` | daily 10:00 | the same as POST `/messages/reminders?dryRun=false`; only with `JOB_REMINDERS=true` as well |

Each job runs once per slot even with several servers. In the books these runs show as "System",
with `actorType: 'system'` in the audit log.

What stays in the app: **courier auto-booking** after a final bill, the **automatic invoice,
payment, delivery and estimate messages**, and `AutoReminders`. The server does not copy them,
so nothing is booked or sent twice. When the server's reminder job runs first, it sets
`lastReminderRun` to today and `AutoReminders` skips that day.

**Assistant ("Ask")**

| Method & path | Who | Answer |
|---|---|---|
| GET `/assistant` | signed in | `{ ai }` – whether Claude is set up on the server |
| POST `/assistant/chat` | signed in | `{ messages: [{ role: user \| assistant, text }] }` (last 20 turns, ≤ 4,000 characters each) → `{ reply, used, ai }` |

The assistant only reads what the person's role may see. Without the server key it still answers
common questions (`ai: false`).

---

## 9. Patterns for screens

### List with search and paging

```tsx
export function UsersPage() {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const q = useDebouncedValue(search, 300)          // one request after typing stops
  const { data, isLoading, isFetching, error } = useGetUsersQuery({ q: q || undefined, page, size: 25 })

  useEffect(() => setPage(1), [q])                   // a new search starts at page 1

  if (isLoading) return <TableSkeleton />
  if (error) return <ErrorState message={errorMessage(error)} />
  return (
    <>
      <SearchBox value={search} onChange={setSearch} busy={isFetching} />
      <UserTable rows={data!.items} />
      <Pager page={data!.page} pages={data!.pages} onChange={setPage} />
    </>
  )
}
```

`isLoading` is true only for the first load. `isFetching` is true for every refetch. Show
skeletons for the first and a small spinner for the second.

### Form with server validation

```tsx
const [createUser, { isLoading, error }] = useCreateUserMutation()
const errors = fieldErrors(error)

async function onSubmit(values: CreateUserBody) {
  try {
    await createUser(values).unwrap()
    toast('Account created – an email was sent if it has an email address')
    close()
  } catch {
    /* errors above show next to the fields */
  }
}
```

Validate obvious things in the browser for speed (required, email shape). The server is the
authority: always show its message.

### Dialogs that change one row

```tsx
const [hold, { isLoading }] = useHoldUserMutation()
await hold({ id: user.id, reason }).unwrap()   // the user and every user list refresh by themselves
```

### Receipt upload then save (points 8 and 9)

```tsx
const [upload] = useUploadFileMutation()
const [addExpense] = useAddExpenseMutation()

async function save(form: ExpenseForm, files: File[]) {
  const ids: string[] = []
  for (const f of files) {
    const body = await prepareUpload(f)          // throws UploadRejected with a message for people
    ids.push((await upload(body).unwrap()).id)
  }
  await addExpense({ ...form, attachments: ids }).unwrap()
}
```

Showing a receipt:

```tsx
const token = useAppSelector(selectToken)
<button onClick={() => downloadFile(file.id, token!, file.name)}>Open</button>
```

### Barcode desk (point 7)

```tsx
export function DeliveryDesk({ billNo }: { billNo: string }) {
  const desk = useScanDesk('delivery', billNo)
  return (
    <>
      <input
        autoFocus
        placeholder="Scan"
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          desk.scan(e.currentTarget.value)
          e.currentTarget.value = ''
        }}
      />
      {desk.last && <Banner tone={desk.last.ok ? 'ok' : 'error'}>{desk.last.message}</Banner>}
      <LinesTable lines={desk.lines} onRemove={desk.remove} />
    </>
  )
}
```

USB and Bluetooth scanners type the code and press Enter, so a focused input is all you need.
`desk.lines` is what you save with the delivery, return or receipt.

### Screen cards from one call

Use the screen's read-out route for its cards instead of loading several lists and adding them up in
the browser. The numbers then match the server's to the paisa, and one request replaces many.

```tsx
const { data, isLoading } = useDeliveriesOverviewQuery({ days })   // GET /deliveries/overview
if (isLoading) return <StatsSkeleton />
return (
  <Stats>
    <Stat label="Waiting for delivery" value={fmt(data.waiting.bills)}
          sub={`${fmt(data.waiting.units)} units · ${data.waiting.over3Days} waiting over 3 days`} />
    <Stat label="Returns, last 30 days" value={tk(data.returns30Days.credit)} />
  </Stats>
)
```

Give a read-out query the tags of the data it is made from (for delivery cards: `Invoice`, `Delivery`,
`Return`), so a mutation that invalidates those tags refreshes the cards without a manual `refetch()`.

Hook names here are examples: the real ones come from `npm run gen:api` (see [api-reference.md](api-reference.md)).

### Restore a backup (Settings → Backup)

1. Read the chosen `.json` file and parse it. Refuse anything that is not an object with `v: 1`.
2. **Check first**: POST `/books/restore?dryRun=true` with the file as the body. Show progress: it
   can take up to a minute on a big company.
   - `ok: true` → show "The backup checks out: N records, M figures compared" and ask to confirm.
   - `ok: false` → list `differences` (`check`, `backup`, `restored`) and stop.
3. On confirm: POST `/books/restore?dryRun=false` with the same body.
   - 200 → `{ ok: true }`: everything was replaced. Invalidate **every** tag
     (`api.util.resetApiState()`) and reload the screen you are on.
   - 409 `CONFIRM_REQUIRED` → the file would empty the books or remove more than half of the
     records (`books` = records now, `backup` = records in the file). Show `error` with both numbers
     and ask again ("Replace everything?"); on yes, repeat the request with `&confirm=replace`.
   - 422 `UNPROCESSABLE` → nothing was changed; show `error`, and `report.differences` when present.
4. **Undo**: every real restore first keeps the books as they were. Show "Undo the last restore"
   when GET `/books/restore/last` says `saved: true` (with its `savedAt` and `records`); it calls
   POST `/books/restore/undo`, then resets the cache as in step 3.
5. Never send it with a retry: the app's `baseQuery` doesn't retry writes, and keep it that way.

Only the Superadmin may restore. Sign-ins, roles, files and the audit log are kept; a login linked
to an employee stays linked when that employee is in the backup. Numbers never go backwards after a
restore, so a new bill can't reuse an old number.

### Company logo

```tsx
const [setLogo, { isLoading }] = useSetCompanyLogoMutation()          // POST /company/logo
const onFile = async (f: File) => {
  const small = await shrinkImage(f, 512)                             // keep it under 512 KB
  await setLogo({ type: small.type, data: await toBase64(small) }).unwrap()
}
<img src={company.logoUrl.startsWith('data:') ? company.logoUrl : API_ORIGIN + company.logoUrl} alt="" />
```

### Changes made while the server is away

When a change can't reach the server (offline, or the backend restarting), keep it and send it
again later. This is how nothing is lost and nothing is saved twice:

- Keep each unsent change together with **the `Idempotency-Key` it was first sent with**, per
  signed-in user (the app keeps them in `localStorage`), so they survive a page reload.
- Resend it with **that same key**. If the first attempt did reach the server, the server returns
  the first answer and saves nothing new. It remembers keys for **24 hours**, so resend within a day.
- 409 `IN_PROGRESS`: the first attempt is still running. Wait a moment and send it again with the same key.
- 422 `IDEMPOTENCY_MISMATCH`: that key was used for a different body. The change was edited after
  it failed, so give it a new key.
- Any other 4xx: the server refused the change (for example, the stock is gone). Show the
  `message` and drop it from the queue. Keep the change only on `retryable: true` and on status 0.
- Resend in the order the changes were made. A later change can depend on an earlier one.

### Edit or remove a saved record

```tsx
const { records } = useSession().me          // { edit, delete } from GET /me
{records.edit && <Button onClick={() => open(EditPaymentSheet, p)}>Edit</Button>}
{records.delete && <Button tone="danger" onClick={() => confirmRemove(p)}>Remove</Button>}
```

- The edit sheet sends only the fields the person changed, plus a **"Why?"** field (required, at
  least 3 characters): `PATCH /collections/:id { amount: 4500, reason: 'Typed 45000 by mistake' }`.
- The remove dialog asks "Why?" too, and sends `DELETE /collections/:id?reason=…`. Say what will
  happen: "The payment is removed and the dealer owes Tk 4,500 again."
- After success, invalidate the books tag: dues, the cashbook, P&L and stock all change.
- Show 400, 403 and 409 messages as they are. For example, "Bill SB-1042 has deliveries.
  Remove those first." tells the person what to do next.

### Guarding routes and buttons

```tsx
function RequireAccess({ page, level = 'view', children }: { page: PageId; level?: 'view' | 'edit'; children: ReactNode }) {
  return useCan(page, level) ? children : <NoAccess />
}

{useCan('expenses', 'edit') && <Button onClick={openAdd}>Add expense</Button>}
```

### Load on hover (prefetch)

```tsx
const prefetch = useProductsPrefetch('getProduct')
<Row onMouseEnter={() => prefetch(product.id, { ifOlderThan: 30 })} />
```

### Only re-render for what you use

```tsx
const { name } = useGetCompanyQuery(undefined, { selectFromResult: ({ data }) => ({ name: data?.name ?? '' }) })
```

---

## 10. Adding an endpoint

When the backend gets a new route:

1. **Types** – add the request and response shapes to `types.ts`.
2. **Endpoint** – add it to the matching `endpoints/<area>.api.ts`. For a new area, create a file
   there and export it from `index.ts`.

   ```ts
   getDealers: b.query<Page<Dealer>, DealerListParams | void>({
     query: (params) => ({ url: 'dealers', params: params ?? undefined }),
     providesTags: (r) => listTags('Dealer', r?.items),
   }),
   saveDealer: b.mutation<Dealer, DealerBody>({
     query: (body) => ({ url: 'dealers', method: 'POST', body }),
     invalidatesTags: [{ type: 'Dealer', id: 'LIST' }],
   }),
   ```

3. **Tag** – a new kind of data needs its name added to `TAGS` in `api.ts`.
4. **Export the hooks** at the bottom of the file and use them in the screen.

Tag rules:
- Queries **provide** tags; mutations **invalidate** them.
- A list provides one tag per row plus `{ type, id: 'LIST' }`.
- A change to one row invalidates that row's tag and the `LIST` tag.
- A mutation whose answer *is* the new record can write it into the cache with
  `upsertQueryData` / `updateQueryData` instead of refetching. See `updateProduct` and `adjustStock`.

---

## 11. Rules and checklist

Rules:
- Import from `@/core/backend` only. No `fetch`, no axios, no token handling in screens.
- No server data in `useState` or in other Redux slices. The RTK Query cache is the single source;
  derive from it with `selectFromResult` or `useMemo`.
- Show the server's `message`. Don't invent your own text for refusals.
- Never store passwords, and never log tokens or `Authorization` headers.
- Business days are strings (`'YYYY-MM-DD'`). Don't pass them through `new Date()`.
- Base UI on `useCan` / `useCanSee`, never on role names.

Routes the app depends on; the backend keeps these stable (changing one is a breaking change for both sides):
- POST `/invoices/:id/approve` `{ date, note? }`, POST `/invoices/:id/decline` `{ reason }`, and the bill body
  fields `submit`, `officeCosts`, `officeNote` (Bill approval).
- DELETE `/dealers/:id`, `/suppliers/:id`, `/invoices/:id` (draft, pending, declined): the delete block on the
  edit sheets. A refusal (400/409) comes with a message to show as it is.
- POST `/account-heads/:id/archive` `{ archived }`.
- POST `/courier/balance` `{ provider? }` → `{ balance }` (a number).
- POST `/parcels/:id/refresh` → `{ status, changed }`; 404 when the parcel is unknown, after which
  the app falls back to POST `/courier/status`.
- POST `/messages/reminders?dryRun=true|false` → `{ dryRun, channels, reminderDays, lastRun,
  items[{ dealerId, name, phone, due, status, ref, text }], sent, failed }`.
- GET `/emails?size=20`, POST `/emails/test` `{ to? }`, POST `/emails/:id/retry` (Company → Email).
- POST `/admins`, the `/users/*` routes and the `/me/*` routes (Admins, People, My account).
- The 24-hour `Idempotency-Key` memory (see "Changes made while the server is away").

Before opening a pull request:
- [ ] First-load state (`isLoading`), refetch state (`isFetching`), empty state and error state are all handled.
- [ ] Buttons for changes are hidden or disabled without `edit` access.
- [ ] Submit buttons are disabled while the mutation `isLoading` (no double submits).
- [ ] Field errors from `fieldErrors(error)` show next to the inputs.
- [ ] Cost and profit fields are treated as optional.
- [ ] Search inputs use `useDebouncedValue`.
- [ ] No manual `refetch()` after a mutation – tags handle it.

---

## 12. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Every call fails with status 0 | Backend not running, or wrong `VITE_API_URL` | Start `exin-be`; check `.env`; restart `npm run dev` after changing it |
| Browser console: "blocked by CORS policy" | The app's address is not in the backend's `CORS_ORIGINS` | Add it to `exin-be/.env` and restart the backend |
| Signed out right after signing in | The backend restarted with a different database, or the account was put on hold | Sign in again; check the account in Users |
| A list doesn't refresh after a change | The mutation doesn't invalidate that list's tag | Add the tag to `invalidatesTags` |
| First request of the day is slow (a few seconds) | The Neon database was asleep | Normal; reads retry automatically |
| Saves take 1–3 s on a developer machine | The database is in us-east-2 and every save makes about 7 round trips across the world (~270 ms each) | Expected in development. A server in the same region as the database answers in tens of milliseconds. Keep the screen responsive: disable the button and show progress |
| A change made while the backend restarted is gone | It was kept only in memory | Queue unsent changes with their original key (see "Changes made while the server is away") |
| No Edit / Remove on a saved payment for an admin | The Superadmin hasn't given that admin the right | Superadmin → Admins → PUT `/admins/:id/grants`; the admin's next `GET /me` shows `records` |
| 403 "Only the Superadmin can change a saved record…" | The same | As above |
| `GET /jobs` shows every job `enabled: false` | `JOBS_ENABLED` is not set on that server | Expected in development; production sets it |
| `cost` is undefined | The role may not see costs | Expected – treat it as optional |
| 403 "Your role is view-only here." | Missing `edit` on that screen | Hide the button with `useCan(page, 'edit')` |
| GET `employees/overview` gives 400 "Not a valid id" | It matches `employees/:id` | Use `GET /people/overview` |
| Logo doesn't show | `logoUrl` is a path on the API, not the app | Prefix it with the API origin (`VITE_API_URL` without `/api/v1`) |
| Restore answers 413 | The file is over 30 MB | Ask the backend team to raise `RESTORE_BODY_LIMIT` |
| Restore answers 504 | It ran over 200 s | Nothing is half-saved: it is one transaction. Try the dry run first to see the time |
| Cards differ from a list you added up yourself | The list was one page, or included sample rows | Use the read-out route; it counts every row and leaves out samples |

Every error shown to people should keep its `requestId` reachable (a "details" toggle or a copy
button). With it, the backend team finds the exact request in the logs.
