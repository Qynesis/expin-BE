-- AlterTable
ALTER TABLE "StockMove" ADD COLUMN     "siteId" UUID;

-- CreateIndex
CREATE INDEX "StockMove_productId_siteId_idx" ON "StockMove"("productId", "siteId");

-- ================= prisma/sql/01_constraints.sql (raw rules, first applied here)
-- Rules Prisma's schema language cannot express (docs/backend/02 §2.3 plus exin-be additions).
-- Apply once after the first `prisma migrate dev`:
--   npx prisma migrate dev --create-only --name constraints
--   paste this file into the generated migration.sql, then `npx prisma migrate dev`.

-- ---------------------------------------------------------------- money and quantities
ALTER TABLE "InvoiceLine"     ADD CONSTRAINT invoice_line_qty_pos   CHECK (qty > 0 AND price >= 0);
ALTER TABLE "QuoteLine"       ADD CONSTRAINT quote_line_qty_pos     CHECK (qty > 0 AND price >= 0);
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

-- ================= prisma/sql/02_views.sql
-- Reporting views (docs/backend/02 §2.4). Reports read from these, so services don't load whole tables.

-- what each final bill still has to deliver, per product (closed remainders count as gone)
CREATE VIEW v_invoice_to_go AS
SELECT i.id AS "invoiceId", l."productId",
       SUM(l.qty) - COALESCE((
         SELECT SUM(dl.qty) FROM "Delivery" d JOIN "DeliveryLine" dl ON dl."deliveryId" = d.id
         WHERE d."invoiceId" = i.id AND dl."productId" = l."productId"), 0) AS "toGo"
FROM "Invoice" i JOIN "InvoiceLine" l ON l."invoiceId" = i.id
WHERE i.status = 'final' AND i."stockOnDelivery"
GROUP BY i.id, l."productId";

-- reserved = held for real bills not yet delivered; available = stock − reserved
CREATE VIEW v_product_available AS
SELECT p.id AS "productId", p.stock,
       COALESCE(SUM(t."toGo") FILTER (WHERE NOT i.sample), 0) AS reserved,
       p.stock - COALESCE(SUM(t."toGo") FILTER (WHERE NOT i.sample), 0) AS available
FROM "Product" p
LEFT JOIN v_invoice_to_go t ON t."productId" = p.id AND t."toGo" > 0
LEFT JOIN "Invoice" i ON i.id = t."invoiceId"
GROUP BY p.id, p.stock;

-- daily sales facts (mirrors saleFacts() in shared/domain/calc/sales.ts)
CREATE VIEW v_sale_facts AS
SELECT i.date, i.id AS "invoiceId", i."dealerId", i."soldById",
       l."productId", l.qty, l.price, l.qty * l.price AS amount, l.qty * COALESCE(l.cost, 0) AS cost
FROM "Invoice" i JOIN "InvoiceLine" l ON l."invoiceId" = i.id
WHERE i.status = 'final' AND NOT i.sample;

-- ================= prisma/sql/03_indexes.sql
-- Speed indexes Prisma's schema language cannot express. Plain column indexes (every foreign key,
-- every date range) are in schema.prisma; these are the expression, partial and GIN ones.
--
-- Apply with 01 and 02 (see README "Setup"). On a database that already has data, run each
-- statement with CREATE INDEX CONCURRENTLY instead, outside a transaction, so tables stay writable.

-- ---------------------------------------------------------------- barcode scanning (hot path)
-- The scan desk matches "what the scanner typed" ignoring case and spaces (scan.service.ts).
-- Without these, every beep reads the whole Product table.
CREATE INDEX product_scan_barcode ON "Product" (lower(replace(coalesce(barcode, ''), ' ', '')));
CREATE INDEX product_scan_code    ON "Product" (lower(replace(code, ' ', '')));

-- ---------------------------------------------------------------- open work, real (non-sample) rows
CREATE INDEX invoice_pending       ON "Invoice"  (date) WHERE status = 'final' AND "stockOnDelivery" AND NOT sample;
CREATE INDEX invoice_real_by_date  ON "Invoice"  (date) WHERE status = 'final' AND NOT sample;
CREATE INDEX delivery_real_by_date ON "Delivery" (date) WHERE NOT sample;
CREATE INDEX purchase_pending      ON "Purchase" (expected) WHERE pending;
CREATE INDEX product_low_stock     ON "Product"  (name) WHERE NOT archived AND "lowAt" > 0 AND stock <= "lowAt";
CREATE INDEX user_on_hold          ON "User"     ("heldAt") WHERE status = 'on_hold';

-- ---------------------------------------------------------------- search boxes (name contains …)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX dealer_name_trgm   ON "Dealer"   USING gin (name gin_trgm_ops);
CREATE INDEX product_name_trgm  ON "Product"  USING gin (name gin_trgm_ops);
CREATE INDEX supplier_name_trgm ON "Supplier" USING gin (name gin_trgm_ops);
CREATE INDEX user_name_trgm     ON "User"     USING gin (name gin_trgm_ops);

-- ---------------------------------------------------------------- receipts on payments
-- "Is this file attached anywhere?" (attachments.service.ts → isAttached) uses jsonb @>.
-- jsonb_path_ops is smaller and faster than the default for containment-only queries.
CREATE INDEX collection_files       ON "Collection"      USING gin (attachments jsonb_path_ops);
CREATE INDEX supplier_payment_files ON "SupplierPayment" USING gin (attachments jsonb_path_ops);
CREATE INDEX factory_payment_files  ON "FactoryPayment"  USING gin (attachments jsonb_path_ops);
CREATE INDEX expense_files          ON "Expense"         USING gin (attachments jsonb_path_ops);
CREATE INDEX advance_files          ON "Advance"         USING gin (attachments jsonb_path_ops);
CREATE INDEX investor_txn_files     ON "InvestorTxn"     USING gin (attachments jsonb_path_ops);
CREATE INDEX transfer_files         ON "AccountTransfer" USING gin (attachments jsonb_path_ops);
CREATE INDEX tax_payment_files      ON "TaxPayment"      USING gin (attachments jsonb_path_ops);
CREATE INDEX expense_entry_files    ON "ExpenseEntry"    USING gin (attachments jsonb_path_ops);

-- ---------------------------------------------------------------- finding slow queries
-- With shared_preload_libraries=pg_stat_statements (set in docker-compose.yml):
--   SELECT calls, round(mean_exec_time) ms, query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- ---------------------------------------------------------------- planner statistics
-- Bills and stock moves are filtered on two correlated columns; tell the planner so it estimates rows well.
CREATE STATISTICS invoice_status_date (dependencies) ON status, date FROM "Invoice";
CREATE STATISTICS stockmove_product_date (dependencies) ON "productId", date FROM "StockMove";
ANALYZE;
