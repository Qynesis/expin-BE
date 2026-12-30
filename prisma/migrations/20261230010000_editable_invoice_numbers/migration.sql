-- Keep Invoice.no null until approval. A custom draft number reserves the same
-- namespace as a posted invoice and is released on draft removal or reset.
ALTER TABLE "Invoice" ADD COLUMN "requestedNo" VARCHAR(60);
CREATE UNIQUE INDEX invoice_reserved_number ON "Invoice" (COALESCE("no", "requestedNo"));
