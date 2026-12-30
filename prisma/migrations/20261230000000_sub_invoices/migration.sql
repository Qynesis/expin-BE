-- CreateEnum
CREATE TYPE "SubInvoiceStatus" AS ENUM ('pending', 'approved', 'declined');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "requiresWarehouse" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "warehouseId" UUID,
ADD COLUMN     "warehouseSentById" UUID,
ADD COLUMN     "warehouseSentOn" DATE;

-- AlterTable
ALTER TABLE "Delivery" ADD COLUMN     "siteId" UUID,
ADD COLUMN     "subInvoiceId" TEXT;

-- AlterTable
ALTER TABLE "Collection" ADD COLUMN     "transactionRef" VARCHAR(100);

-- CreateTable
CREATE TABLE "SubInvoice" (
    "id" TEXT NOT NULL,
    "companyId" INTEGER NOT NULL DEFAULT 1,
    "invoiceId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMPTZ(3),
    "status" "SubInvoiceStatus" NOT NULL DEFAULT 'pending',
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "SubInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubInvoiceLine" (
    "subInvoiceId" TEXT NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "SubInvoiceLine_pkey" PRIMARY KEY ("subInvoiceId","productId")
);

-- CreateIndex
CREATE INDEX "SubInvoice_invoiceId_cancelledAt_idx" ON "SubInvoice"("invoiceId", "cancelledAt");

-- CreateIndex
CREATE INDEX "Invoice_warehouseId_status_idx" ON "Invoice"("warehouseId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Delivery_subInvoiceId_key" ON "Delivery"("subInvoiceId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "WarehouseSite"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "WarehouseSite"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_subInvoiceId_fkey" FOREIGN KEY ("subInvoiceId") REFERENCES "SubInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubInvoice" ADD CONSTRAINT "SubInvoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubInvoice" ADD CONSTRAINT "SubInvoice_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubInvoice" ADD CONSTRAINT "SubInvoice_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubInvoiceLine" ADD CONSTRAINT "SubInvoiceLine_subInvoiceId_fkey" FOREIGN KEY ("subInvoiceId") REFERENCES "SubInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubInvoiceLine" ADD CONSTRAINT "SubInvoiceLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SubInvoiceLine" ADD CONSTRAINT sub_invoice_qty_positive CHECK (qty > 0);
CREATE UNIQUE INDEX collection_transaction_ref_unique
ON "Collection" ("dealerId", method, lower("transactionRef")) WHERE "transactionRef" IS NOT NULL;
