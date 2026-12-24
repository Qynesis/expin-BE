-- docs 14: line discount, replacement and gift lines, sales-cost heads.
-- Existing rows need no backfill: discount 0, not free, no head.

-- AlterEnum
ALTER TYPE "ProductKind" ADD VALUE 'gift';

-- CreateEnum
CREATE TYPE "FreeLineKind" AS ENUM ('replacement', 'gift');

-- AlterTable
ALTER TABLE "InvoiceLine" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN "free" "FreeLineKind",
ADD COLUMN "returnId" UUID,
ADD COLUMN "givenOn" DATE;

ALTER TABLE "QuoteLine" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN "free" "FreeLineKind",
ADD COLUMN "returnId" UUID;

ALTER TABLE "InvoiceOfficeCost" ADD COLUMN "head" TEXT;

ALTER TABLE "AccountHead" ADD COLUMN "salesCost" BOOLEAN NOT NULL DEFAULT false;

-- Line rules the database keeps as well (mirrors checkLines in shared/domain/actions.ts):
-- a discount is between 0 and the line; a free line has no price and no discount.
ALTER TABLE "InvoiceLine" ADD CONSTRAINT invoice_line_discount_ok
  CHECK (discount >= 0 AND discount <= qty * price AND (free IS NULL OR (price = 0 AND discount = 0)));
ALTER TABLE "InvoiceLine" ADD CONSTRAINT invoice_line_return_ok CHECK ("returnId" IS NULL OR free = 'replacement');
ALTER TABLE "QuoteLine" ADD CONSTRAINT quote_line_discount_ok
  CHECK (discount >= 0 AND discount <= qty * price AND (free IS NULL OR (price = 0 AND discount = 0)));
ALTER TABLE "QuoteLine" ADD CONSTRAINT quote_line_return_ok CHECK ("returnId" IS NULL OR free = 'replacement');

-- free lines by kind and the returns they make good (sales-costs report, return links)
CREATE INDEX "InvoiceLine_returnId_idx" ON "InvoiceLine"("returnId") WHERE "returnId" IS NOT NULL;

-- sales facts: a line comes to qty × price less its own discount (calc/dealers.ts lineAmount)
CREATE OR REPLACE VIEW v_sale_facts AS
SELECT i.date, i.id AS "invoiceId", i."dealerId", i."soldById",
       l."productId", l.qty, l.price, l.qty * l.price - l.discount AS amount, l.qty * COALESCE(l.cost, 0) AS cost
FROM "Invoice" i JOIN "InvoiceLine" l ON l."invoiceId" = i.id
WHERE i.status = 'final' AND NOT i.sample;
