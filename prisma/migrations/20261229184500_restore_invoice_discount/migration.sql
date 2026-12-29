-- Repair databases where the Invoice discount column is missing despite the
-- initial migration having been recorded as applied.
ALTER TABLE "Invoice"
ADD COLUMN IF NOT EXISTS "discount" DECIMAL(14,2) NOT NULL DEFAULT 0;
