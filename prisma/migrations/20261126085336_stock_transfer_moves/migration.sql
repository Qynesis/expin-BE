-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockMoveKind" ADD VALUE 'transfer_out';
ALTER TYPE "StockMoveKind" ADD VALUE 'transfer_in';

-- DropIndex
DROP INDEX "transfer_files";

-- DropIndex
DROP INDEX "advance_files";

-- DropIndex
DROP INDEX "collection_files";

-- DropIndex
DROP INDEX "dealer_name_trgm";

-- DropIndex
DROP INDEX "expense_files";

-- DropIndex
DROP INDEX "expense_entry_files";

-- DropIndex
DROP INDEX "factory_payment_files";

-- DropIndex
DROP INDEX "investor_txn_files";

-- DropIndex
DROP INDEX "product_name_trgm";

-- DropIndex
DROP INDEX "supplier_name_trgm";

-- DropIndex
DROP INDEX "supplier_payment_files";

-- DropIndex
DROP INDEX "tax_payment_files";

-- DropIndex
DROP INDEX "user_name_trgm";
