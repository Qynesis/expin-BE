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
