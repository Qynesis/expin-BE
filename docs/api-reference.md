# exin-be API reference

**Generated** by `exin-app/scripts/gen-api.ts` from exin-be's controllers, services and zod DTOs – do not edit by hand;
run `npm run gen:api` in exin-app after any backend change. 385 routes in 31 areas.

All paths are under `/api/v1`. Send `Authorization: Bearer <token>` except on *public* routes, and an
`Idempotency-Key` on every change. Answers: money and quantities are numbers, business days `YYYY-MM-DD`,
moments ISO timestamps; lists are `{ items, page, size, total, pages }`. Errors are
`{ error, code, requestId, retryable?, field?, fields?, issues? }` – see the frontend guide, "Errors".

**Who**: *public* – no sign-in · *signed in* – anyone signed in · *admin* – Admin or Superadmin ·
*Superadmin* · or screen and level, e.g. `expenses: edit` (any of the listed screens is enough).
Figures a role may not see (costs, profit, pay) are left out of answers.

**In the app**: "Hook" is the RTK Query hook (`src/core/backend/endpoints/`); every route has one.
"Screen" is ✓ when a screen of the app calls it (directly, or as an action through src/core/books/commands.ts) – 222 of 385 routes today. The rest are ready to
use from code but have no form or button yet.

## Contents
- [Sign-in and your own account](#auth) – 8
- [Forgot password](#password) – 3
- [Users and admins](#users) – 12
- [Roles and permissions](#roles) – 5
- [Company](#company) – 5
- [Settings: custom fields, account heads, courier, messaging](#settings) – 11
- [Files and receipts](#files) – 7
- [Products, categories and stock](#products) – 14
- [Barcodes and scanning](#barcode) – 4
- [Suppliers, purchases and warehouses](#purchasing) – 21
- [Factories, orders and production](#factory) – 23
- [Imports, exports and customs](#trade) – 21
- [Dealers, bills, delivery and returns](#sales) – 33
- [Transport, courier and messages](#logistics) – 20
- [Employees, attendance, leave, payroll and reports](#people) – 38
- [Expenses](#expenses) – 12
- [Cashbook, tax, fixed assets, investors and reports](#finance) – 43
- [Email log](#email) – 3
- [Health and status](#health) – 3
- [assistant](#assistant) – 2
- [audit-log](#audit-log) – 2
- [books](#books) – 6
- [corrections](#corrections) – 19
- [home](#home) – 1
- [hooks](#hooks) – 3
- [insights](#insights) – 10
- [integrations](#integrations) – 14
- [jobs](#jobs) – 2
- [notifications](#notifications) – 5
- [samples](#samples) – 4
- [views](#views) – 31


---

## Sign-in and your own account {#auth}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| POST | `/login` | Your account is on hold. Contact your admin. | `useLoginMutation` | ✓ | { login: email or phone, password } → { token, user } |
| POST | `/logout` | signed in | `useLogoutMutation` | ✓ |  |
| POST | `/logout-others` | signed in | `useLogoutOthersMutation` | ✓ | sign out on every other device |
| GET | `/me` | Your login is not linked to an employee. Ask an admin to link it. | `useMeQuery` | ✓ | who am I + every screen's access level |
| PATCH | `/me` | Superadmin | `useUpdateOwnProfileMutation` | ✓ | { name?, email?, phone? }   the Superadmin's own profile |
| POST | `/me/password` | signed in | `useChangeOwnPasswordMutation` | ✓ | { current, next } |
| GET | `/me/sessions` | signed in | `useMeSessionsQuery` | ✓ |  |
| DELETE | `/me/sessions/:id` | signed in | `useMeEndSessionMutation` | ✓ |  |

#### POST `/login`

Body (`LoginBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `login` | string | yes | min 3 chars, max 254 chars |
| `password` | string | yes | min 1 chars, max 128 chars |

#### PATCH `/me`

Body (`UpdateOwnProfileBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string |  | min 1 chars, max 200 chars |
| `email` | null or string |  |  |
| `phone` | null or string |  |  |
| `employeeId` | null or id |  |  |

#### POST `/me/password`

Body (`ChangeOwnPasswordBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `current` | string | yes | min 1 chars, max 128 chars |
| `next` | string | yes | min 8 chars, max 128 chars |

---

## Forgot password {#password}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| POST | `/password/forgot` | public | `useForgotPasswordMutation` | ✓ | { login }                   → { ok, message, expiresInMinutes } |
| POST | `/password/reset` | public | `useResetPasswordMutation` | ✓ | { login, code, password }   → { ok, message } |
| POST | `/password/verify-code` | public | `useVerifyResetCodeMutation` |  | { login, code }             → { ok }      (optional "next" step) |

#### POST `/password/forgot`

Body (`ForgotPasswordBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `login` | string | yes | min 3 chars, max 254 chars |

#### POST `/password/reset`

Body (`ResetPasswordBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `login` | string | yes | min 3 chars, max 254 chars |
| `code` | string | yes |  |
| `password` | string | yes | min 8 chars, max 128 chars |

#### POST `/password/verify-code`

Body (`VerifyCodeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `login` | string | yes | min 3 chars, max 254 chars |
| `code` | string | yes |  |

---

## Users and admins {#users}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/admins` | Superadmin | `useGetAdminsQuery` | ✓ | every admin: status, hold reason, last sign-in, who created them |
| POST | `/admins` | Superadmin | `useCreateAdminMutation` | ✓ | { name, email?, phone?, password }  a new admin |
| PUT | `/admins/:id/grants` | Superadmin | `useAdminsGrantsMutation` |  | { grants: ['records.edit', 'records.delete', 'subInvoices.approve'] }  rights over saved records |
| GET | `/users` | admin | `useGetUsersQuery` | ✓ | ?page&size&q&status&roleId |
| POST | `/users` | Superadmin | `useCreateUserMutation` | ✓ | Superadmin  { name, email?, phone?, password, roleId, employeeId? } |
| DELETE | `/users/:id` | Superadmin | `useDeleteUserMutation` | ✓ | Superadmin |
| GET | `/users/:id` | admin | `useGetUserQuery` | ✓ |  |
| PATCH | `/users/:id` | Superadmin | `useUpdateUserMutation` | ✓ | Superadmin  { name?, email?, phone?, roleId?, employeeId? } |
| POST | `/users/:id/hold` | admin | `useHoldUserMutation` | ✓ | { reason }      restrict the account |
| POST | `/users/:id/password` | admin | `useSetUserPasswordMutation` | ✓ | { password }    set a new password for them |
| POST | `/users/:id/release` | admin | `useReleaseUserMutation` | ✓ | lift the hold |
| POST | `/users/:id/unlock` | admin | `useUnlockUserMutation` | ✓ | clear a wrong-password lockout |

#### GET `/admins`

Query (`UserListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `status` | `active` \| `on_hold` |  |  |
| `roleId` | id |  |  |

#### POST `/admins`

Superadmin only. Supply email or phone or both. The server assigns the Admin role.

Body (`CreateAdminBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `email` | string |  |  |
| `phone` | string |  |  |
| `password` | string | yes | min 8 chars, max 128 chars |

#### PUT `/admins/:id/grants`

Body (`GrantsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `grants` | `records.edit` \| `records.delete` \| `subInvoices.approve`[] | yes |  |

#### GET `/users`

Query (`UserListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `status` | `active` \| `on_hold` |  |  |
| `roleId` | id |  |  |

#### POST `/users`

Superadmin only. Supply email or phone or both. Use the role UUID from GET or POST `/roles` as `roleId`. HTTP 201 returns the created user.

Body (`CreateUserBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `email` | string |  |  |
| `phone` | string |  |  |
| `password` | string | yes | min 8 chars, max 128 chars |
| `roleId` | id | yes |  |
| `employeeId` | id |  |  |

#### PATCH `/users/:id`

Body (`UpdateUserBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string |  | min 1 chars, max 200 chars |
| `email` | null or string |  |  |
| `phone` | null or string |  |  |
| `roleId` | id |  |  |
| `employeeId` | null or id |  |  |

#### POST `/users/:id/hold`

Body (`HoldBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### POST `/users/:id/password`

Body (`SetPasswordBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `password` | string | yes | min 8 chars, max 128 chars |

---

## Roles and permissions {#roles}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/roles` | admin | `useGetRolesQuery` | ✓ | every role with its screens, cost/profit visibility and user count |
| POST | `/roles` | Superadmin | `useCreateRoleMutation` | ✓ | Superadmin  { name, perms: { page: 'none'\|'view'\|'edit' }, see: { cost?, profit? } } |
| DELETE | `/roles/:id` | Superadmin | `useDeleteRoleMutation` | ✓ | Superadmin |
| PATCH | `/roles/:id` | Superadmin | `useUpdateRoleMutation` | ✓ | Superadmin |
| GET | `/roles/pages` | admin | `useGetRolePagesQuery` | ✓ | the screens a role can be given |

#### POST `/roles`

Superadmin only. Use permission keys from GET `/roles/pages` with values `none`, `view` or `edit`. HTTP 201 returns `{ id, key, name }`.

Body (`RoleBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `perms` | map |  | default {} |
| `see` | object |  | default {} |
| `see.cost` | boolean |  |  |
| `see.profit` | boolean |  |  |

#### PATCH `/roles/:id`

Body (`UpdateRoleBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string |  | min 1 chars, max 200 chars |
| `perms` | map |  | default {} |
| `see` | object |  | default {} |
| `see.cost` | boolean |  |  |
| `see.profit` | boolean |  |  |

---

## Company {#company}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/company` | employees: view | `useGetCompanyQuery` | ✓ | the company profile (anyone signed in) |
| PATCH | `/company` | admin | `useUpdateCompanyMutation` | ✓ | admins only |
| DELETE | `/company/logo` | admin | `useCompanyRemoveLogoMutation` |  | admins: back to no logo |
| POST | `/company/logo` | admin | `useCompanySetLogoMutation` |  | admins: { type: image/png\|jpeg\|webp, data: base64 } (≤ 512 KB) → profile |
| GET | `/company/logo/:id` | public | `useCompanyLogoQuery` |  | public: the picture (cached; the id changes on every upload) |

#### PATCH `/company`

Body (`UpdateCompanyBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string |  | min 1 chars, max 200 chars |
| `tagline` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars |
| `address` | string |  | max 500 chars |
| `invoicePrefix` | string |  | max 12 chars |
| `invoiceNote` | string |  | max 1000 chars |
| `businessTypes` | `general` \| `garments` \| `food` \| `machinery` \| `electronics` \| `toys` \| `medical`[] |  |  |

#### POST `/company/logo`

Body (`LogoBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string |  | max 255 chars |
| `type` | `image/png` \| `image/jpeg` \| `image/webp` | yes |  |
| `data` | string | yes | min 4 chars |

---

## Settings: custom fields, account heads, courier, messaging {#settings}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/account-heads` | expenses or cashbook or accounts: view | `useAccountHeadsQuery` |  |  |
| POST | `/account-heads` | expenses or accounts: edit | `useAccountHeadsCreateHeadMutation` |  |  |
| PUT | `/account-heads/:id` | expenses or accounts: edit | `useAccountHeadsUpdateHeadMutation` | ✓ |  |
| POST | `/account-heads/:id/archive` | expenses or accounts: edit | `useAccountHeadsArchiveHeadMutation` | ✓ | { archived } |
| GET | `/courier/settings` | courier or sell or deliveries: view | `useCourierQuery` |  |  |
| PUT | `/courier/settings` | admin | `useCourierSaveCourierMutation` | ✓ |  |
| GET | `/fields` | signed in | `useFieldsQuery` |  |  |
| POST | `/fields` | admin | `useFieldsAddFieldMutation` | ✓ |  |
| DELETE | `/fields/:id` | admin | `useFieldsRemoveFieldMutation` | ✓ |  |
| GET | `/messages/settings` | messages or sell or dealers: view | `useMessagesMessagingQuery` |  |  |
| PUT | `/messages/settings` | admin | `useMessagesSaveMessagingMutation` | ✓ |  |

#### GET `/account-heads`

Query (`HeadListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `group` | `expense` \| `income` |  |  |
| `archived` | boolean |  |  |

#### POST `/account-heads`

Body (`AccountHeadBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 60 chars |
| `code` | string |  | max 20 chars, default "" |
| `group` | `expense` \| `income` |  | default "expense" |
| `note` | string |  | max 2000 chars, default "" |
| `salesCost` | boolean |  | default false |

#### PUT `/account-heads/:id`

Body (`AccountHeadBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 60 chars |
| `code` | string |  | max 20 chars, default "" |
| `group` | `expense` \| `income` |  | default "expense" |
| `note` | string |  | max 2000 chars, default "" |
| `salesCost` | boolean |  | default false |

#### POST `/account-heads/:id/archive`

Body (`ArchiveBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `archived` | boolean | yes |  |

#### PUT `/courier/settings`

Body (`CourierSettingsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` | yes |  |
| `autoBook` | boolean |  | default false |
| `enabled` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo`[] |  |  |
| `testMode` | boolean |  | default false |

#### GET `/fields`

Query (`FieldListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `entity` | `product` \| `supplier` \| `dealer` \| `shipment` \| `factoryOrder` |  |  |

#### POST `/fields`

Body (`FieldBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `entity` | `product` \| `supplier` \| `dealer` \| `shipment` \| `factoryOrder` | yes |  |
| `label` | string | yes | min 1 chars, max 200 chars |
| `type` | `text` \| `number` \| `date` \| `select` |  | default "text" |
| `options` | string[] |  | default [] |

#### PUT `/messages/settings`

Body (`MessagingSettingsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `whatsapp` | `off` \| `link` \| `cloud` |  | default "link" |
| `sms` | `off` \| `gateway` |  | default "off" |
| `auto` | map |  | default {} |
| `reminderDays` | integer |  | ≥ 0, ≤ 365, default 7 |
| `templates` | map |  | default {} |
| `testMode` | boolean |  | default false |

---

## Files and receipts {#files}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| POST | `/attachments/attach` | Your role cannot change this payment. | `useAttachFileMutation` | ✓ | { target, id, file } |
| POST | `/attachments/detach` | Your role cannot change this payment. | `useDetachFileMutation` | ✓ | { target, id, file }   the stored file is kept for the audit trail |
| DELETE | `/files` | Your role is view-only. | `useDeleteFileMutation` |  | only while not on a saved payment |
| GET | `/files` | signed in | `useFilesGetInlineQuery` |  | → { name, type, data }      (the app's current call) |
| POST | `/files` | Your role is view-only. | `useUploadFileMutation` |  | { name, type, data: base64 } → { id, name, type, size }   (≤ 3 MB) |
| GET | `/files/:id/download` | signed in | `useFilesDownloadQuery` |  | the bytes, as a download |
| GET | `/files/:id/link` | signed in | `useGetFileLinkQuery` |  | → { url } a 5-minute Cloudinary link (null on local storage) |

#### POST `/attachments/attach`

Body (`AttachBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `target` | `collection` \| `supplierPayment` \| `factoryPayment` \| `expense` \| `advance` \| `investorTxn` \| `transfer` \| `taxPayment` \| `expenseEntry` | yes |  |
| `id` | id | yes |  |
| `file` | string | yes |  |

#### POST `/attachments/detach`

Body (`AttachBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `target` | `collection` \| `supplierPayment` \| `factoryPayment` \| `expense` \| `advance` \| `investorTxn` \| `transfer` \| `taxPayment` \| `expenseEntry` | yes |  |
| `id` | id | yes |  |
| `file` | string | yes |  |

#### POST `/files`

Body (`UploadBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 255 chars |
| `type` | `image/jpeg` \| `image/png` \| `image/webp` \| `image/gif` \| `application/pdf` | yes |  |
| `data` | string | yes | min 4 chars |

---

## Products, categories and stock {#products}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/categories` | products or raw-materials: view | `useGetCategoriesQuery` | ✓ |  |
| POST | `/categories` | products or raw-materials: edit | `useCreateCategoryMutation` | ✓ | { name, parentId? } |
| DELETE | `/categories/:id` | products or raw-materials: edit | `useCategoriesRemoveMutation` | ✓ | only when it has no products and no sub categories |
| PATCH | `/categories/:id` | products or raw-materials: edit | `useCategoriesUpdateMutation` | ✓ | { name, parentId? }   rename or move |
| GET | `/products` | products or raw-materials (by kind): view | `useGetProductsQuery` | ✓ | ?page&size&q&kind&categoryId&archived&lowStock |
| POST | `/products` | products or raw-materials (by kind): edit | `useCreateProductMutation` | ✓ |  |
| DELETE | `/products/:id` | products or raw-materials (by kind): edit | `useProductsRemoveMutation` | ✓ | only a product never used in any record |
| GET | `/products/:id` | products or raw-materials (by kind): view | `useGetProductQuery` |  |  |
| PATCH | `/products/:id` | products or raw-materials (by kind): edit | `useUpdateProductMutation` | ✓ |  |
| POST | `/products/:id/archive` | products or raw-materials (by kind): edit | `useArchiveProductMutation` | ✓ | and /restore |
| POST | `/products/:id/restore` | products or raw-materials (by kind): edit | `useRestoreProductMutation` | ✓ |  |
| GET | `/products/:id/stock-moves` | products or raw-materials (by kind): view | `useGetStockMovesQuery` |  | stock history |
| POST | `/stock/adjust` | products or raw-materials (by kind): edit | `useAdjustStockMutation` | ✓ | { productId, qty (±), reason, note, date } |
| GET | `/stock/check` | You do not have access to this screen. | `useStockStockCheckQuery` |  |  |

#### POST `/categories`

Body (`CategoryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `parentId` | null or id |  |  |

#### PATCH `/categories/:id`

Body (`CategoryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `parentId` | null or id |  |  |

#### GET `/products`

Query (`ProductListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `kind` | `finished` \| `raw` \| `packaging` \| `gift` |  |  |
| `categoryId` | id |  |  |
| `archived` | `true` \| `false` |  |  |
| `lowStock` | `true` \| `false` |  |  |

#### POST `/products`

Body (`ProductBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `code` | string |  | max 40 chars, default "" |
| `name` | string | yes | min 1 chars, max 200 chars |
| `categoryId` | null or id |  |  |
| `kind` | `finished` \| `raw` \| `packaging` \| `gift` |  | default "finished" |
| `unit` | string | yes | min 1 chars, max 20 chars |
| `pack` | string |  | max 60 chars, default "" |
| `cost` | number |  |  |
| `price` | number |  | default 0 |
| `lowAt` | number |  | default 0 |
| `sources` | `supplier` \| `import` \| `factory` \| `workshop`[] |  | default [] |
| `barcode` | null or string |  |  |
| `perCarton` | null or number |  |  |
| `custom` | map |  | default {} |
| `recipe` | object[] |  |  |
| `recipe[].productId` | id | yes |  |
| `recipe[].qty` | number | yes |  |
| `supplierIds` | id[] |  |  |
| `openingStock` | number |  |  |

#### PATCH `/products/:id`

Body (`UpdateProductBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `code` | string |  | max 40 chars, default "" |
| `name` | string |  | min 1 chars, max 200 chars |
| `categoryId` | null or id |  |  |
| `kind` | `finished` \| `raw` \| `packaging` \| `gift` |  | default "finished" |
| `unit` | string |  | min 1 chars, max 20 chars |
| `pack` | string |  | max 60 chars, default "" |
| `cost` | number |  |  |
| `price` | number |  | default 0 |
| `lowAt` | number |  | default 0 |
| `sources` | `supplier` \| `import` \| `factory` \| `workshop`[] |  | default [] |
| `barcode` | null or string |  |  |
| `perCarton` | null or number |  |  |
| `custom` | map |  | default {} |
| `recipe` | object[] |  |  |
| `recipe[].productId` | id | yes |  |
| `recipe[].qty` | number | yes |  |
| `supplierIds` | id[] |  |  |

#### POST `/stock/adjust`

Body (`AdjustStockBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `reason` | string | yes | min 2 chars, max 200 chars |
| `note` | string |  | max 2000 chars, default "" |
| `date` | date | yes |  |

---

## Barcodes and scanning {#barcode}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| POST | `/barcodes/labels` | You do not have access to this screen. | `useLabelsMutation` |  | { productIds, kind: unit \| carton } → what to print |
| POST | `/barcodes/new` | Your role cannot change products. | `useNewBarcodeMutation` | ✓ | → { barcode }   the next in-house EAN-13 |
| POST | `/scan` | Your role cannot scan at this desk. | `useScanMutation` | ✓ | { mode, text, ref?, counted? } → { ok, message, product, qty, carton, left } |
| GET | `/scans` | You do not have access to this screen. | `useGetScansQuery` | ✓ | the scan log ?mode&ref |

#### POST `/barcodes/labels`

Body (`LabelsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `productIds` | id[] | yes |  |
| `kind` | `unit` \| `carton` |  | default "unit" |

#### POST `/scan`

Body (`ScanBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `mode` | `lookup` \| `factory_receive` \| `purchase_receive` \| `delivery` \| `return_in` \| `stock_count` | yes |  |
| `text` | string | yes | min 1 chars, max 128 chars |
| `ref` | string |  | max 64 chars, default "" |
| `counted` | map |  | default {} |
| `siteId` | id |  |  |

#### GET `/scans`

Query (`ScanLogQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 50 |
| `mode` | `lookup` \| `factory_receive` \| `purchase_receive` \| `delivery` \| `return_in` \| `stock_count` |  |  |
| `ref` | string |  | max 64 chars |

---

## Suppliers, purchases and warehouses {#purchasing}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/purchases` | suppliers or warehouse: view | `useGetPurchasesQuery` | ✓ | ?supplierId&productId&pending&from&to&q&page&size |
| POST | `/purchases` | suppliers: edit | `usePurchasesCreateMutation` | ✓ | { supplierId, billNo, date, productId, qty, rate?, terms, tax?, paid, method, |
| DELETE | `/purchases/:id` | suppliers: edit | `usePurchasesCancelMutation` | ✓ | cancel: only while waiting and unpaid |
| POST | `/purchases/:id/receive` | Only an admin or someone with Warehouse edit access can receive goods. | `usePurchasesReceiveMutation` | ✓ | warehouse edit or admin: { date, siteId?, short?, note } |
| GET | `/stock-transfers` | warehouse or products: view | `useStockTransfersQuery` |  | ?siteId&from&to&page&size |
| POST | `/stock-transfers` | warehouse: edit | `useStockTransfersTransferMutation` | ✓ | { date, fromId, toId, lines: [{ productId, qty }], note } |
| DELETE | `/stock-transfers/:id` | warehouse: edit | `useStockTransfersCancelMutation` | ✓ | undo, while the goods are still at the destination |
| GET | `/supplier-payments` | suppliers or cashbook: view | `useGetSupplierPaymentsQuery` | ✓ | ?supplierId&from&to&page&size   (+ totalAmount) |
| POST | `/supplier-payments` | suppliers or cashbook: edit | `useSupplierPaymentsPayMutation` | ✓ | { supplierId, purchaseId?, date, amount, method, note, attachments? } |
| GET | `/suppliers` | suppliers or warehouse or imports: view | `useGetSuppliersQuery` | ✓ | ?page&size&q&withDue=true   (withDue adds purchased, paid, due) |
| POST | `/suppliers` | suppliers: edit | `useSuppliersCreateMutation` | ✓ | PartyDetails |
| DELETE | `/suppliers/:id` | suppliers: edit | `useSuppliersRemoveMutation` |  | only without bills or payments |
| GET | `/suppliers/:id` | suppliers or warehouse or imports: view | `useSuppliersGetQuery` |  | details + ledger: bills with paid/due, payments, purchases |
| PUT | `/suppliers/:id` | suppliers: edit | `useSuppliersUpdateMutation` | ✓ | replaces the whole record |
| GET | `/suppliers/:id/items` | suppliers or warehouse: view | `useSuppliersItemsQuery` |  | per item: bills, qty, last/avg/min/max price |
| GET | `/warehouse/stock` | warehouse or products: view | `useGetSiteStockQuery` | ✓ | ?siteId&supplierId&q&page&size   per item: stock in every site |
| GET | `/warehouse/to-receive` | warehouse or suppliers: view | `useGetToReceiveQuery` | ✓ | bills waiting for check-in, soonest expected first |
| GET | `/warehouses` | warehouse or products or suppliers or imports: view | `useGetWarehousesQuery` | ✓ | sites, main first, with items/units (+ value with "see costs") |
| POST | `/warehouses` | warehouse: edit | `useWarehousesCreateMutation` | ✓ | { name, address…, main?, code? (admin) } |
| DELETE | `/warehouses/:id` | warehouse: edit | `useWarehousesRemoveMutation` | ✓ | refused while it holds stock (not the main one) |
| PUT | `/warehouses/:id` | warehouse: edit | `useWarehousesUpdateMutation` |  |  |

#### GET `/purchases`

Query (`PurchaseListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `supplierId` | id |  |  |
| `productId` | id |  |  |
| `pending` | `true` \| `false` |  |  |

#### POST `/purchases`

Body (`PurchaseBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `supplierId` | id | yes |  |
| `billNo` | string |  | max 60 chars, default "" |
| `date` | date | yes |  |
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `rate` | number |  |  |
| `terms` | `credit` \| `cash` |  | default "credit" |
| `tax` | number |  |  |
| `paid` | number |  | default 0 |
| `method` | string |  | max 40 chars, default "Cash" |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |
| `siteId` | id |  |  |
| `pending` | boolean |  | default true |
| `expected` | date |  |  |

#### POST `/purchases/:id/receive`

Body (`ConfirmPurchaseBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `siteId` | id |  |  |
| `short` | number |  | default 0 |
| `note` | string |  | max 500 chars, default "" |

#### GET `/stock-transfers`

Query (`PurchasingTransferListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `siteId` | id |  |  |

#### POST `/stock-transfers`

Body (`PurchasingTransferBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `fromId` | id | yes |  |
| `toId` | id | yes |  |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `note` | string |  | max 500 chars, default "" |

#### GET `/supplier-payments`

Query (`PaymentListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `supplierId` | id |  |  |

#### POST `/supplier-payments`

Body (`SupplierPaymentBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `supplierId` | id | yes |  |
| `purchaseId` | id |  |  |
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `note` | string |  | max 2000 chars, default "" |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### GET `/suppliers`

Query (`SupplierListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `withDue` | `true` \| `false` |  |  |

#### POST `/suppliers`

Body (`SupplierBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `contact` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `goods` | string |  | max 500 chars, default "" |
| `terms` | `credit` \| `cash` |  | default "credit" |
| `days` | integer |  | ≥ 0, ≤ 365, default 0 |
| `opening` | number |  | default 0 |
| `custom` | map |  | default {} |
| `altPhone` | string |  | max 40 chars |
| `email` | string |  | max 200 chars |
| `website` | string |  | max 200 chars |
| `area` | string |  | max 100 chars |
| `city` | string |  | max 100 chars |
| `district` | string |  | max 100 chars |
| `country` | string |  | max 100 chars |
| `postCode` | string |  | max 20 chars |
| `tradeLicense` | string |  | max 100 chars |
| `taxNo` | string |  | max 100 chars |
| `bank` | string |  | max 300 chars |
| `note` | string |  | max 2000 chars |

#### PUT `/suppliers/:id`

Body (`SupplierBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `contact` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `goods` | string |  | max 500 chars, default "" |
| `terms` | `credit` \| `cash` |  | default "credit" |
| `days` | integer |  | ≥ 0, ≤ 365, default 0 |
| `opening` | number |  | default 0 |
| `custom` | map |  | default {} |
| `altPhone` | string |  | max 40 chars |
| `email` | string |  | max 200 chars |
| `website` | string |  | max 200 chars |
| `area` | string |  | max 100 chars |
| `city` | string |  | max 100 chars |
| `district` | string |  | max 100 chars |
| `country` | string |  | max 100 chars |
| `postCode` | string |  | max 20 chars |
| `tradeLicense` | string |  | max 100 chars |
| `taxNo` | string |  | max 100 chars |
| `bank` | string |  | max 300 chars |
| `note` | string |  | max 2000 chars |

#### GET `/warehouse/stock`

Query (`StockQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `siteId` | id |  |  |
| `supplierId` | id |  |  |

#### GET `/warehouse/to-receive`

Query (`PurchaseListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `supplierId` | id |  |  |
| `productId` | id |  |  |
| `pending` | `true` \| `false` |  |  |

#### POST `/warehouses`

Body (`SiteBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `address` | string |  | max 500 chars, default "" |
| `area` | string |  | max 100 chars, default "" |
| `city` | string |  | max 100 chars, default "" |
| `manager` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `capacity` | string |  | max 100 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `main` | boolean |  | default false |
| `code` | string |  |  |

#### PUT `/warehouses/:id`

Body (`SiteBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `address` | string |  | max 500 chars, default "" |
| `area` | string |  | max 100 chars, default "" |
| `city` | string |  | max 100 chars, default "" |
| `manager` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `capacity` | string |  | max 100 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `main` | boolean |  | default false |
| `code` | string |  |  |

---

## Factories, orders and production {#factory}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/factories` | factory-orders or warehouse or products: view | `useGetFactoriesQuery` | ✓ | ?archived&withTotals&q   (orders, open, pending, billed, paid, balance) |
| POST | `/factories` | factory-orders: edit | `useFactoriesCreateFactoryMutation` | ✓ | · PUT /api/v1/factories/:id · POST /api/v1/factories/:id/archive · /restore |
| GET | `/factories/:id` | factory-orders or warehouse or products: view | `useFactoriesFactoryQuery` |  | + its last 100 orders |
| PUT | `/factories/:id` | factory-orders: edit | `useFactoriesUpdateFactoryMutation` |  |  |
| POST | `/factories/:id/archive` | factory-orders: edit | `useFactoriesArchiveMutation` | ✓ |  |
| POST | `/factories/:id/restore` | factory-orders: edit | `useFactoriesRestoreMutation` |  |  |
| GET | `/factory-estimates` | factory-orders: view | `useFactoryEstimatesQuery` |  | ?status&factoryId&from&to |
| POST | `/factory-estimates` | factory-orders: edit | `useFactoryEstimatesCreateEstimateMutation` | ✓ | · PUT /:id · DELETE /:id |
| DELETE | `/factory-estimates/:id` | factory-orders: edit | `useFactoryEstimatesRemoveEstimateMutation` | ✓ |  |
| PUT | `/factory-estimates/:id` | factory-orders: edit | `useFactoryEstimatesUpdateEstimateMutation` |  |  |
| POST | `/factory-estimates/:id/status` | factory-orders: edit | `useFactoryEstimatesEstimateStatusMutation` | ✓ | { status, date, answer?, rate?, qty? } |
| GET | `/factory-orders` | factory-orders or warehouse: view | `useGetFactoryOrdersQuery` | ✓ | ?factoryId&productId&open&from&to&q |
| POST | `/factory-orders` | factory-orders: edit | `useFactoryOrdersPlaceMutation` | ✓ | FO-n (materials leave stock; advance = first payment) |
| DELETE | `/factory-orders/:id` | factory-orders: edit | `useFactoryOrdersRemoveOrderMutation` | ✓ |  |
| POST | `/factory-orders/:id/amend` | factory-orders: edit | `useFactoryOrdersAmendMutation` | ✓ | { qty, rate, date, reason } |
| POST | `/factory-orders/:id/bills` | factory-orders: edit | `useFactoryOrdersBillMutation` | ✓ | { date, billNo, amount, receiptId? } |
| POST | `/factory-orders/:id/payments` | factory-orders or cashbook: edit | `useFactoryOrdersPayMutation` | ✓ | { date, amount, method, note, attachments? } |
| POST | `/factory-orders/:id/receive` | Only an admin or someone with Warehouse edit access can receive goods. | `useFactoryOrdersReceiveMutation` | ✓ | warehouse edit or admin: { date, challan, qty, damaged, note, freight, freightInCost, method, siteId? } |
| POST | `/factory-orders/:id/settle` | factory-orders: edit | `useFactoryOrdersSettleMutation` | ✓ | { date, productId, qty, kind: returned \| wasted, note } |
| GET | `/factory-orders/:idOrNo` | factory-orders or warehouse: view | `useFactoryOrdersOrderQuery` |  | with receipts, bills, payments, amendments, settlements and calc |
| GET | `/productions` | products or raw-materials: view | `useProductionsQuery` |  | · POST /api/v1/productions   workshop production (products edit) |
| POST | `/productions` | products or raw-materials: edit | `useProductionsProduceMutation` | ✓ |  |
| GET | `/products/:id/at-factory` | factory-orders or products or raw-materials or warehouse: view | `useProductsAtFactoryQuery` |  | still due from factories + our material lying there |

#### GET `/factories`

Query (`FactoryListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `archived` | `true` \| `false` |  |  |
| `withTotals` | `true` \| `false` |  |  |

#### POST `/factories`

Body (`FactoryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `contact` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `makes` | string |  | max 500 chars, default "" |
| `altPhone` | string |  | max 40 chars |
| `email` | string |  | max 200 chars |
| `website` | string |  | max 200 chars |
| `area` | string |  | max 100 chars |
| `city` | string |  | max 100 chars |
| `district` | string |  | max 100 chars |
| `country` | string |  | max 100 chars |
| `postCode` | string |  | max 20 chars |
| `tradeLicense` | string |  | max 100 chars |
| `taxNo` | string |  | max 100 chars |
| `bank` | string |  | max 300 chars |
| `note` | string |  | max 2000 chars |

#### PUT `/factories/:id`

Body (`FactoryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `contact` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `makes` | string |  | max 500 chars, default "" |
| `altPhone` | string |  | max 40 chars |
| `email` | string |  | max 200 chars |
| `website` | string |  | max 200 chars |
| `area` | string |  | max 100 chars |
| `city` | string |  | max 100 chars |
| `district` | string |  | max 100 chars |
| `country` | string |  | max 100 chars |
| `postCode` | string |  | max 20 chars |
| `tradeLicense` | string |  | max 100 chars |
| `taxNo` | string |  | max 100 chars |
| `bank` | string |  | max 300 chars |
| `note` | string |  | max 2000 chars |

#### GET `/factory-estimates`

Query (`EstimateListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `status` | `draft` \| `sent` \| `approved` \| `rejected` \| `ordered` |  |  |
| `factoryId` | id |  |  |

#### POST `/factory-estimates`

Body (`EstimateBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `factoryId` | id | yes |  |
| `type` | `material_supplied` \| `direct` |  |  |
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `rate` | number | yes |  |
| `wanted` | date |  |  |
| `validUntil` | date |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `materials` | object[] |  | default [] |
| `materials[].productId` | id | yes |  |
| `materials[].qty` | number | yes |  |

#### PUT `/factory-estimates/:id`

Body (`EstimateBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `factoryId` | id | yes |  |
| `type` | `material_supplied` \| `direct` |  |  |
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `rate` | number | yes |  |
| `wanted` | date |  |  |
| `validUntil` | date |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `materials` | object[] |  | default [] |
| `materials[].productId` | id | yes |  |
| `materials[].qty` | number | yes |  |

#### POST `/factory-estimates/:id/status`

Body (`EstimateStatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `status` | `draft` \| `sent` \| `approved` \| `rejected` | yes |  |
| `date` | date | yes |  |
| `answer` | string |  | max 500 chars |
| `rate` | number |  |  |
| `qty` | number |  |  |

#### GET `/factory-orders`

Query (`OrderListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `factoryId` | id |  |  |
| `productId` | id |  |  |
| `open` | `true` \| `false` |  |  |

#### POST `/factory-orders`

Body (`OrderBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `factoryId` | id | yes |  |
| `type` | `material_supplied` \| `direct` |  |  |
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `rate` | number | yes |  |
| `placed` | date | yes |  |
| `expected` | date |  |  |
| `advance` | number |  | default 0 |
| `method` | string |  | max 40 chars, default "Cash" |
| `materials` | object[] |  | default [] |
| `materials[].productId` | id | yes |  |
| `materials[].given` | number | yes |  |
| `custom` | map |  | default {} |
| `estimateId` | string |  | min 1 chars, max 60 chars |

#### POST `/factory-orders/:id/amend`

Body (`AmendBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `qty` | number | yes |  |
| `rate` | number | yes |  |
| `date` | date | yes |  |
| `reason` | string | yes | min 2 chars, max 500 chars |

#### POST `/factory-orders/:id/bills`

Body (`FactoryBillBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `billNo` | string |  | max 60 chars, default "" |
| `amount` | number | yes |  |
| `receiptId` | id |  |  |

#### POST `/factory-orders/:id/payments`

Body (`FactoryPayBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `note` | string |  | max 2000 chars, default "" |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### POST `/factory-orders/:id/receive`

Body (`ReceiptBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `challan` | string |  | max 60 chars, default "" |
| `qty` | number | yes |  |
| `damaged` | number |  | default 0 |
| `note` | string |  | max 500 chars, default "" |
| `freight` | number |  | default 0 |
| `freightInCost` | boolean |  | default false |
| `method` | string |  | max 40 chars, default "Cash" |
| `siteId` | id |  |  |

#### POST `/factory-orders/:id/settle`

Body (`SettleBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `kind` | `returned` \| `wasted` | yes |  |
| `note` | string |  | max 500 chars, default "" |

#### GET `/productions`

Query (`ProductionListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `productId` | id |  |  |

#### POST `/productions`

Body (`ProduceBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `productId` | id | yes |  |
| `qty` | number | yes |  |
| `extraCost` | number |  | default 0 |
| `note` | string |  | max 500 chars, default "" |
| `materials` | object[] |  | default [] |
| `materials[].productId` | id | yes |  |
| `materials[].given` | number | yes |  |

---

## Imports, exports and customs {#trade}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/shipments` | imports or trade or customs or warehouse: view | `useGetShipmentsQuery` | ✓ | ?direction&next&open&from&to&q |
| POST | `/shipments` | imports or trade: edit | `useShipmentsCreateMutation` | ✓ | IMP-007 / EXP-003 { direction, party, country, productId?, productName, qty, unit, lcNo, bank, usd, rate, startDate, expected? } |
| DELETE | `/shipments/:id` | imports or trade: edit | `useShipmentsRemoveMutation` | ✓ | only before stock moved, without trips or a linked re-export |
| PATCH | `/shipments/:id/basics` | imports or trade: edit | `useShipmentsBasicsMutation` | ✓ | { productId?, productName, qty, unit, hsCode }  (item/qty locked once stock moved) |
| POST | `/shipments/:id/costs` | imports or trade or customs: edit | `useShipmentsAddCostMutation` | ✓ | · PUT/DELETE /api/v1/shipments/:id/costs/:costId |
| DELETE | `/shipments/:id/costs/:costId` | imports or trade or customs: edit | `useShipmentsRemoveCostMutation` | ✓ |  |
| PUT | `/shipments/:id/costs/:costId` | imports or trade or customs: edit | `useShipmentsUpdateCostMutation` | ✓ |  |
| POST | `/shipments/:id/costs/:costId/refund` | customs or imports: edit | `useShipmentsRefundMutation` | ✓ | { date }  a customs deposit came back |
| PUT | `/shipments/:id/customs` | customs or imports: edit | `useShipmentsCustomsMutation` | ✓ | { hsCode, port, cnf, boeNo, boeDate, container, av, rates, freeUntil, demurragePerDay } |
| POST | `/shipments/:id/customs/docs` | customs or imports: edit | `useShipmentsDocMutation` | ✓ | { name }  toggle a paper received |
| POST | `/shipments/:id/customs/stages/:stage` | customs or imports: edit | `useShipmentsStageMutation` | ✓ | { date, note } |
| POST | `/shipments/:id/duties` | customs or imports: edit | `useShipmentsDutiesMutation` | ✓ | { date, method, replace? }   one cost line per duty |
| POST | `/shipments/:id/events` | imports or trade: edit | `useShipmentsAddEventMutation` | ✓ | · PUT/DELETE /api/v1/shipments/:id/events/:eventId   tracking timeline |
| DELETE | `/shipments/:id/events/:eventId` | imports or trade: edit | `useShipmentsRemoveEventMutation` | ✓ |  |
| PUT | `/shipments/:id/events/:eventId` | imports or trade: edit | `useShipmentsUpdateEventMutation` | ✓ |  |
| POST | `/shipments/:id/realise` | imports or trade or cashbook: edit | `useShipmentsRealiseMutation` | ✓ | exports: { date, amountFc, rate, bankCharge?, method? } |
| PATCH | `/shipments/:id/steps/:key` | imports or trade: edit | `useShipmentsStepDateMutation` | ✓ | { date?, expected?, note? } |
| POST | `/shipments/:id/steps/:key` | warehouse or imports: edit | `useShipmentsMarkMutation` | ✓ | mark done { date, note, siteId? }  (import warehouse → stock in at landed cost; export shipped → stock out) |
| PUT | `/shipments/:id/trade` | imports or trade: edit | `useShipmentsTradeMutation` | ✓ | { trade: TradeInfo, lcNo?, bank?, usd?, rate?, party?, country? } |
| GET | `/shipments/:idOrNo` | imports or trade or customs or warehouse: view | `useShipmentsGetQuery` |  | steps, costs, customs (with duty quote), trade terms, calc |
| GET | `/shipments/alerts` | imports or trade or customs: view | `useGetShipmentAlertsQuery` | ✓ | LC expiry, late ETA, demurrage, proceeds overdue |

#### GET `/shipments`

Query (`ShipmentListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `direction` | `import` \| `export` |  |  |
| `next` | `lc` \| `shipped` \| `port` \| `customs` \| `warehouse` \| `contract` \| `ready` \| `paid` |  |  |
| `open` | `true` \| `false` |  |  |

#### POST `/shipments`

Body (`ShipmentBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `direction` | `import` \| `export` | yes |  |
| `party` | string |  | max 200 chars, default "" |
| `country` | string |  | max 100 chars, default "" |
| `productId` | id |  |  |
| `productName` | string |  | max 200 chars, default "" |
| `qty` | number |  | default 0 |
| `unit` | string |  | max 20 chars, default "" |
| `lcNo` | string |  | max 60 chars, default "" |
| `bank` | string |  | max 200 chars, default "" |
| `usd` | number |  | default 0 |
| `rate` | number |  | ≥ 0, ≤ 100000, default 0 |
| `startDate` | date | yes |  |
| `expected` | date |  |  |
| `custom` | map |  | default {} |

#### PATCH `/shipments/:id/basics`

Body (`BasicsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `productId` | id |  |  |
| `productName` | string |  | max 200 chars, default "" |
| `qty` | number | yes |  |
| `unit` | string |  | max 20 chars, default "" |
| `hsCode` | string |  | max 20 chars, default "" |

#### POST `/shipments/:id/costs`

Body (`CostBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `type` | string | yes | min 1 chars, max 120 chars |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `date` | date | yes |  |
| `group` | `freight` \| `bank` \| `port` \| `clearance` \| `duty` \| `inland` \| `other` |  |  |
| `recoverable` | boolean |  | default false |
| `note` | string |  | max 500 chars, default "" |

#### PUT `/shipments/:id/costs/:costId`

Body (`CostBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `type` | string | yes | min 1 chars, max 120 chars |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `date` | date | yes |  |
| `group` | `freight` \| `bank` \| `port` \| `clearance` \| `duty` \| `inland` \| `other` |  |  |
| `recoverable` | boolean |  | default false |
| `note` | string |  | max 500 chars, default "" |

#### POST `/shipments/:id/costs/:costId/refund`

Body (`RefundBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |

#### PUT `/shipments/:id/customs`

Body (`CustomsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `hsCode` | string |  | max 20 chars |
| `port` | string |  | max 120 chars |
| `cnf` | string |  | max 200 chars |
| `boeNo` | string |  | max 60 chars |
| `boeDate` | date or null |  |  |
| `container` | string |  | max 200 chars |
| `av` | number |  |  |
| `rates` | object |  |  |
| `rates.cd` | number |  | ≥ 0, ≤ 1000 |
| `rates.rd` | number |  | ≥ 0, ≤ 1000 |
| `rates.sd` | number |  | ≥ 0, ≤ 1000 |
| `rates.vat` | number |  | ≥ 0, ≤ 100 |
| `rates.ait` | number |  | ≥ 0, ≤ 100 |
| `rates.at` | number |  | ≥ 0, ≤ 100 |
| `rates.excise` | number |  | ≥ 0, ≤ 1000 |
| `freeUntil` | date or null |  |  |
| `demurragePerDay` | number or null |  |  |

#### POST `/shipments/:id/customs/docs`

Body (`DocToggleBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 120 chars |

#### POST `/shipments/:id/customs/stages/:stage`

Body (`StageBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `note` | string |  | max 500 chars, default "" |

#### POST `/shipments/:id/duties`

Body (`DutiesBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `replace` | boolean |  | default false |

#### POST `/shipments/:id/events`

Body (`EventBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `place` | string |  | max 120 chars, default "" |
| `text` | string | yes | min 1 chars, max 500 chars |

#### PUT `/shipments/:id/events/:eventId`

Body (`EventBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `place` | string |  | max 120 chars, default "" |
| `text` | string | yes | min 1 chars, max 500 chars |

#### POST `/shipments/:id/realise`

Body (`RealiseBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `amountFc` | number | yes |  |
| `rate` | number | yes | ≤ 100000 |
| `bankCharge` | number |  | default 0 |
| `method` | string |  | max 40 chars, default "Bank transfer" |

#### PATCH `/shipments/:id/steps/:key`

Body (`StepDateBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `expected` | date |  |  |
| `note` | string |  | max 500 chars |

#### POST `/shipments/:id/steps/:key`

Body (`StepDoneBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `note` | string |  | max 500 chars, default "" |
| `siteId` | id |  |  |

#### PUT `/shipments/:id/trade`

Body (`TradeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `trade` | object | yes |  |
| `trade.mode` | `sea` \| `air` \| `road` \| `rail` \| `courier` | yes |  |
| `trade.incoterm` | `EXW` \| `FCA` \| `FAS` \| `FOB` \| `CFR` \| `CIF` \| `CPT` \| `CIP` \| `DAP` \| `DPU` \| `DDP` | yes |  |
| `trade.payment` | `lc-sight` \| `lc-usance` \| `tt-advance` \| `tt-after` \| `cad` \| `da` \| `contract` \| `open` | yes |  |
| `trade.usanceDays` | integer |  | ≥ 0, ≤ 720 |
| `trade.currency` | string |  | min 3 chars, max 3 chars, default "USD" |
| `trade.loadPort` | string |  | max 120 chars, default "" |
| `trade.dischargePort` | string |  | max 120 chars, default "" |
| `trade.etd` | date |  |  |
| `trade.eta` | date |  |  |
| `trade.carrier` | string |  | max 120 chars, default "" |
| `trade.vessel` | string |  | max 120 chars, default "" |
| `trade.voyage` | string |  | max 60 chars, default "" |
| `trade.docNo` | string |  | max 60 chars, default "" |
| `trade.containers` | object[] |  | default [] |
| `trade.containers[].no` | string | yes | max 20 chars |
| `trade.containers[].size` | string |  | max 10 chars, default "" |
| `trade.containers[].seal` | string |  | max 30 chars, default "" |
| `trade.freight` | number |  | ≥ 0 |
| `trade.insurance` | number |  | ≥ 0 |
| `trade.forwarder` | string |  | max 200 chars, default "" |
| `trade.cnfAgent` | string |  | max 200 chars, default "" |
| `trade.grossKg` | number |  | ≥ 0 |
| `trade.cbm` | number |  | ≥ 0 |
| `trade.packages` | integer |  | ≥ 0, ≤ 9007199254740991 |
| `trade.piNo` | string |  | max 60 chars, default "" |
| `trade.invoiceNo` | string |  | max 60 chars, default "" |
| `trade.expNo` | string |  | max 60 chars |
| `trade.lc` | object |  |  |
| `trade.lc.amount` | number |  | ≥ 0 |
| `trade.lc.marginPct` | number |  | ≥ 0, ≤ 100 |
| `trade.lc.opened` | date |  |  |
| `trade.lc.lastShipment` | date |  |  |
| `trade.lc.expiry` | date |  |  |
| `trade.lc.issuingBank` | string |  | max 200 chars |
| `trade.lc.advisingBank` | string |  | max 200 chars |
| `trade.lc.retired` | date |  |  |
| `trade.claimTax` | boolean |  | default true |
| `trade.procedure` | `home` \| `freezone` \| `reexport` \| `transit` |  |  |
| `trade.freeZone` | string |  | max 120 chars |
| `trade.sourceImportId` | id |  |  |
| `trade.incentivePct` | number |  | ≥ 0, ≤ 100 |
| `trade.sourceTaxPct` | number |  | ≥ 0, ≤ 100 |
| `trade.realisedFc` | number |  | ≥ 0 |
| `trade.realisedRate` | number |  | ≥ 0 |
| `trade.realisedOn` | date |  |  |
| `lcNo` | string |  | max 60 chars |
| `bank` | string |  | max 200 chars |
| `usd` | number |  |  |
| `rate` | number |  | ≤ 100000 |
| `party` | string |  | max 200 chars |
| `country` | string |  | max 100 chars |

---

## Dealers, bills, delivery and returns {#sales}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/collections` | cashbook or sell or dealers: view | `useGetCollectionsQuery` | ✓ | ?dealerId&collectedById&from&to&page&size   (+ totalAmount) |
| POST | `/collections` | cashbook or sell: edit | `useCollectionsCollectMutation` | ✓ | { dealerId, invoiceId?, date, amount, method, collectedById?, transactionRef?, attachments? } → + new due |
| GET | `/dealers` | dealers or sell or deliveries or cashbook: view | `useGetDealersQuery` | ✓ | ?page&size&q&area&salesId&withDue&owing |
| POST | `/dealers` | dealers: edit | `useDealersCreateMutation` | ✓ |  |
| DELETE | `/dealers/:id` | dealers: edit | `useDealersRemoveMutation` |  | only without bills or payments |
| GET | `/dealers/:id` | dealers or sell or deliveries or cashbook: view | `useDealersGetQuery` |  | details + ledger (debts with due dates, open bills, due, overdue days, payments) |
| PUT | `/dealers/:id` | dealers: edit | `useDealersUpdateMutation` | ✓ |  |
| GET | `/deliveries` | deliveries or sell or dealers: view | `useGetDeliveriesQuery` | ✓ | ?invoiceId&dealerId&tripId&cancelled&from&to&q |
| POST | `/deliveries` | deliveries or warehouse: edit | `useDeliveriesRecordMutation` | ✓ | { invoiceId, subInvoiceId?, siteId?, date, lines: [{ productId, qty }], via, tripId?, parcelId?, receivedBy, note } |
| DELETE | `/deliveries/:id` | deliveries or warehouse: edit | `useDeliveriesUndoMutation` | ✓ | undo (goods back to stock; refused under a return) |
| GET | `/deliveries/loading-list` | deliveries or sell or warehouse: view | `useGetLoadingListQuery` | ✓ | per item: still to go, stock, bills, short |
| GET | `/deliveries/pending` | deliveries or warehouse or sell: view | `useGetPendingDeliveriesQuery` | ✓ | the queue: bills with goods still to go, oldest first |
| GET | `/invoices` | sell or dealers or deliveries or cashbook: view | `useGetInvoicesQuery` | ✓ | ?status(draft\|pending\|declined\|final)&mine&dealerId&soldById&pending&sample&from&to&q&page&size  (+ totalAmount) |
| POST | `/invoices` | sell: edit | `useInvoicesCreateMutation` | ✓ | { invoiceNo?, dealerId, date, lines, taxes, discount, received, method, final (admins), submit, officeCosts, officeNote, deliverNow?, quoteId? } |
| DELETE | `/invoices/:id` | sell: edit | `useInvoicesRemoveMutation` | ✓ | draft/pending/declined; a final bill only with records.delete + ?reason= |
| PUT | `/invoices/:id` | records.edit | `useInvoicesUpdateMutation` |  | while draft, pending or declined (409 once final) |
| POST | `/invoices/:id/approve` | admin (Superadmin or Admin) – pending bills only | `useInvoicesApproveMutation` | ✓ | admins: { date, note? } pending → final (docs 11) |
| POST | `/invoices/:id/close-remainder` | deliveries or warehouse: edit | `useInvoicesCloseMutation` | ✓ | { date, credit, note }  CL-n, no stock move |
| POST | `/invoices/:id/decline` | admin (Superadmin or Admin) – pending bills only | `useInvoicesDeclineMutation` | ✓ | admins: { reason } pending → declined |
| PUT | `/invoices/:id/replacements` | records.edit | `useInvoicesReplacementsMutation` | ✓ | { date, lines: [{ productId, qty, returnId?, date? }] } – the whole list (docs 14 §4a) |
| POST | `/invoices/:id/send-to-warehouse` | admin | `useInvoicesHandoffMutation` | ✓ | { siteId, date } |
| POST | `/invoices/:id/sub-invoices` | sell or deliveries or warehouse: edit | `useInvoicesPlanMutation` | ✓ | { date, lines: [{ productId, qty }] } |
| DELETE | `/invoices/:id/sub-invoices/:number` | sell or deliveries or warehouse: edit | `useInvoicesCancelMutation` | ✓ | cancel before dispatch |
| POST | `/invoices/:id/sub-invoices/:number/review` | Superadmin or admin granted subInvoices.approve | `useInvoicesReviewMutation` | ✓ | { decision, reason? } Declines require a reason of 3–500 characters. |
| GET | `/invoices/:idOrNo` | sell or dealers or deliveries or cashbook: view | `useInvoicesGetQuery` |  | lines, taxes, warehouseId, warehouseSentOn, subInvoices, deliveries, returns, collections, toGo, deliveryStatus, due |
| GET | `/quotes` | sell or dealers: view | `useQuotesQuery` |  | ?status&dealerId&from&to&q |
| POST | `/quotes` | sell: edit | `useQuotesCreateQuoteMutation` | ✓ | QT-n |
| DELETE | `/quotes/:id` | sell: edit | `useQuotesRemoveQuoteMutation` | ✓ | not once billed |
| PUT | `/quotes/:id` | sell: edit | `useQuotesUpdateQuoteMutation` |  | back to draft; refused once billed |
| POST | `/quotes/:id/status` | sell: edit | `useQuotesQuoteStatusMutation` | ✓ | { status: sent \| approved \| rejected, date, answer? } |
| GET | `/receivables` | dealers or cashbook or reports or sell: view | `useGetReceivablesQuery` | ✓ | who owes, biggest first (sample dealers left out) |
| GET | `/returns` | deliveries or sell or dealers: view | `useGetReturnsQuery` | ✓ | ?dealerId&invoiceId&from&to&q  (+ reasons summary) |
| POST | `/returns` | deliveries: edit | `useReturnsRecordReturnMutation` | ✓ | { invoiceId, dealerId, date, lines: [{ productId, qty, price }], condition, credit, reason, note } |

#### GET `/collections`

Query (`CollectionListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `dealerId` | id |  |  |
| `collectedById` | id |  |  |

#### POST `/collections`

Body (`CollectionBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `dealerId` | id | yes |  |
| `invoiceId` | id |  |  |
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `collectedById` | id |  |  |
| `transactionRef` | string |  | max 100 chars |
| `attachments` | object[] |  |  |
| `attachments[].id` | string | yes |  |
| `attachments[].name` | string | yes | max 255 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≤ 9007199254740991 |

#### GET `/dealers`

Query (`DealerListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `area` | string |  | max 100 chars |
| `salesId` | id |  |  |
| `withDue` | `true` \| `false` |  |  |
| `owing` | `true` \| `false` |  |  |

#### POST `/dealers`

Body (`DealerBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `owner` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `area` | string |  | max 100 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `opening` | number |  | default 0 |
| `terms` | `credit` \| `cod` |  | default "credit" |
| `creditLimit` | number |  | default 0 |
| `days` | integer |  | ≥ 0, ≤ 365, default 0 |
| `salesId` | id or null |  |  |
| `courier` | boolean |  | default false |
| `custom` | map |  | default {} |

#### PUT `/dealers/:id`

Body (`DealerBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `owner` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `area` | string |  | max 100 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `opening` | number |  | default 0 |
| `terms` | `credit` \| `cod` |  | default "credit" |
| `creditLimit` | number |  | default 0 |
| `days` | integer |  | ≥ 0, ≤ 365, default 0 |
| `salesId` | id or null |  |  |
| `courier` | boolean |  | default false |
| `custom` | map |  | default {} |

#### GET `/deliveries`

Query (`DeliveryListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `invoiceId` | id |  |  |
| `dealerId` | id |  |  |
| `tripId` | id |  |  |
| `cancelled` | `true` \| `false` |  |  |

#### POST `/deliveries`

Body (`DeliveryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `invoiceId` | id | yes |  |
| `date` | date | yes |  |
| `siteId` | id |  |  |
| `subInvoiceId` | string |  |  |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `via` | `own` \| `courier` \| `pickup` \| `hired` |  | default "own" |
| `tripId` | id |  |  |
| `parcelId` | id |  |  |
| `receivedBy` | string |  | max 200 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |

#### GET `/invoices`

Query (`InvoiceListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `status` | `draft` \| `pending` \| `declined` \| `final` |  |  |
| `mine` | `true` \| `false` |  |  |
| `dealerId` | id |  |  |
| `soldById` | id |  |  |
| `pending` | `true` \| `false` |  |  |
| `sample` | `true` \| `false` |  |  |

#### POST `/invoices`

Body (`InvoiceBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `invoiceNo` | string or null |  |  |
| `dealerId` | id | yes |  |
| `date` | date | yes |  |
| `soldById` | id |  |  |
| `terms` | `credit` \| `cod` |  |  |
| `discount` | number |  | default 0 |
| `received` | number |  | default 0 |
| `method` | string |  | max 40 chars, default "Cash" |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `lines[].price` | number | yes |  |
| `lines[].discount` | number |  |  |
| `lines[].free` | `replacement` \| `gift` \| `bonus` |  |  |
| `lines[].returnId` | id |  |  |
| `taxes` | object[] |  |  |
| `taxes[].rateId` | id |  |  |
| `taxes[].name` | string | yes | min 1 chars, max 60 chars |
| `taxes[].kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` |  | default "vat" |
| `taxes[].rate` | number | yes | ≥ 0, ≤ 100 |
| `taxes[].inclusive` | boolean |  | default false |
| `final` | boolean |  | default false |
| `submit` | boolean |  | default false |
| `officeNote` | string |  | max 1000 chars, default "" |
| `officeCosts` | object[] |  |  |
| `officeCosts[].kind` | `transport` \| `cod` \| `loading` \| `packing` \| `other` | yes |  |
| `officeCosts[].head` | string |  | max 80 chars |
| `officeCosts[].label` | string |  | max 200 chars, default "" |
| `officeCosts[].amount` | number | yes |  |
| `officeCosts[].method` | string | yes | min 1 chars, max 40 chars |
| `deliverNow` | boolean |  | default false |
| `quoteId` | id |  |  |

#### PUT `/invoices/:id`

Body (`InvoiceBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `invoiceNo` | string or null |  |  |
| `dealerId` | id | yes |  |
| `date` | date | yes |  |
| `soldById` | id |  |  |
| `terms` | `credit` \| `cod` |  |  |
| `discount` | number |  | default 0 |
| `received` | number |  | default 0 |
| `method` | string |  | max 40 chars, default "Cash" |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `lines[].price` | number | yes |  |
| `lines[].discount` | number |  |  |
| `lines[].free` | `replacement` \| `gift` \| `bonus` |  |  |
| `lines[].returnId` | id |  |  |
| `taxes` | object[] |  |  |
| `taxes[].rateId` | id |  |  |
| `taxes[].name` | string | yes | min 1 chars, max 60 chars |
| `taxes[].kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` |  | default "vat" |
| `taxes[].rate` | number | yes | ≥ 0, ≤ 100 |
| `taxes[].inclusive` | boolean |  | default false |
| `final` | boolean |  | default false |
| `submit` | boolean |  | default false |
| `officeNote` | string |  | max 1000 chars, default "" |
| `officeCosts` | object[] |  |  |
| `officeCosts[].kind` | `transport` \| `cod` \| `loading` \| `packing` \| `other` | yes |  |
| `officeCosts[].head` | string |  | max 80 chars |
| `officeCosts[].label` | string |  | max 200 chars, default "" |
| `officeCosts[].amount` | number | yes |  |
| `officeCosts[].method` | string | yes | min 1 chars, max 40 chars |
| `deliverNow` | boolean |  | default false |
| `quoteId` | id |  |  |

#### POST `/invoices/:id/approve`

Body (`ApproveBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `note` | string |  | max 500 chars, default "" |

#### POST `/invoices/:id/close-remainder`

Body (`CloseRemainderBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `credit` | number |  | default 0 |
| `note` | string |  | max 2000 chars, default "" |

#### POST `/invoices/:id/decline`

Body (`DeclineBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PUT `/invoices/:id/replacements`

Body (`ReplacementsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `lines[].returnId` | id |  |  |
| `lines[].date` | date |  |  |

#### POST `/invoices/:id/send-to-warehouse`

Body (`HandoffBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `siteId` | id | yes |  |
| `date` | date | yes |  |

#### POST `/invoices/:id/sub-invoices`

Body (`PlanBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |

#### POST `/invoices/:id/sub-invoices/:number/review`

Body (`SalesReviewBody`):

`object`

#### GET `/quotes`

Query (`QuoteListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `status` | `draft` \| `sent` \| `approved` \| `rejected` \| `invoiced` |  |  |
| `dealerId` | id |  |  |

#### POST `/quotes`

Body (`QuoteBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `dealerId` | id | yes |  |
| `soldById` | id |  |  |
| `terms` | `credit` \| `cod` |  | default "credit" |
| `discount` | number |  | default 0 |
| `validUntil` | date |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `lines[].price` | number | yes |  |
| `lines[].discount` | number |  |  |
| `lines[].free` | `replacement` \| `gift` \| `bonus` |  |  |
| `lines[].returnId` | id |  |  |

#### PUT `/quotes/:id`

Body (`QuoteBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `dealerId` | id | yes |  |
| `soldById` | id |  |  |
| `terms` | `credit` \| `cod` |  | default "credit" |
| `discount` | number |  | default 0 |
| `validUntil` | date |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes |  |
| `lines[].price` | number | yes |  |
| `lines[].discount` | number |  |  |
| `lines[].free` | `replacement` \| `gift` \| `bonus` |  |  |
| `lines[].returnId` | id |  |  |

#### POST `/quotes/:id/status`

Body (`QuoteStatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `status` | `sent` \| `approved` \| `rejected` | yes |  |
| `date` | date | yes |  |
| `answer` | string |  | max 500 chars |

#### GET `/returns`

Query (`ReturnListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `dealerId` | id |  |  |
| `invoiceId` | id |  |  |

#### POST `/returns`

Body (`ReturnBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `invoiceId` | id | yes |  |
| `dealerId` | id | yes |  |
| `date` | date | yes |  |
| `lines` | object[] | yes |  |
| `lines[].productId` | id | yes |  |
| `lines[].qty` | number | yes | ≥ 0 |
| `lines[].price` | number | yes |  |
| `condition` | `restock` \| `damaged` | yes |  |
| `credit` | number |  | default 0 |
| `reason` | string | yes | min 1 chars, max 200 chars |
| `note` | string |  | max 2000 chars, default "" |

---

## Transport, courier and messages {#logistics}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/messages` | messages: view | `useGetMessagesQuery` | ✓ | ?channel&kind&dealerId&from&to · POST /api/v1/messages   (log a message sent) |
| POST | `/messages` | messages: edit | `useMessagesLogMessageMutation` | ✓ |  |
| GET | `/parcels` | courier or deliveries: view | `useGetParcelsQuery` | ✓ | ?status&provider&dealerId&test · POST /api/v1/parcels · PUT /api/v1/parcels/:id |
| POST | `/parcels` | courier: edit | `useParcelsCreateParcelMutation` | ✓ |  |
| PUT | `/parcels/:id` | courier: edit | `useParcelsUpdateParcelMutation` |  |  |
| POST | `/parcels/:id/status` | courier or deliveries: edit | `useParcelsParcelStatusMutation` | ✓ | { status, date } · DELETE /api/v1/parcels/test   (remove sample parcels) |
| DELETE | `/parcels/test` | courier: edit | `useParcelsRemoveTestMutation` | ✓ |  |
| GET | `/transport/alerts` | transport or deliveries: view | `useGetTransportAlertsQuery` | ✓ | papers expiring in 30 days, services due |
| GET | `/transport/costs` | transport or cashbook: view | `useTransportCostsQuery` |  | ?vehicleId&tripId&kind&from&to · POST /api/v1/transport/costs |
| POST | `/transport/costs` | transport or cashbook: edit | `useTransportAddCostMutation` | ✓ |  |
| GET | `/trips` | transport or deliveries: view | `useGetTripsQuery` | ✓ | ?status&vehicleId&dealerId&from&to · POST /api/v1/trips (TR-n, costs → expenses) · PUT /api/v1/trips/:id |
| POST | `/trips` | transport: edit | `useTripsCreateTripMutation` | ✓ |  |
| PUT | `/trips/:id` | transport: edit | `useTripsUpdateTripMutation` |  |  |
| POST | `/trips/:id/status` | transport or deliveries: edit | `useTripsTripStatusMutation` | ✓ | { status: planned \| on_the_way \| done \| cancelled, date, receivedBy?, deliveryNote? } |
| GET | `/vehicles` | transport or deliveries: view | `useGetVehiclesQuery` | ✓ | ?archived&q · POST /api/v1/vehicles · PUT /api/v1/vehicles/:id · POST /:id/archive · /:id/restore |
| POST | `/vehicles` | transport: edit | `useVehiclesCreateVehicleMutation` | ✓ |  |
| PUT | `/vehicles/:id` | transport: edit | `useVehiclesUpdateVehicleMutation` |  |  |
| POST | `/vehicles/:id/archive` | transport: edit | `useVehiclesArchiveMutation` | ✓ |  |
| POST | `/vehicles/:id/restore` | transport: edit | `useVehiclesRestoreMutation` |  |  |
| GET | `/vehicles/:id/stats` | transport: view | `useVehiclesStatsQuery` |  | ?from&to          trips, km, cost, cost per km, cost by kind |

#### GET `/messages`

Query (`MessageListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `channel` | `whatsapp` \| `sms` |  |  |
| `kind` | string |  | max 20 chars |
| `dealerId` | id |  |  |

#### POST `/messages`

Body (`MessageBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `kind` | `estimate` \| `invoice` \| `payment` \| `reminder` \| `occasional` \| `delivery` | yes |  |
| `channel` | `whatsapp` \| `sms` | yes |  |
| `to` | string | yes | min 6 chars, max 40 chars |
| `dealerId` | id |  |  |
| `name` | string |  | max 200 chars |
| `text` | string | yes | min 1 chars, max 4000 chars |
| `status` | `queued` \| `sent` \| `opened` \| `failed` |  | default "sent" |
| `error` | string |  | max 500 chars |
| `ref` | string |  | max 80 chars |
| `test` | boolean |  | default false |

#### GET `/parcels`

Query (`ParcelListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `status` | string |  | max 60 chars |
| `provider` | string |  | max 20 chars |
| `dealerId` | id |  |  |
| `test` | `true` \| `false` |  |  |

#### POST `/parcels`

Body (`ParcelBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `invoiceId` | id |  |  |
| `dealerId` | id |  |  |
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  | default "manual" |
| `consignmentId` | string |  | max 80 chars, default "" |
| `trackingCode` | string |  | max 80 chars, default "" |
| `trackingUrl` | string or "" |  | default "" |
| `status` | string |  | min 1 chars, max 60 chars, default "pending" |
| `cod` | number |  | default 0 |
| `recipientName` | string | yes | min 1 chars, max 200 chars |
| `phone` | string | yes | min 6 chars, max 40 chars |
| `address` | string | yes | min 3 chars, max 500 chars |
| `note` | string |  | max 500 chars, default "" |
| `weight` | number |  | ≤ 10000 |
| `areaName` | string |  | max 120 chars |
| `charge` | number |  |  |
| `reference` | string |  | max 80 chars |

#### PUT `/parcels/:id`

Body (`ParcelBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `invoiceId` | id |  |  |
| `dealerId` | id |  |  |
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  | default "manual" |
| `consignmentId` | string |  | max 80 chars, default "" |
| `trackingCode` | string |  | max 80 chars, default "" |
| `trackingUrl` | string or "" |  | default "" |
| `status` | string |  | min 1 chars, max 60 chars, default "pending" |
| `cod` | number |  | default 0 |
| `recipientName` | string | yes | min 1 chars, max 200 chars |
| `phone` | string | yes | min 6 chars, max 40 chars |
| `address` | string | yes | min 3 chars, max 500 chars |
| `note` | string |  | max 500 chars, default "" |
| `weight` | number |  | ≤ 10000 |
| `areaName` | string |  | max 120 chars |
| `charge` | number |  |  |
| `reference` | string |  | max 80 chars |

#### POST `/parcels/:id/status`

Body (`ParcelStatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `status` | string | yes | min 1 chars, max 60 chars |
| `date` | date | yes |  |

#### GET `/transport/costs`

Query (`CostListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `vehicleId` | id |  |  |
| `tripId` | id |  |  |
| `kind` | `Fuel` \| `Hire charge` \| `Freight to warehouse` \| `Vehicle rent` \| `Driver allowance` \| `Loading and unloading` \| `Toll and parking` \| `Repair` \| `Servicing` \| `Tyres and parts` \| `Papers and tax` \| `Insurance` \| `Other` |  |  |

#### POST `/transport/costs`

Body (`TransportCostBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `kind` | `Fuel` \| `Hire charge` \| `Freight to warehouse` \| `Vehicle rent` \| `Driver allowance` \| `Loading and unloading` \| `Toll and parking` \| `Repair` \| `Servicing` \| `Tyres and parts` \| `Papers and tax` \| `Insurance` \| `Other` | yes |  |
| `details` | string |  | max 500 chars, default "" |
| `vehicleId` | id |  |  |
| `tripId` | id |  |  |
| `transporter` | string |  | max 200 chars |
| `odometer` | integer |  | ≥ 0, ≤ 10000000 |

#### GET `/trips`

Query (`TripListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `status` | `planned` \| `on_the_way` \| `done` \| `cancelled` |  |  |
| `vehicleId` | id |  |  |
| `dealerId` | id |  |  |

#### POST `/trips`

Body (`TripBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `purpose` | `delivery` \| `pickup` \| `transfer` \| `other` |  | default "delivery" |
| `vehicleId` | id |  |  |
| `hire` | object |  |  |
| `hire.transporter` | string |  | max 200 chars, default "" |
| `hire.vehicleNo` | string |  | max 40 chars, default "" |
| `hire.driver` | string |  | max 120 chars, default "" |
| `hire.phone` | string |  | max 40 chars, default "" |
| `hire.fare` | number |  | default 0 |
| `from` | string |  | max 200 chars, default "" |
| `to` | string |  | max 200 chars, default "" |
| `dealerId` | id |  |  |
| `invoiceId` | id |  |  |
| `factoryOrderId` | id |  |  |
| `shipmentId` | id |  |  |
| `load` | string |  | max 500 chars, default "" |
| `kmStart` | integer or null |  |  |
| `kmEnd` | integer or null |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `costs` | object[] |  | default [] |
| `costs[].kind` | `Fuel` \| `Hire charge` \| `Freight to warehouse` \| `Vehicle rent` \| `Driver allowance` \| `Loading and unloading` \| `Toll and parking` \| `Repair` \| `Servicing` \| `Tyres and parts` \| `Papers and tax` \| `Insurance` \| `Other` | yes |  |
| `costs[].amount` | number | yes |  |
| `costs[].method` | string | yes | min 1 chars, max 40 chars |

#### PUT `/trips/:id`

Body (`TripBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `purpose` | `delivery` \| `pickup` \| `transfer` \| `other` |  | default "delivery" |
| `vehicleId` | id |  |  |
| `hire` | object |  |  |
| `hire.transporter` | string |  | max 200 chars, default "" |
| `hire.vehicleNo` | string |  | max 40 chars, default "" |
| `hire.driver` | string |  | max 120 chars, default "" |
| `hire.phone` | string |  | max 40 chars, default "" |
| `hire.fare` | number |  | default 0 |
| `from` | string |  | max 200 chars, default "" |
| `to` | string |  | max 200 chars, default "" |
| `dealerId` | id |  |  |
| `invoiceId` | id |  |  |
| `factoryOrderId` | id |  |  |
| `shipmentId` | id |  |  |
| `load` | string |  | max 500 chars, default "" |
| `kmStart` | integer or null |  |  |
| `kmEnd` | integer or null |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `costs` | object[] |  | default [] |
| `costs[].kind` | `Fuel` \| `Hire charge` \| `Freight to warehouse` \| `Vehicle rent` \| `Driver allowance` \| `Loading and unloading` \| `Toll and parking` \| `Repair` \| `Servicing` \| `Tyres and parts` \| `Papers and tax` \| `Insurance` \| `Other` | yes |  |
| `costs[].amount` | number | yes |  |
| `costs[].method` | string | yes | min 1 chars, max 40 chars |

#### POST `/trips/:id/status`

Body (`TripStatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `status` | `planned` \| `on_the_way` \| `done` \| `cancelled` | yes |  |
| `date` | date | yes |  |
| `receivedBy` | string |  | max 200 chars |
| `deliveryNote` | string |  | max 500 chars |

#### GET `/vehicles`

Query (`VehicleListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `archived` | `true` \| `false` |  |  |

#### POST `/vehicles`

Body (`VehicleBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 120 chars |
| `regNo` | string |  | max 40 chars, default "" |
| `type` | `truck` \| `covered_van` \| `pickup` \| `van` \| `motorcycle` \| `boat` \| `other` |  | default "truck" |
| `capacity` | string |  | max 60 chars, default "" |
| `ownership` | `own` \| `rented` |  | default "own" |
| `owner` | string |  | max 200 chars, default "" |
| `monthlyRent` | number |  | default 0 |
| `driverId` | id |  |  |
| `driverName` | string |  | max 120 chars, default "" |
| `driverPhone` | string |  | max 40 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `serviceKm` | integer or null |  |  |
| `serviceDays` | integer or null |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `papers` | object |  |  |
| `papers.fitness` | date |  |  |
| `papers.taxToken` | date |  |  |
| `papers.insurance` | date |  |  |
| `papers.routePermit` | date |  |  |
| `papers.license` | date |  |  |

#### PUT `/vehicles/:id`

Body (`VehicleBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 120 chars |
| `regNo` | string |  | max 40 chars, default "" |
| `type` | `truck` \| `covered_van` \| `pickup` \| `van` \| `motorcycle` \| `boat` \| `other` |  | default "truck" |
| `capacity` | string |  | max 60 chars, default "" |
| `ownership` | `own` \| `rented` |  | default "own" |
| `owner` | string |  | max 200 chars, default "" |
| `monthlyRent` | number |  | default 0 |
| `driverId` | id |  |  |
| `driverName` | string |  | max 120 chars, default "" |
| `driverPhone` | string |  | max 40 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `serviceKm` | integer or null |  |  |
| `serviceDays` | integer or null |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `papers` | object |  |  |
| `papers.fitness` | date |  |  |
| `papers.taxToken` | date |  |  |
| `papers.insurance` | date |  |  |
| `papers.routePermit` | date |  |  |
| `papers.license` | date |  |  |

#### GET `/vehicles/:id/stats`

Query (`StatsQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |

---

## Employees, attendance, leave, payroll and reports {#people}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/advances` | employees or cashbook: view | `useAdvancesQuery` |  |  |
| POST | `/advances` | employees or cashbook: edit | `useAdvancesAdvanceMutation` | ✓ |  |
| GET | `/attendance` | attendance or employees: view | `useGetAttendanceQuery` | ✓ |  |
| POST | `/attendance/check` | You are no longer on the staff list. | `useAttendanceCheckMutation` | ✓ |  |
| PUT | `/attendance/day` | attendance or employees: edit | `useAttendanceDayMutation` | ✓ |  |
| PUT | `/attendance/register` | attendance or employees: edit | `useAttendanceRegisterMutation` | ✓ |  |
| GET | `/employees` | employees or attendance or staff-reports or dealers or transport or sell: view | `useGetEmployeesQuery` | ✓ |  |
| POST | `/employees` | employees: edit | `useEmployeesCreateMutation` | ✓ |  |
| GET | `/employees/:id` | employees: view | `useEmployeesGetQuery` |  |  |
| PUT | `/employees/:id` | employees: edit | `useEmployeesUpdateMutation` |  |  |
| POST | `/employees/:id/history` | employees: edit | `useEmployeesHistoryMutation` | ✓ |  |
| DELETE | `/employees/:id/history/:eventId` | employees: edit | `useEmployeesRemoveHistoryMutation` | ✓ |  |
| POST | `/employees/:id/status` | employees: edit | `useEmployeesStatusMutation` | ✓ |  |
| GET | `/leave` | employees or attendance: view | `useGetLeaveQuery` | ✓ |  |
| POST | `/leave` | employees: edit | `useLeaveAskMutation` | ✓ |  |
| DELETE | `/leave/:id` | employees: edit | `useLeaveCancelLeaveMutation` | ✓ |  |
| POST | `/leave/:id/decide` | employees: edit | `useLeaveDecideMutation` | ✓ |  |
| GET | `/leave/balance` | employees or attendance: view | `useLeaveBalanceQuery` |  |  |
| PUT | `/leave/quota` | admin | `useLeaveQuotaMutation` | ✓ |  |
| GET | `/my-work` | Your login is not linked to an employee. Ask an admin to link it. | `useGetMyWorkQuery` | ✓ |  |
| GET | `/payroll` | employees or cashbook: view | `usePayrollQuery` |  |  |
| POST | `/payroll` | employees or cashbook: edit | `usePayrollPayMutation` | ✓ |  |
| GET | `/payroll/runs` | employees or cashbook: view | `usePayrollRunsQuery` |  |  |
| PUT | `/sales-targets` | employees: edit | `useSalesTargetsMutation` | ✓ |  |
| GET | `/staff-transfers` | employees or attendance: view | `useStaffTransfersQuery` |  |  |
| POST | `/staff-transfers` | employees: edit | `useStaffTransfersTransferMutation` | ✓ |  |
| DELETE | `/staff-transfers/:id` | employees: edit | `useStaffTransfersCancelTransferMutation` | ✓ |  |
| GET | `/work-reports` | staff-reports: view | `useGetWorkReportsQuery` | ✓ |  |
| POST | `/work-reports` | This person has left. | `useWorkReportsSubmitMutation` |  |  |
| GET | `/work-reports/:id` | You do not have access to this report. | `useWorkReportsReportQuery` |  |  |
| PUT | `/work-reports/:id` | This person has left. | `useWorkReportsEditMutation` | ✓ |  |
| POST | `/work-reports/:id/reply` | You do not have access to this report. | `useWorkReportsReplyMutation` | ✓ |  |
| POST | `/work-reports/:id/review` | You cannot review your own report. | `useWorkReportsReviewMutation` | ✓ |  |
| POST | `/work-reports/:id/withdraw` | That is not your report. | `useWorkReportsWithdrawMutation` | ✓ |  |
| GET | `/workplaces` | employees or attendance or staff-reports: view | `useWorkplacesGetQuery` |  |  |
| POST | `/workplaces` | employees: edit | `useWorkplacesCreatePlaceMutation` | ✓ |  |
| DELETE | `/workplaces/:id` | employees: edit | `useWorkplacesRemovePlaceMutation` | ✓ |  |
| PUT | `/workplaces/:id` | employees: edit | `useWorkplacesUpdatePlaceMutation` |  |  |

#### GET `/advances`

Query (`AdvanceListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `employeeId` | id |  |  |

#### POST `/advances`

Body (`AdvanceBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `employeeId` | id | yes |  |
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### GET `/attendance`

Query (`AttendanceQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |
| `date` | date |  |  |
| `month` | month |  |  |
| `employeeId` | id |  |  |
| `placeId` | id |  |  |

#### POST `/attendance/check`

Body (`CheckBody`):

`object`

#### PUT `/attendance/day`

Body (`DayEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `employeeId` | id | yes |  |
| `date` | date | yes |  |
| `status` | `present` \| `half` \| `absent` \| `leave` \| `` | yes |  |
| `inAt` | string or "" |  | default "" |
| `outAt` | string or "" |  | default "" |
| `work` | string |  | max 500 chars, default "" |
| `output` | number |  | ≥ 0 |
| `note` | string |  | max 500 chars, default "" |

#### PUT `/attendance/register`

Body (`RegisterBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `rows` | object[] | yes |  |
| `rows[].employeeId` | id | yes |  |
| `rows[].status` | `present` \| `half` \| `absent` \| `leave` | yes |  |
| `rows[].work` | string |  | max 500 chars, default "" |
| `rows[].output` | number |  | ≥ 0 |
| `rows[].note` | string |  | max 500 chars |
| `rows[].hours` | number |  | ≥ 0, ≤ 24 |

#### GET `/employees`

Query (`EmployeeListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `active` | `true` \| `false` |  |  |
| `kind` | `staff` \| `worker` |  |  |
| `payType` | `salary` \| `sales` \| `daily` \| `contract` |  |  |
| `placeId` | id |  |  |

#### POST `/employees`

Body (`EmployeeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `phone` | string |  | max 40 chars, default "" |
| `jobTitle` | string |  | max 120 chars, default "" |
| `department` | string |  | max 120 chars, default "" |
| `kind` | `staff` \| `worker` |  | default "staff" |
| `payType` | `salary` \| `sales` \| `daily` \| `contract` |  | default "salary" |
| `salary` | number |  | default 0 |
| `rate` | number |  | ≥ 0, ≤ 100, default 0 |
| `commissionOn` | `sales` \| `collection` |  | default "sales" |
| `dailyRate` | number |  |  |
| `contract` | object |  |  |
| `contract.amount` | number | yes |  |
| `contract.start` | date | yes |  |
| `contract.end` | date | yes |  |
| `contract.work` | string |  | max 500 chars, default "" |
| `joined` | date | yes |  |
| `salesTarget` | number or null |  |  |
| `address` | string |  | max 500 chars, default "" |
| `nid` | string |  | max 40 chars, default "" |
| `emergency` | string |  | max 200 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `placeId` | id |  |  |
| `managerId` | id |  |  |
| `extra` | object[] |  | default [] |
| `extra[].label` | string | yes | max 60 chars |
| `extra[].value` | string | yes | max 500 chars |
| `custom` | map |  | default {} |

#### PUT `/employees/:id`

Body (`EmployeeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `phone` | string |  | max 40 chars, default "" |
| `jobTitle` | string |  | max 120 chars, default "" |
| `department` | string |  | max 120 chars, default "" |
| `kind` | `staff` \| `worker` |  | default "staff" |
| `payType` | `salary` \| `sales` \| `daily` \| `contract` |  | default "salary" |
| `salary` | number |  | default 0 |
| `rate` | number |  | ≥ 0, ≤ 100, default 0 |
| `commissionOn` | `sales` \| `collection` |  | default "sales" |
| `dailyRate` | number |  |  |
| `contract` | object |  |  |
| `contract.amount` | number | yes |  |
| `contract.start` | date | yes |  |
| `contract.end` | date | yes |  |
| `contract.work` | string |  | max 500 chars, default "" |
| `joined` | date | yes |  |
| `salesTarget` | number or null |  |  |
| `address` | string |  | max 500 chars, default "" |
| `nid` | string |  | max 40 chars, default "" |
| `emergency` | string |  | max 200 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `placeId` | id |  |  |
| `managerId` | id |  |  |
| `extra` | object[] |  | default [] |
| `extra[].label` | string | yes | max 60 chars |
| `extra[].value` | string | yes | max 500 chars |
| `custom` | map |  | default {} |

#### POST `/employees/:id/history`

Body (`JobEventBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `kind` | `role` \| `pay` \| `department` \| `contract` \| `note` \| `transfer` |  | default "note" |
| `text` | string | yes | min 1 chars, max 1000 chars |

#### POST `/employees/:id/status`

Body (`PeopleStatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `left` | boolean | yes |  |
| `date` | date | yes |  |
| `reason` | string |  | max 500 chars |

#### GET `/leave`

Query (`LeaveListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `employeeId` | id |  |  |
| `pending` | `true` \| `false` |  |  |

#### POST `/leave`

Body (`LeaveRequestBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `casual` \| `sick` \| `annual` \| `unpaid` \| `other` | yes |  |
| `from` | date | yes |  |
| `to` | date | yes |  |
| `half` | boolean |  | default false |
| `reason` | string | yes | min 1 chars, max 500 chars |
| `employeeId` | id |  |  |

#### POST `/leave/:id/decide`

Body (`LeaveDecisionBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `approve` | boolean | yes |  |
| `answer` | string |  | max 500 chars, default "" |

#### PUT `/leave/quota`

Body (`QuotaBody`):

`map`

#### GET `/payroll`

Query (`PayrollQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month | yes |  |

#### POST `/payroll`

Body (`PayBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month | yes |  |
| `date` | date | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `lines` | object[] | yes |  |
| `lines[].employeeId` | id | yes |  |
| `lines[].kind` | `salary` \| `commission` \| `wage` \| `contract` | yes |  |
| `lines[].amount` | number | yes |  |

#### PUT `/sales-targets`

Body (`TargetsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `company` | number |  | default 0 |
| `staff` | map |  | default {} |

#### GET `/staff-transfers`

Query (`PeopleTransferListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `employeeId` | id |  |  |
| `placeId` | id |  |  |

#### POST `/staff-transfers`

Body (`PeopleTransferBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `employeeId` | id | yes |  |
| `toId` | id | yes |  |
| `date` | date | yes |  |
| `orderNo` | string |  | max 60 chars, default "" |
| `reason` | string | yes | min 1 chars, max 500 chars |
| `newRole` | string |  | max 120 chars |
| `allowance` | number |  |  |
| `note` | string |  | max 1000 chars, default "" |

#### GET `/work-reports`

Query (`ReportListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `employeeId` | id |  |  |
| `status` | `submitted` \| `reviewed` \| `approved` \| `changes` \| `withdrawn` |  |  |
| `mine` | `true` \| `false` |  |  |

#### POST `/work-reports`

Body (`ReportBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `daily` \| `weekly` \| `monthly` \| `incident` \| `other` |  | default "daily" |
| `from` | date | yes |  |
| `to` | date | yes |  |
| `title` | string | yes | min 1 chars, max 200 chars |
| `body` | string | yes | min 10 chars, max 20000 chars |
| `attachments` | object[] |  | default [] |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### PUT `/work-reports/:id`

Body (`ReportBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `daily` \| `weekly` \| `monthly` \| `incident` \| `other` |  | default "daily" |
| `from` | date | yes |  |
| `to` | date | yes |  |
| `title` | string | yes | min 1 chars, max 200 chars |
| `body` | string | yes | min 10 chars, max 20000 chars |
| `attachments` | object[] |  | default [] |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### POST `/work-reports/:id/reply`

Body (`ReplyBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `text` | string |  | max 5000 chars, default "" |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### POST `/work-reports/:id/review`

Body (`ReviewBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `status` | `reviewed` \| `approved` \| `changes` | yes |  |
| `comment` | string |  | max 5000 chars, default "" |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### POST `/workplaces`

Body (`PlaceBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `kind` | `office` \| `warehouse` \| `factory` \| `region` \| `branch` \| `other` |  | default "office" |
| `region` | string |  | max 120 chars, default "" |
| `area` | string |  | max 500 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `headId` | id |  |  |
| `headName` | string |  | max 200 chars |
| `phone` | string |  | max 40 chars, default "" |
| `hours` | string |  | max 120 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `siteId` | id |  |  |
| `lat` | number or null |  |  |
| `lng` | number or null |  |  |
| `radius` | integer or null |  |  |
| `startTime` | string or null |  |  |
| `graceMin` | integer or null |  |  |

#### PUT `/workplaces/:id`

Body (`PlaceBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `kind` | `office` \| `warehouse` \| `factory` \| `region` \| `branch` \| `other` |  | default "office" |
| `region` | string |  | max 120 chars, default "" |
| `area` | string |  | max 500 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `headId` | id |  |  |
| `headName` | string |  | max 200 chars |
| `phone` | string |  | max 40 chars, default "" |
| `hours` | string |  | max 120 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `siteId` | id |  |  |
| `lat` | number or null |  |  |
| `lng` | number or null |  |  |
| `radius` | integer or null |  |  |
| `startTime` | string or null |  |  |
| `graceMin` | integer or null |  |  |

---

## Expenses {#expenses}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/expense-accounts` | expenses: view | `useGetExpenseAccountsQuery` |  | every account with its balance (due / paid ahead) |
| POST | `/expense-accounts` | expenses: edit | `useCreateExpenseAccountMutation` | ✓ | open an account |
| GET | `/expense-accounts/:id` | expenses: view | `useGetExpenseStatementQuery` |  | statement ?upTo |
| PATCH | `/expense-accounts/:id` | expenses: edit | `useUpdateExpenseAccountMutation` |  |  |
| POST | `/expense-entries` | expenses: edit | `useAddExpenseEntryMutation` | ✓ | bill \| payment \| adjustment, with receipts |
| DELETE | `/expense-entries/:id` | expenses: edit | `useRemoveExpenseEntryMutation` | ✓ |  |
| GET | `/expenses` | expenses: view | `useGetExpensesQuery` | ✓ | one-time expenses ?head&from&to&page&size |
| POST | `/expenses` | expenses: edit | `useAddExpenseMutation` | ✓ | { date, head, details, amount, method, attachments[] } |
| GET | `/expenses/heads` | expenses: view | `useGetExpenseHeadsQuery` | ✓ | heads to choose from |
| GET | `/expenses/heads/:head` | expenses: view | `useGetExpenseHeadQuery` |  | ?from&to   ONE CLICK: every record of one head |
| GET | `/expenses/overview` | expenses: view | `useGetExpenseOverviewQuery` | ✓ | ?from&to   totals per head + due / paid ahead |
| GET | `/expenses/sales-costs` | expenses or reports: view | `useExpensesSalesCostsQuery` |  | ?from&to   costs booked from final bills + free goods at cost (docs 14 §6); expenses or reports view |

#### POST `/expense-accounts`

Body (`ExpenseAccountBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `head` | string | yes | min 1 chars, max 80 chars |
| `party` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `frequency` | `daily` \| `weekly` \| `monthly` \| `yearly` \| `variable` | yes |  |
| `amount` | number |  | default 0 |
| `start` | date | yes |  |
| `end` | null or date |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `active` | boolean |  | default true |

#### GET `/expense-accounts/:id`

Query (`StatementQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `upTo` | date |  |  |

#### PATCH `/expense-accounts/:id`

Body (`ExpenseAccountBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `head` | string | yes | min 1 chars, max 80 chars |
| `party` | string |  | max 200 chars, default "" |
| `phone` | string |  | max 40 chars, default "" |
| `frequency` | `daily` \| `weekly` \| `monthly` \| `yearly` \| `variable` | yes |  |
| `amount` | number |  | default 0 |
| `start` | date | yes |  |
| `end` | null or date |  |  |
| `note` | string |  | max 2000 chars, default "" |
| `active` | boolean |  | default true |

#### POST `/expense-entries`

Body (`ExpenseEntryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `accountId` | id | yes |  |
| `date` | date | yes |  |
| `kind` | `bill` \| `payment` \| `adjustment` | yes |  |
| `period` | string |  |  |
| `amount` | number | yes |  |
| `method` | string |  | max 40 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `attachments` | string[] |  | default [] |

#### GET `/expenses`

Query (`ExpenseListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `head` | string |  | max 80 chars |
| `from` | date |  |  |
| `to` | date |  |  |

#### POST `/expenses`

Body (`ExpenseBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `head` | string | yes | min 1 chars, max 80 chars |
| `details` | string |  | max 500 chars, default "" |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `attachments` | string[] |  | default [] |

#### GET `/expenses/heads/:head`

Query (`RangeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |

#### GET `/expenses/overview`

Query (`RangeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |

#### GET `/expenses/sales-costs`

Query (`RangeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |

---

## Cashbook, tax, fixed assets, investors and reports {#finance}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/account-transfers` | cashbook: view | `useAccountTransfersQuery` |  |  |
| POST | `/account-transfers` | cashbook: edit | `useAccountTransfersTransferMutation` | ✓ |  |
| DELETE | `/account-transfers/:id` | cashbook: edit | `useAccountTransfersRemoveTransferMutation` | ✓ |  |
| GET | `/cashbook` | cashbook: view | `useGetCashDayQuery` | ✓ |  |
| GET | `/cashbook/accounts` | cashbook: view | `useGetCashAccountsQuery` | ✓ |  |
| GET | `/cashbook/entries` | cashbook: view | `useGetCashEntriesQuery` | ✓ |  |
| PUT | `/cashbook/opening` | admin | `useCashbookOpeningMutation` | ✓ |  |
| GET | `/change-notes` | accounts or products: view | `useChangeNotesQuery` |  |  |
| POST | `/change-notes` | accounts: edit | `useChangeNotesAddNoteMutation` | ✓ |  |
| DELETE | `/change-notes/:id` | accounts: edit | `useChangeNotesRemoveNoteMutation` | ✓ |  |
| GET | `/dashboard` | dashboard: view | `useGetDashboardQuery` | ✓ |  |
| GET | `/fixed-assets` | fixed-assets or accounts: view | `useGetFixedAssetsQuery` | ✓ |  |
| POST | `/fixed-assets` | fixed-assets: edit | `useFixedAssetsCreateAssetMutation` | ✓ |  |
| DELETE | `/fixed-assets/:id` | fixed-assets: edit | `useFixedAssetsRemoveAssetMutation` | ✓ |  |
| PUT | `/fixed-assets/:id` | fixed-assets: edit | `useFixedAssetsUpdateAssetMutation` |  |  |
| POST | `/fixed-assets/:id/dispose` | fixed-assets: edit | `useFixedAssetsDisposeMutation` | ✓ | · POST /fixed-assets/:id/undo-dispose |
| POST | `/fixed-assets/:id/undo-dispose` | fixed-assets: edit | `useFixedAssetsUndoDisposeMutation` | ✓ |  |
| POST | `/fixed-assets/depreciation` | fixed-assets: edit | `useFixedAssetsRunMutation` | ✓ |  |
| POST | `/fixed-assets/depreciation/undo` | fixed-assets: edit | `useFixedAssetsUndoRunMutation` | ✓ |  |
| POST | `/investor-money` | investors: edit | `useInvestorMoneyMutation` | ✓ |  |
| DELETE | `/investor-money/:id` | investors: edit | `useInvestorMoneyRemoveTxnMutation` | ✓ |  |
| GET | `/investors` | investors: view | `useGetInvestorsQuery` | ✓ |  |
| POST | `/investors` | investors: edit | `useInvestorsCreateInvestorMutation` | ✓ |  |
| GET | `/investors/:id` | investors: view | `useInvestorsInvestorQuery` |  |  |
| PUT | `/investors/:id` | investors: edit | `useInvestorsUpdateInvestorMutation` |  |  |
| POST | `/investors/:id/status` | investors: edit | `useInvestorsInvestorStatusMutation` | ✓ |  |
| POST | `/products/cost-change` | accounts or products: edit | `useProductsCostChangeMutation` | ✓ |  |
| GET | `/profit-distributions` | investors: view | `useProfitDistributionsQuery` |  |  |
| POST | `/profit-distributions` | investors: edit | `useProfitDistributionsDistributeMutation` | ✓ |  |
| DELETE | `/profit-distributions/:id` | investors: edit | `useProfitDistributionsUndoDistributionMutation` | ✓ |  |
| GET | `/reports/payables` | suppliers or cashbook or reports or factory-orders: view | `useGetPayablesQuery` | ✓ |  |
| GET | `/reports/pnl` | reports or accounts or cashbook: view | `useGetPnlQuery` | ✓ |  |
| GET | `/reports/pnl-months` | reports or accounts or cashbook: view | `useReportsPnlMonthsQuery` |  |  |
| GET | `/reports/sales` | sales-analytics or reports or sell or dashboard: view | `useGetSalesReportQuery` | ✓ |  |
| GET | `/tax` | accounts or sell: view | `useGetTaxQuery` | ✓ |  |
| PUT | `/tax/country` | admin | `useTaxCountryMutation` | ✓ |  |
| GET | `/tax/payments` | accounts or cashbook: view | `useGetTaxPaymentsQuery` | ✓ |  |
| POST | `/tax/payments` | accounts or cashbook: edit | `useTaxPayTaxMutation` | ✓ |  |
| DELETE | `/tax/payments/:id` | accounts: edit | `useTaxRemoveTaxMutation` | ✓ |  |
| POST | `/tax/rates` | accounts: edit | `useTaxCreateRateMutation` |  |  |
| PUT | `/tax/rates/:id` | accounts: edit | `useTaxUpdateRateMutation` | ✓ |  |
| PUT | `/tax/settings` | accounts: edit | `useTaxSettingsMutation` | ✓ |  |
| GET | `/tax/vat-report` | accounts: view | `useGetVatReportQuery` | ✓ |  |

#### GET `/account-transfers`

Query (`TransferListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |

#### POST `/account-transfers`

Body (`TransferBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | string | yes | min 1 chars, max 40 chars |
| `to` | string | yes | min 1 chars, max 40 chars |
| `amount` | number | yes |  |
| `note` | string |  | max 500 chars, default "" |
| `date` | date | yes |  |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### GET `/cashbook`

Query (`CashDayQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |

#### GET `/cashbook/accounts`

Query (`CashDayQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |

#### GET `/cashbook/entries`

Query (`CashRangeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `head` | string |  | max 60 chars |
| `account` | `Cash` \| `Bank` \| `bKash` \| `Nagad` \| `Rocket` \| `Other` |  |  |

#### PUT `/cashbook/opening`

Body (`OpeningBody`):

`map`

#### GET `/change-notes`

Query (`NoteListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `area` | `vat` \| `tax` \| `costing` \| `currency` \| `expense` \| `other` |  |  |

#### POST `/change-notes`

Body (`ChangeNoteBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `area` | `vat` \| `tax` \| `costing` \| `currency` \| `expense` \| `other` |  | default "other" |
| `subject` | string | yes | min 1 chars, max 200 chars |
| `note` | string | yes | min 1 chars, max 2000 chars |
| `from` | string |  | max 200 chars |
| `to` | string |  | max 200 chars |
| `effective` | date |  |  |

#### GET `/fixed-assets`

Query (`AssetListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `status` | `active` \| `disposed` |  |  |
| `category` | string |  | max 60 chars |

#### POST `/fixed-assets`

Body (`AssetBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `category` | string |  | min 1 chars, max 60 chars, default "Other" |
| `location` | string |  | max 200 chars, default "" |
| `vendor` | string |  | max 200 chars, default "" |
| `date` | date | yes |  |
| `cost` | number | yes |  |
| `salvage` | number |  | default 0 |
| `method` | `straight` \| `declining` \| `none` |  | default "straight" |
| `lifeMonths` | integer |  | ≥ 0, ≤ 1200, default 0 |
| `rate` | number |  | ≥ 0, ≤ 100, default 0 |
| `paidFrom` | string |  | max 40 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |

#### PUT `/fixed-assets/:id`

Body (`AssetBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `category` | string |  | min 1 chars, max 60 chars, default "Other" |
| `location` | string |  | max 200 chars, default "" |
| `vendor` | string |  | max 200 chars, default "" |
| `date` | date | yes |  |
| `cost` | number | yes |  |
| `salvage` | number |  | default 0 |
| `method` | `straight` \| `declining` \| `none` |  | default "straight" |
| `lifeMonths` | integer |  | ≥ 0, ≤ 1200, default 0 |
| `rate` | number |  | ≥ 0, ≤ 100, default 0 |
| `paidFrom` | string |  | max 40 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |

#### POST `/fixed-assets/:id/dispose`

Body (`DisposeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `amount` | number |  | default 0 |
| `method` | string |  | max 40 chars, default "Cash" |
| `note` | string |  | max 500 chars, default "" |

#### POST `/fixed-assets/depreciation`

Body (`DepreciationBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month | yes |  |
| `assetId` | id |  |  |

#### POST `/fixed-assets/depreciation/undo`

Body (`DepreciationBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month | yes |  |
| `assetId` | id |  |  |

#### POST `/investor-money`

Body (`InvestorMoneyBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `investorId` | id | yes |  |
| `kind` | `invest` \| `withdraw` \| `payout` \| `reinvest` | yes |  |
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `method` | string |  | max 40 chars, default "" |
| `note` | string |  | max 500 chars, default "" |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### POST `/investors`

Body (`InvestorBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `phone` | string |  | max 40 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `joined` | date | yes |  |
| `capital` | number |  |  |
| `method` | string |  | max 40 chars, default "Cash" |
| `date` | date |  |  |

#### PUT `/investors/:id`

Body (`InvestorBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | min 1 chars, max 200 chars |
| `phone` | string |  | max 40 chars, default "" |
| `address` | string |  | max 500 chars, default "" |
| `note` | string |  | max 2000 chars, default "" |
| `joined` | date | yes |  |
| `capital` | number |  |  |
| `method` | string |  | max 40 chars, default "Cash" |
| `date` | date |  |  |

#### POST `/investors/:id/status`

Body (`InvestorStatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `status` | `active` \| `exited` | yes |  |

#### POST `/products/cost-change`

Body (`CostChangeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `productId` | id | yes |  |
| `cost` | number | yes |  |
| `note` | string | yes | min 1 chars, max 1000 chars |
| `date` | date | yes |  |

#### POST `/profit-distributions`

Body (`DistributeBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date | yes |  |
| `amount` | number | yes |  |
| `period` | string | yes | min 1 chars, max 40 chars |
| `note` | string |  | max 500 chars, default "" |

#### GET `/reports/pnl`

Query (`PnlQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month | yes |  |

#### GET `/reports/pnl-months`

Query (`PnlRangeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | month | yes |  |
| `to` | month | yes |  |

#### GET `/reports/sales`

Query (`SalesQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date | yes |  |
| `to` | date | yes |  |
| `grain` | `day` \| `month` |  | default "day" |

#### PUT `/tax/country`

Body (`CountryBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `country` | string | yes | min 2 chars, max 2 chars |
| `currency` | object | yes |  |
| `currency.code` | string | yes | min 3 chars, max 3 chars |
| `currency.symbol` | string | yes | min 1 chars, max 5 chars |
| `currency.grouping` | `lakh` \| `thousand` |  | default "thousand" |
| `note` | string |  | max 500 chars, default "" |

#### GET `/tax/payments`

Query (`TaxPaymentListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `q` | string |  | max 100 chars |
| `from` | date |  |  |
| `to` | date |  |  |
| `kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` |  |  |

#### POST `/tax/payments`

Body (`TaxPaymentBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` | yes |  |
| `period` | month | yes |  |
| `amount` | number | yes |  |
| `method` | string | yes | min 1 chars, max 40 chars |
| `ref` | string |  | max 80 chars, default "" |
| `note` | string |  | max 500 chars, default "" |
| `date` | date | yes |  |
| `attachments` | object[] |  |  |
| `attachments[].id` | id | yes |  |
| `attachments[].name` | string | yes | max 200 chars |
| `attachments[].type` | string | yes | max 100 chars |
| `attachments[].size` | integer | yes | ≥ 0, ≤ 9007199254740991 |

#### POST `/tax/rates`

Body (`TaxRateBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `rate` | object | yes |  |
| `rate.name` | string | yes | min 1 chars, max 60 chars |
| `rate.kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` | yes |  |
| `rate.rate` | number | yes | ≥ 0, ≤ 100 |
| `rate.appliesTo` | `sales` \| `purchases` \| `both` |  | default "sales" |
| `rate.active` | boolean |  | default true |
| `note` | string |  | max 1000 chars, default "" |
| `effective` | date |  |  |

#### PUT `/tax/rates/:id`

Body (`TaxRateBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `rate` | object | yes |  |
| `rate.name` | string | yes | min 1 chars, max 60 chars |
| `rate.kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` | yes |  |
| `rate.rate` | number | yes | ≥ 0, ≤ 100 |
| `rate.appliesTo` | `sales` \| `purchases` \| `both` |  | default "sales" |
| `rate.active` | boolean |  | default true |
| `note` | string |  | max 1000 chars, default "" |
| `effective` | date |  |  |

#### PUT `/tax/settings`

Body (`TaxSettingsBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `taxNo` | string |  | max 60 chars, default "" |
| `salesDefault` | id[] |  | default [] |
| `pricesIncludeTax` | boolean |  | default false |

#### GET `/tax/vat-report`

Query (`VatQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date | yes |  |
| `to` | date | yes |  |

---

## Email log {#email}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/emails` | admin | `useGetEmailsQuery` | ✓ | the email log ?status=queued\|sending\|sent\|failed&to&template&page&size |
| POST | `/emails/:id/retry` | admin | `useRetryEmailMutation` | ✓ | put a failed email back in the queue |
| POST | `/emails/test` | admin | `useSendTestEmailMutation` | ✓ | { to? } send a test email now (to yourself by default) – checks the settings |

#### GET `/emails`

Query (`EmailListQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | ≥ 1, ≤ 9007199254740991, default 1 |
| `size` | integer |  | ≥ 1, ≤ 200, default 25 |
| `status` | `queued` \| `sending` \| `sent` \| `failed` |  |  |
| `to` | string |  | max 254 chars |
| `template` | string |  | max 60 chars |

#### POST `/emails/test`

Body (`TestEmailBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `to` | string |  |  |

---

## Health and status {#health}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/health/live` | public | – |  | the process answers |
| GET | `/health/ready` | public | – |  | database, file storage and memory are fine |
| GET | `/status` | public | `useGetStatusQuery` |  | what the app's status call expects |

---

## assistant {#assistant}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/assistant` | courier or deliveries or sell: view | `useAssistantStatusQuery` |  | { ai }  whether Claude is set up (ANTHROPIC_API_KEY) |
| POST | `/assistant/chat` | signed in – reads only the role-masked books, no tools for screens the role cannot open (20 a minute) | `useAssistantChatMutation` |  | { messages: [{ role, text }] } → { reply, used, ai } |

#### POST `/assistant/chat`

Body (`ChatBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `messages` | object[] | yes |  |
| `messages[].role` | `user` \| `assistant` | yes |  |
| `messages[].text` | string | yes | min 1 chars, max 4000 chars |

---

## audit-log {#audit-log}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/audit` | admin | `useAuditListQuery` |  | admin: newest first, with the actor's name |
| GET | `/audit/actions` | admin | `useAuditActionsQuery` |  | admin: action names with counts (filter list) |

---

## books {#books}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/books` | signed in – role-masked: only the screens the role can open, costs/profit/pay per role | `useBooksSnapshotQuery` |  | signed in: the books this person may see, in the app's `Db` shape |
| POST | `/books/restore` | Superadmin | `useBooksRestoreMutation` | ✓ |  |
| GET | `/books/restore/last` | Superadmin | `useBooksLastCopyQuery` |  | Superadmin: { saved, savedAt, version, records } – the kept copy |
| POST | `/books/restore/undo` | Superadmin | `useBooksUndoMutation` |  | Superadmin: put the kept copy back (it keeps the current one first) |
| GET | `/books/version` | signed in – the version of their own role-masked books | `useBooksVersionQuery` |  | signed in: changes whenever anything changes – cheap polling |
| GET | `/export/books` | employees: view | `useExportQuery` |  | admin: the whole books as one JSON file, in the app's own format |

---

## corrections {#corrections}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| PATCH | `/account-transfers/:id` | Superadmin, or an admin granted records.edit | `useAccountTransfersEditTransferMutation` |  | (DELETE already exists for cashbook editors) |
| DELETE | `/advances/:id` | Superadmin, or an admin granted records.delete | `useAdvancesRemoveAdvanceMutation` |  |  |
| PATCH | `/advances/:id` | Superadmin, or an admin granted records.edit | `useAdvancesEditAdvanceMutation` |  |  |
| DELETE | `/collections/:id` | Superadmin, or an admin granted records.delete | `useCollectionsRemoveCollectionMutation` |  |  |
| PATCH | `/collections/:id` | Superadmin, or an admin granted records.edit | `useCollectionsEditCollectionMutation` |  |  |
| DELETE | `/expenses/:id` | Superadmin, or an admin granted records.delete | `useExpensesRemoveExpenseMutation` |  |  |
| PATCH | `/expenses/:id` | Superadmin, or an admin granted records.edit | `useExpensesEditExpenseMutation` |  |  |
| DELETE | `/factory-bills/:id` | Superadmin, or an admin granted records.delete | `useFactoryBillsRemoveFactoryBillMutation` |  |  |
| PATCH | `/factory-bills/:id` | Superadmin, or an admin granted records.edit | `useFactoryBillsEditFactoryBillMutation` |  |  |
| DELETE | `/factory-payments/:id` | Superadmin, or an admin granted records.delete | `useFactoryPaymentsRemoveFactoryPaymentMutation` |  |  |
| PATCH | `/factory-payments/:id` | Superadmin, or an admin granted records.edit | `useFactoryPaymentsEditFactoryPaymentMutation` |  |  |
| DELETE | `/payroll/runs/:id` | Superadmin, or an admin granted records.delete | `usePayrollRemovePayrollRunMutation` |  |  |
| PATCH | `/payroll/runs/:id` | Superadmin, or an admin granted records.edit | `usePayrollEditPayrollRunMutation` |  |  |
| DELETE | `/productions/:id` | Superadmin, or an admin granted records.delete | `useProductionsRemoveProductionMutation` |  | workshop run: goods out, materials back |
| DELETE | `/returns/:id` | Superadmin, or an admin granted records.delete | `useReturnsRemoveReturnMutation` |  | goods back out of stock, credit off the dealer |
| DELETE | `/stock/adjustments/:id` | Superadmin, or an admin granted records.delete | `useStockRemoveStockAdjustmentMutation` |  |  |
| DELETE | `/supplier-payments/:id` | Superadmin, or an admin granted records.delete | `useSupplierPaymentsRemoveSupplierPaymentMutation` |  |  |
| PATCH | `/supplier-payments/:id` | Superadmin, or an admin granted records.edit | `useSupplierPaymentsEditSupplierPaymentMutation` |  |  |
| PATCH | `/tax/payments/:id` | Superadmin, or an admin granted records.edit | `useTaxEditTaxPaymentMutation` |  | (DELETE already exists for accounts editors) |

#### PATCH `/account-transfers/:id`

Body (`TransferEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `from` | string |  | min 1 chars, max 40 chars |
| `to` | string |  | min 1 chars, max 40 chars |
| `amount` | number |  |  |
| `note` | string |  | max 500 chars |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/advances/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/advances/:id`

Body (`AdvanceEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `amount` | number |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/collections/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/collections/:id`

Body (`CollectionEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `amount` | number |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `invoiceId` | id or null |  |  |
| `collectedById` | id or null |  |  |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/expenses/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/expenses/:id`

Body (`ExpenseEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `head` | string |  | min 1 chars, max 80 chars |
| `details` | string |  | max 500 chars |
| `amount` | number |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/factory-bills/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/factory-bills/:id`

Body (`FactoryBillEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `billNo` | string |  | max 60 chars |
| `amount` | number |  |  |
| `receiptId` | id or null |  |  |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/factory-payments/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/factory-payments/:id`

Body (`FactoryPaymentEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `amount` | number |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `note` | string |  | max 2000 chars, default "" |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/payroll/runs/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/payroll/runs/:id`

Body (`PayrollRunEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/productions/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/returns/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/stock/adjustments/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### DELETE `/supplier-payments/:id`

Query (`RemoveQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/supplier-payments/:id`

Body (`SupplierPaymentEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `amount` | number |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `note` | string |  | max 2000 chars, default "" |
| `purchaseId` | id or null |  |  |
| `reason` | string | yes | min 3 chars, max 500 chars |

#### PATCH `/tax/payments/:id`

Body (`TaxPaymentEditBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |
| `kind` | `vat` \| `gst` \| `sales` \| `sd` \| `withholding` \| `income` \| `other` |  |  |
| `period` | month |  |  |
| `amount` | number |  |  |
| `method` | string |  | min 1 chars, max 40 chars |
| `ref` | string |  | max 80 chars |
| `note` | string |  | max 500 chars |
| `reason` | string | yes | min 3 chars, max 500 chars |

---

## home {#home}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/home` | signed in – each part filtered by the screens the role can open (stock value only with see-cost) | `useHomeGetQuery` |  | the whole home screen in one call: tiles, today's sales and cash, dues both |

---

## hooks {#hooks}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| POST | `/hooks/courier/:provider/:key` | public | `useHooksCourierMutation` |  | Steadfast / Pathao / RedX status changes (key = COURIER_WEBHOOK_KEY) |
| GET | `/hooks/whatsapp` | public | `useHooksVerifyQuery` |  | Meta's verify handshake (WHATSAPP_VERIFY_TOKEN) → the challenge |
| POST | `/hooks/whatsapp` | public | `useHooksWhatsappMutation` |  | delivery receipts, signed with WHATSAPP_APP_SECRET |

---

## insights {#insights}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/insights/cash` | insights or reports: view | `useInsightsCashQuery` |  | DSO, DIO, DPO, cash cycle, 90-day forecast |
| GET | `/insights/dealers` | insights or reports: view | `useInsightsDealersQuery` |  | RFM segments, ageing of dues, concentration |
| GET | `/insights/dealers/:id/months` | insights or reports: view | `useInsightsDealerMonthsQuery` |  |  |
| GET | `/insights/decisions` | insights or reports: view | `useInsightsDecisionsQuery` |  | the To do list, ranked |
| GET | `/insights/forecast` | insights or reports: view | `useInsightsForecastQuery` |  | sales forecast with its 80% range |
| GET | `/insights/overview` | insights or reports: view | `useInsightsOverviewQuery` |  | headline, 3-month forecast, top dealers, what moved sales |
| GET | `/insights/products` | insights or reports: view | `useInsightsProductsQuery` |  | ABC class, stock cover, turns, health per item |
| GET | `/insights/products/:id/months` | insights or reports: view | `useInsightsProductMonthsQuery` |  |  |
| GET | `/insights/suppliers` | insights or reports: view | `useInsightsSuppliersQuery` |  | spend, price rises, short deliveries, lateness |
| GET | `/insights/trade` | insights or reports: view | `useInsightsTradeQuery` |  | lead times between shipment steps, late shipments |

#### GET `/insights/dealers`

Query (`WindowQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `days` | number |  | default 90 |

#### GET `/insights/dealers/:id/months`

Query (`MonthsQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `months` | integer |  | ≥ 1, ≤ 36, default 12 |

#### GET `/insights/decisions`

Query (`WindowQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `days` | number |  | default 90 |

#### GET `/insights/forecast`

Query (`ForecastQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `ahead` | integer |  | ≥ 1, ≤ 12, default 3 |

#### GET `/insights/overview`

Query (`WindowQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `days` | number |  | default 90 |

#### GET `/insights/products`

Query (`WindowQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `days` | number |  | default 90 |

#### GET `/insights/products/:id/months`

Query (`MonthsQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `months` | integer |  | ≥ 1, ≤ 36, default 12 |

#### GET `/insights/suppliers`

Query (`WindowQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `days` | number |  | default 90 |

---

## integrations {#integrations}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| POST | `/courier/areas` | courier or deliveries or sell: view | `useCourierAreasMutation` |  | { provider?, parentId } → { areas }   (Pathao city → zone, RedX areas) |
| POST | `/courier/balance` | courier: view | `useCourierBalanceMutation` |  | { provider? } → { balance } |
| POST | `/courier/book` | Your role is view-only. | `useCourierBookMutation` |  | editor: BookRequest (+ save, invoiceId, dealerId) → { consignmentId, trackingCode, trackingUrl, status, charge?, parcelId? } |
| GET | `/courier/keys` | admin | `useCourierCourierKeysQuery` |  | admin: per courier { hints, configured, fromServer, fields } |
| PUT | `/courier/keys` | admin | `useCourierSaveCourierKeysMutation` |  | admin: { provider, values, clear? } (empty box keeps the saved value) |
| POST | `/courier/status` | courier or deliveries or sell: view | `useCourierStatusMutation` |  | { provider?, consignmentId, test? } → { status } |
| POST | `/courier/test` | admin | `useCourierTestMutation` |  | admin: { provider? } → { message }    checks the keys work |
| POST | `/courier/track` | courier or deliveries or sell: view | `useCourierTrackMutation` |  | { provider?, code, test? } |
| GET | `/messages/keys` | admin | `useMessagesMessagingKeysQuery` |  | admin: WhatsApp and SMS { hints, configured, fromServer, fields } |
| PUT | `/messages/keys` | admin | `useMessagesSaveMessagingKeysMutation` |  | admin: { channel, values, clear? } |
| POST | `/messages/reminders` | Your role is view-only. | `useMessagesRemindersMutation` |  | due reminders: dryRun=true lists who would get one (messages view); |
| POST | `/messages/send` | Your role is view-only. | `useMessagesSendMutation` |  | editor: { channel, to, text, kind?, dealerId?, name?, ref?, test? } → logged, sent or failed |
| POST | `/parcels/:id/refresh` | courier or deliveries: view | `useParcelsRefreshMutation` |  | ask the courier now; a change adds a dated event |
| POST | `/parcels/refresh` | courier or deliveries: view | `useParcelsRefreshAllMutation` |  | "Update all statuses": every parcel still on its way → { checked, changed, failed[] } |

#### POST `/courier/areas`

Body (`AreasBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  |  |
| `parentId` | string |  | max 40 chars, default "" |

#### POST `/courier/balance`

Body (`ProviderBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  |  |

#### POST `/courier/book`

Body (`BookBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  |  |
| `invoice` | string | yes | min 1 chars, max 60 chars |
| `name` | string | yes | min 1 chars, max 200 chars |
| `phone` | string | yes | min 6 chars, max 40 chars |
| `address` | string | yes | min 3 chars, max 500 chars |
| `cod` | number |  | ≥ 0, ≤ 10000000, default 0 |
| `note` | string |  | max 500 chars, default "" |
| `weight` | number |  | ≤ 10000 |
| `quantity` | integer |  | ≤ 10000 |
| `cityId` | string |  | max 40 chars |
| `zoneId` | string |  | max 40 chars |
| `areaId` | string |  | max 40 chars |
| `areaName` | string |  | max 120 chars |
| `save` | boolean |  | default false |
| `invoiceId` | id |  |  |
| `dealerId` | id |  |  |

#### PUT `/courier/keys`

Body (`CourierKeysBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` | yes |  |
| `values` | map |  | default {} |
| `clear` | boolean |  | default false |

#### POST `/courier/status`

Body (`StatusBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  |  |
| `consignmentId` | string | yes | min 1 chars, max 80 chars |
| `test` | boolean |  |  |

#### POST `/courier/test`

Body (`ProviderBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  |  |

#### POST `/courier/track`

Body (`TrackBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | `steadfast` \| `pathao` \| `redx` \| `manual` \| `demo` |  |  |
| `code` | string | yes | min 1 chars, max 80 chars |
| `test` | boolean |  |  |

#### PUT `/messages/keys`

Body (`MessagingKeysBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `channel` | `whatsapp` \| `sms` | yes |  |
| `values` | map |  | default {} |
| `clear` | boolean |  | default false |

#### POST `/messages/send`

Body (`SendBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `channel` | `whatsapp` \| `sms` | yes |  |
| `to` | string | yes | min 6 chars, max 40 chars |
| `text` | string | yes | min 1 chars, max 4000 chars |
| `kind` | `estimate` \| `invoice` \| `payment` \| `reminder` \| `occasional` \| `delivery` |  | default "occasional" |
| `dealerId` | id |  |  |
| `name` | string |  | max 200 chars |
| `ref` | string |  | max 80 chars |
| `test` | boolean |  | default false |

---

## jobs {#jobs}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/jobs` | admin | `useJobsListQuery` | ✓ |  |
| POST | `/jobs/:name/run` | admin | `useJobsRunMutation` | ✓ |  |

---

## notifications {#notifications}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/notifications` | admin | `useNotificationsListQuery` | ✓ | { items: Notice & { read }, unread, total, kinds } |
| GET | `/notifications/count` | Your role cannot change this payment. | `useNotificationsCountQuery` |  | { unread }   (the bell badge) |
| POST | `/notifications/read` | signed in – their own read marks only | `useNotificationsReadMutation` |  | { ids }        → { unread } |
| POST | `/notifications/read-all` | signed in – their own read marks only | `useMarkNoticesMutation` | ✓ | → { unread: 0 } |
| POST | `/notifications/unread` | signed in – their own read marks only | `useNotificationsUnreadMutation` |  | { ids }        → { unread } |

#### GET `/notifications`

Query (`NoticeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `unread` | `true` \| `false` |  |  |
| `kind` | `money` \| `stock` \| `delivery` \| `trade` \| `factory` \| `transport` \| `sales` \| `accounts` \| `messages` \| `people` |  |  |

#### POST `/notifications/read`

Body (`MarkReadBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `ids` | string[] | yes |  |

#### POST `/notifications/unread`

Body (`MarkReadBody`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `ids` | string[] | yes |  |

---

## samples {#samples}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/samples` | deliveries or courier or sell: view | `useSamplesStatusQuery` |  | { deliveries, sampleBills, sampleParcels } |
| DELETE | `/samples/deliveries` | deliveries: edit | `useSamplesRemoveDeliveriesMutation` | ✓ | deliveries edit: remove every sample bill, delivery, return and the sample dealer |
| POST | `/samples/deliveries` | deliveries: edit | `useSamplesLoadDeliveriesMutation` | ✓ | deliveries edit: SMP-1…6 with deliveries and returns (409 if loaded) |
| POST | `/samples/parcels` | courier: edit | `useSamplesLoadParcelsMutation` | ✓ | courier edit: 14 sample parcels; courier test mode on |

---

## views {#views}

| Method | Path | Who | Hook | Screen | What |
|---|---|---|---|---|---|
| GET | `/attendance/month` | attendance or employees: view | `useAttendanceAttendanceMonthQuery` |  |  |
| GET | `/capital/overview` | investors: view | `useCapitalCapitalOverviewQuery` |  |  |
| GET | `/capital/split` | investors: view | `useCapitalCapitalSplitQuery` |  |  |
| GET | `/cashbook/dues` | cashbook or accounts or reports: view | `useCashbookCashbookDuesQuery` |  |  |
| GET | `/courier/overview` | courier or deliveries: view | `useCourierCourierOverviewQuery` |  |  |
| GET | `/customs/overview` | customs or imports: view | `useCustomsCustomsOverviewQuery` |  |  |
| GET | `/deliveries/overview` | deliveries or sell or dealers: view | `useDeliveriesDeliveriesOverviewQuery` |  |  |
| GET | `/employees/:id/profile` | employees: view, or the person themself | `useEmployeesProfileQuery` |  |  |
| GET | `/fixed-assets/:id/schedule` | fixed-assets or accounts: view | `useFixedAssetsAssetScheduleQuery` |  |  |
| GET | `/fixed-assets/overview` | fixed-assets or accounts: view | `useFixedAssetsQuery` |  |  |
| GET | `/investors/:id/statement` | investors: view | `useInvestorsInvestorStatementQuery` |  |  |
| GET | `/leave/overview` | employees or attendance: view | `useLeaveLeaveOverviewQuery` |  |  |
| GET | `/parcels/:id` | courier or deliveries or sell: view | `useParcelsParcelQuery` |  |  |
| GET | `/people/overview` | employees or attendance: view | `usePeopleEmployeesOverviewQuery` |  | · /leave/overview · /attendance/month?month |
| GET | `/products/:id/details` | products or raw-materials or warehouse: view | `useProductsProductDetailsQuery` |  |  |
| GET | `/raw-materials/overview` | raw-materials or products or warehouse: view | `useRawMaterialsQuery` |  |  |
| GET | `/reports/chart-of-accounts` | accounts or reports: view | `useReportsChartQuery` |  |  |
| GET | `/reports/profit-months` | reports or accounts or cashbook: view | `useReportsProfitMonthsQuery` |  |  |
| GET | `/reports/sales-overview` | sales-analytics or reports or sell or dashboard: view | `useReportsSalesOverviewQuery` |  |  |
| GET | `/staff` | employees or attendance: view | `useStaffQuery` |  |  |
| GET | `/stock/overview` | products or raw-materials or warehouse: view | `useStockProductsOverviewQuery` |  |  |
| GET | `/trade/overview` | imports or trade or customs: view | `useTradeTradeOverviewQuery` |  |  |
| GET | `/transport/fleet` | transport or deliveries: view | `useTransportFleetQuery` |  |  |
| GET | `/transport/overview` | transport or deliveries: view | `useTransportTransportOverviewQuery` |  |  |
| GET | `/transport/transporters` | transport or deliveries or cashbook: view | `useTransportTransportersQuery` |  |  |
| GET | `/warehouse/expected` | warehouse or products or raw-materials or suppliers or imports or factory-orders: view | `useWarehouseExpectedQuery` |  |  |
| GET | `/warehouse/inbound` | warehouse or products or raw-materials or suppliers or imports or factory-orders: view | `useWarehouseInboundQuery` |  |  |
| GET | `/warehouse/overview` | warehouse or products or raw-materials or suppliers or imports or factory-orders: view | `useWarehouseWarehouseOverviewQuery` |  |  |
| GET | `/warehouse/sources` | warehouse or products or raw-materials or suppliers or imports or factory-orders: view | `useWarehouseSourcesQuery` |  | · /warehouse/sources/:kind/:id/stock |
| GET | `/warehouse/sources/:kind/:id/stock` | warehouse or products or raw-materials or suppliers or imports or factory-orders: view | `useWarehouseSourceStockQuery` |  |  |
| GET | `/workplaces/overview` | employees or attendance or staff-reports: view | `useWorkplacesGetOverviewQuery` |  |  |

#### GET `/attendance/month`

Query (`MonthQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month |  |  |

#### GET `/capital/split`

Query (`SplitQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `amount` | number | yes | ≤ 100000000000 |

#### GET `/customs/overview`

Query (`CustomsQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `show` | `open` \| `all` |  | default "open" |
| `q` | string |  | max 100 chars |

#### GET `/deliveries/overview`

Query (`ReturnsWindowQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `days` | integer |  | ≥ -9007199254740991, ≤ 9007199254740991, default 90 |

#### GET `/fixed-assets/overview`

Query (`MonthQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month |  |  |

#### GET `/raw-materials/overview`

Query (`RawMaterialsQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `all` \| `raw` \| `packaging` \| `gift` \| `low` \| `archived` |  | default "all" |
| `source` | `import` \| `supplier` \| `factory` \| `workshop` |  |  |
| `categoryId` | string |  | max 60 chars |
| `q` | string |  | max 100 chars |

#### GET `/reports/chart-of-accounts`

Query (`ViewsRangeQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |

#### GET `/reports/profit-months`

Query (`MonthQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month |  |  |

#### GET `/reports/sales-overview`

Query (`SalesOverviewQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `grain` | `day` \| `month` \| `year` |  | default "day" |
| `anchor` | string |  |  |

#### GET `/staff`

Query (`DayQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `date` | date |  |  |

#### GET `/stock/overview`

Query (`ProductOverviewQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `finished` \| `raw` \| `packaging` \| `gift` \| `materials` |  |  |
| `days` | integer |  | ≥ 7, ≤ 365, default 90 |

#### GET `/transport/overview`

Query (`MonthQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `month` | month |  |  |

#### GET `/warehouse/inbound`

Query (`InboundQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `from` | date |  |  |
| `to` | date |  |  |
| `kind` | `supplier` \| `factory` \| `import` \| `return` \| `workshop` |  |  |
| `month` | month |  |  |
| `siteId` | id |  |  |
| `q` | string |  | max 100 chars |

#### GET `/warehouse/sources`

Query (`SourcesQuery`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `supplier` \| `factory` \| `import` |  |  |
| `q` | string |  | max 100 chars |
