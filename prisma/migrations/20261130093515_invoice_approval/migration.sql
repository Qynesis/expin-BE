-- CreateEnum
CREATE TYPE "OfficeCostKind" AS ENUM ('transport', 'cod', 'loading', 'packing', 'other');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "InvoiceStatus" ADD VALUE 'pending';
ALTER TYPE "InvoiceStatus" ADD VALUE 'declined';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "invoiceId" UUID;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "decidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "decidedById" UUID,
ADD COLUMN     "decisionNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "officeNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "submittedAt" TIMESTAMPTZ(3),
ADD COLUMN     "submittedById" UUID;

-- CreateTable
CREATE TABLE "InvoiceOfficeCost" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "kind" "OfficeCostKind" NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "expenseId" UUID,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "InvoiceOfficeCost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InvoiceOfficeCost_invoiceId_idx" ON "InvoiceOfficeCost"("invoiceId");

-- CreateIndex
CREATE INDEX "Expense_invoiceId_idx" ON "Expense"("invoiceId");

-- CreateIndex
CREATE INDEX "Invoice_submittedById_idx" ON "Invoice"("submittedById");

-- AddForeignKey
ALTER TABLE "InvoiceOfficeCost" ADD CONSTRAINT "InvoiceOfficeCost_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- an office cost is always a real amount
ALTER TABLE "InvoiceOfficeCost" ADD CONSTRAINT invoice_office_cost_pos CHECK (amount > 0);
