-- Rules Prisma's schema language cannot express (docs/backend/02 §2.3 plus exin-be additions).
-- Apply once after the first `prisma migrate dev`:
--   npx prisma migrate dev --create-only --name constraints
--   paste this file into the generated migration.sql, then `npx prisma migrate dev`.

-- ---------------------------------------------------------------- money and quantities
ALTER TABLE "InvoiceLine"     ADD CONSTRAINT invoice_line_qty_pos   CHECK (qty > 0 AND price >= 0);
ALTER TABLE "QuoteLine"       ADD CONSTRAINT quote_line_qty_pos     CHECK (qty > 0 AND price >= 0);
-- docs 14: a line discount is between 0 and the line; free lines carry no price or discount
ALTER TABLE "InvoiceLine"     ADD CONSTRAINT invoice_line_discount_ok CHECK (discount >= 0 AND discount <= qty * price AND (free IS NULL OR (price = 0 AND discount = 0)));
ALTER TABLE "InvoiceLine"     ADD CONSTRAINT invoice_line_return_ok   CHECK ("returnId" IS NULL OR free = 'replacement');
ALTER TABLE "QuoteLine"       ADD CONSTRAINT quote_line_discount_ok   CHECK (discount >= 0 AND discount <= qty * price AND (free IS NULL OR (price = 0 AND discount = 0)));
ALTER TABLE "QuoteLine"       ADD CONSTRAINT quote_line_return_ok     CHECK ("returnId" IS NULL OR free = 'replacement');
ALTER TABLE "DeliveryLine"    ADD CONSTRAINT delivery_line_qty_pos  CHECK (qty > 0);
ALTER TABLE "ReturnLine"      ADD CONSTRAINT return_line_qty_pos    CHECK (qty > 0 AND price >= 0);
ALTER TABLE "Invoice"         ADD CONSTRAINT invoice_money_ok       CHECK (discount >= 0 AND received >= 0);
ALTER TABLE "SalesReturn"     ADD CONSTRAINT return_credit_ok       CHECK (credit >= 0);
ALTER TABLE "Delivery"        ADD CONSTRAINT delivery_credit_ok     CHECK (credit IS NULL OR (cancelled AND credit >= 0));
ALTER TABLE "Collection"      ADD CONSTRAINT collection_amount_pos  CHECK (amount > 0);
ALTER TABLE "FactoryPayment"  ADD CONSTRAINT factory_payment_pos    CHECK (amount > 0);
ALTER TABLE "SupplierPayment" ADD CONSTRAINT supplier_payment_pos   CHECK (amount > 0);
ALTER TABLE "FactoryReceipt"  ADD CONSTRAINT receipt_qty_ok         CHECK (qty >= 0 AND damaged >= 0);
ALTER TABLE "Expense"         ADD CONSTRAINT expense_amount_pos     CHECK (amount > 0);
ALTER TABLE "ExpenseAccount"  ADD CONSTRAINT expense_account_amount CHECK (amount >= 0);
-- bills and payments are positive; adjustments may be either sign but never zero
ALTER TABLE "ExpenseEntry"    ADD CONSTRAINT expense_entry_amount   CHECK ((kind = 'adjustment' AND amount <> 0) OR amount > 0);

-- a final bill always has a number, a draft never does
ALTER TABLE "Invoice" ADD CONSTRAINT invoice_no_when_final CHECK ((status = 'final') = (no IS NOT NULL));

-- ---------------------------------------------------------------- one company
ALTER TABLE "Company"  ADD CONSTRAINT company_single_row  CHECK (id = 1);
ALTER TABLE "BooksDoc" ADD CONSTRAINT books_doc_single_row CHECK (id = 1);

-- ---------------------------------------------------------------- accounts
-- every sign-in needs an email or a phone
ALTER TABLE "User" ADD CONSTRAINT user_has_login       CHECK (email IS NOT NULL OR phone IS NOT NULL);
ALTER TABLE "User" ADD CONSTRAINT user_email_lower     CHECK (email IS NULL OR email = lower(email));
ALTER TABLE "User" ADD CONSTRAINT user_phone_digits    CHECK (phone IS NULL OR phone ~ '^[0-9]{8,15}$');
ALTER TABLE "User" ADD CONSTRAINT user_hold_has_reason CHECK (status = 'active' OR "holdReason" IS NOT NULL);
-- exactly ONE Superadmin: the superadmin role has a fixed id (SYSTEM_ROLES in src/modules/roles/permissions.ts)
CREATE UNIQUE INDEX one_superadmin ON "User" ("roleId") WHERE "roleId" = '00000000-0000-4000-8000-000000000001';
-- the Superadmin can never be put on hold (they are the one who lifts holds)
ALTER TABLE "User" ADD CONSTRAINT superadmin_never_held
  CHECK ("roleId" <> '00000000-0000-4000-8000-000000000001' OR status = 'active');

-- ---------------------------------------------------------------- uniqueness that depends on a condition
CREATE UNIQUE INDEX product_code_unique    ON "Product" (lower(code)) WHERE code <> '';
CREATE UNIQUE INDEX product_barcode_unique ON "Product" (barcode)     WHERE barcode IS NOT NULL;
CREATE UNIQUE INDEX one_main_site          ON "WarehouseSite" ((true)) WHERE main;
-- one bill per regular expense account and period
CREATE UNIQUE INDEX expense_bill_per_period ON "ExpenseEntry" ("accountId", period) WHERE kind = 'bill';

-- Do NOT add CHECK (stock >= 0) on "Product": adjustments and workshop runs may go below zero
-- (shown as a warning). Delivery refuses negative stock in the service instead (04 §4.3).
