-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('active', 'on_hold');

-- CreateEnum
CREATE TYPE "ScanMode" AS ENUM ('lookup', 'factory_receive', 'purchase_receive', 'delivery', 'return_in', 'stock_count');

-- CreateEnum
CREATE TYPE "BusinessType" AS ENUM ('general', 'garments', 'food', 'machinery', 'electronics', 'toys', 'medical');

-- CreateEnum
CREATE TYPE "CustomEntity" AS ENUM ('product', 'supplier', 'dealer', 'shipment', 'factoryOrder');

-- CreateEnum
CREATE TYPE "FieldType" AS ENUM ('text', 'number', 'date', 'select');

-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('finished', 'raw', 'packaging');

-- CreateEnum
CREATE TYPE "ProductSource" AS ENUM ('supplier', 'import', 'factory', 'workshop');

-- CreateEnum
CREATE TYPE "StockMoveKind" AS ENUM ('opening', 'adjustment', 'purchase', 'import_in', 'export_out', 'factory_material_out', 'factory_material_back', 'factory_receipt', 'production_in', 'production_material_out', 'delivery', 'delivery_undo', 'return_in');

-- CreateEnum
CREATE TYPE "FactoryOrderType" AS ENUM ('material_supplied', 'direct');

-- CreateEnum
CREATE TYPE "EstimateStatus" AS ENUM ('draft', 'sent', 'approved', 'rejected', 'ordered');

-- CreateEnum
CREATE TYPE "SettlementKind" AS ENUM ('returned', 'wasted');

-- CreateEnum
CREATE TYPE "SupplierTerms" AS ENUM ('credit', 'cash');

-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('import', 'export');

-- CreateEnum
CREATE TYPE "DealerTerms" AS ENUM ('credit', 'cod');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('draft', 'final');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('draft', 'sent', 'approved', 'rejected', 'invoiced');

-- CreateEnum
CREATE TYPE "DeliveryVia" AS ENUM ('own', 'courier', 'pickup', 'hired');

-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('restock', 'damaged');

-- CreateEnum
CREATE TYPE "MessageKind" AS ENUM ('estimate', 'invoice', 'payment', 'reminder', 'occasional', 'delivery');

-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('whatsapp', 'sms');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('queued', 'sent', 'opened', 'failed');

-- CreateEnum
CREATE TYPE "VehicleType" AS ENUM ('truck', 'covered-van', 'pickup', 'van', 'motorcycle', 'boat', 'other');

-- CreateEnum
CREATE TYPE "VehicleOwnership" AS ENUM ('own', 'rented');

-- CreateEnum
CREATE TYPE "PaperKey" AS ENUM ('fitness', 'taxToken', 'insurance', 'routePermit', 'license');

-- CreateEnum
CREATE TYPE "TripPurpose" AS ENUM ('delivery', 'pickup', 'transfer', 'other');

-- CreateEnum
CREATE TYPE "TripStatus" AS ENUM ('planned', 'on-the-way', 'done', 'cancelled');

-- CreateEnum
CREATE TYPE "TransportCostKind" AS ENUM ('Fuel', 'Hire charge', 'Freight to warehouse', 'Vehicle rent', 'Driver allowance', 'Loading and unloading', 'Toll and parking', 'Repair', 'Servicing', 'Tyres and parts', 'Papers and tax', 'Insurance', 'Other');

-- CreateEnum
CREATE TYPE "CourierProvider" AS ENUM ('steadfast', 'pathao', 'redx', 'manual', 'demo');

-- CreateEnum
CREATE TYPE "PayType" AS ENUM ('salary', 'sales', 'daily', 'contract');

-- CreateEnum
CREATE TYPE "StaffKind" AS ENUM ('staff', 'worker');

-- CreateEnum
CREATE TYPE "DayStatus" AS ENUM ('present', 'half', 'absent', 'leave');

-- CreateEnum
CREATE TYPE "JobEventKind" AS ENUM ('joined', 'role', 'pay', 'department', 'contract', 'note', 'left', 'rejoined', 'transfer');

-- CreateEnum
CREATE TYPE "CommissionOn" AS ENUM ('sales', 'collection');

-- CreateEnum
CREATE TYPE "PayrollKind" AS ENUM ('salary', 'commission', 'wage', 'contract');

-- CreateEnum
CREATE TYPE "DepreciationMethod" AS ENUM ('straight', 'declining', 'none');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('active', 'disposed');

-- CreateEnum
CREATE TYPE "InvestorStatus" AS ENUM ('active', 'exited');

-- CreateEnum
CREATE TYPE "InvestorTxnKind" AS ENUM ('invest', 'withdraw', 'share', 'payout', 'reinvest');

-- CreateEnum
CREATE TYPE "TaxKind" AS ENUM ('vat', 'gst', 'sales', 'sd', 'withholding', 'income', 'other');

-- CreateEnum
CREATE TYPE "TaxAppliesTo" AS ENUM ('sales', 'purchases', 'both');

-- CreateEnum
CREATE TYPE "ChangeArea" AS ENUM ('vat', 'tax', 'costing', 'currency', 'expense', 'other');

-- CreateEnum
CREATE TYPE "ExpenseFrequency" AS ENUM ('daily', 'weekly', 'monthly', 'yearly', 'variable');

-- CreateEnum
CREATE TYPE "ExpenseEntryKind" AS ENUM ('bill', 'payment', 'adjustment');

-- CreateEnum
CREATE TYPE "IntegrationKind" AS ENUM ('courier', 'messaging');

-- CreateEnum
CREATE TYPE "LeaveKind" AS ENUM ('casual', 'sick', 'annual', 'unpaid', 'other');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('pending', 'approved', 'declined', 'cancelled');

-- CreateEnum
CREATE TYPE "PlaceKind" AS ENUM ('office', 'warehouse', 'factory', 'region', 'branch', 'other');

-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('daily', 'weekly', 'monthly', 'incident', 'other');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('submitted', 'reviewed', 'approved', 'changes', 'withdrawn');

-- CreateTable
CREATE TABLE "Company" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "tagline" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "invoicePrefix" TEXT NOT NULL DEFAULT '',
    "invoiceNote" TEXT NOT NULL DEFAULT '',
    "logoUrl" TEXT NOT NULL DEFAULT '',
    "salesTarget" DECIMAL(14,2),
    "openingCash" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "openingAccounts" JSONB NOT NULL DEFAULT '{}',
    "taxSettings" JSONB,
    "businessTypes" "BusinessType"[] DEFAULT ARRAY['general']::"BusinessType"[],
    "courierSettings" JSONB,
    "messagingSettings" JSONB,
    "booksVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "roleId" UUID NOT NULL,
    "employeeId" UUID,
    "status" "AccountStatus" NOT NULL DEFAULT 'active',
    "holdReason" TEXT,
    "heldAt" TIMESTAMPTZ(3),
    "heldBy" TEXT,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "passwordChangedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "legacyId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "tokenDigest" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT NOT NULL DEFAULT '',
    "userAgent" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "perms" JSONB NOT NULL DEFAULT '{}',
    "see" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldDef" (
    "id" UUID NOT NULL,
    "entity" "CustomEntity" NOT NULL,
    "label" TEXT NOT NULL,
    "type" "FieldType" NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "FieldDef_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counter" (
    "key" TEXT NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" UUID,
    "legacyId" TEXT,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "categoryId" UUID,
    "kind" "ProductKind" NOT NULL DEFAULT 'finished',
    "unit" TEXT NOT NULL,
    "pack" TEXT NOT NULL DEFAULT '',
    "cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "price" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "stock" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "lowAt" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "sources" "ProductSource"[] DEFAULT ARRAY[]::"ProductSource"[],
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "barcode" TEXT,
    "perCarton" DECIMAL(14,3),
    "custom" JSONB NOT NULL DEFAULT '{}',
    "legacyId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductSupplier" (
    "productId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,

    CONSTRAINT "ProductSupplier_pkey" PRIMARY KEY ("productId","supplierId")
);

-- CreateTable
CREATE TABLE "RecipeLine" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "RecipeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMove" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "kind" "StockMoveKind" NOT NULL,
    "unitCost" DECIMAL(14,2),
    "refType" TEXT NOT NULL,
    "refId" UUID NOT NULL,
    "refNo" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" UUID,

    CONSTRAINT "StockMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockAdjustment" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Production" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "extraCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Production_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionMaterial" (
    "id" UUID NOT NULL,
    "productionId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "ProductionMaterial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Factory" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "makes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "altPhone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "area" TEXT,
    "city" TEXT,
    "district" TEXT,
    "country" TEXT,
    "postCode" TEXT,
    "tradeLicense" TEXT,
    "taxNo" TEXT,
    "bank" TEXT,
    "note" TEXT,
    "legacyId" TEXT,

    CONSTRAINT "Factory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FactoryEstimate" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "factoryId" UUID NOT NULL,
    "type" "FactoryOrderType" NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "wanted" DATE,
    "validUntil" DATE,
    "note" TEXT NOT NULL DEFAULT '',
    "status" "EstimateStatus" NOT NULL DEFAULT 'draft',
    "sentOn" DATE,
    "answeredOn" DATE,
    "answer" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactoryEstimate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EstimateMaterial" (
    "id" UUID NOT NULL,
    "estimateId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "EstimateMaterial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FactoryOrder" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "factoryId" UUID NOT NULL,
    "type" "FactoryOrderType" NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "placed" DATE NOT NULL,
    "expected" DATE,
    "estimateId" UUID,
    "custom" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactoryOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderMaterial" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "given" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "OrderMaterial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FactoryReceipt" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "challan" TEXT NOT NULL DEFAULT '',
    "qty" DECIMAL(14,3) NOT NULL,
    "damaged" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "freight" DECIMAL(14,2),
    "freightInCost" BOOLEAN,
    "siteId" UUID,
    "by" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactoryReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FactoryBill" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "billNo" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "receiptId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactoryBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FactoryPayment" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactoryPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderAmendment" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "fromQty" DECIMAL(14,3) NOT NULL,
    "toQty" DECIMAL(14,3) NOT NULL,
    "fromRate" DECIMAL(14,2) NOT NULL,
    "toRate" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialSettlement" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "kind" "SettlementKind" NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Supplier" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "goods" TEXT NOT NULL DEFAULT '',
    "terms" "SupplierTerms" NOT NULL DEFAULT 'credit',
    "days" INTEGER NOT NULL DEFAULT 0,
    "opening" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "custom" JSONB NOT NULL DEFAULT '{}',
    "altPhone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "area" TEXT,
    "city" TEXT,
    "district" TEXT,
    "country" TEXT,
    "postCode" TEXT,
    "tradeLicense" TEXT,
    "taxNo" TEXT,
    "bank" TEXT,
    "note" TEXT,
    "legacyId" TEXT,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" UUID NOT NULL,
    "billNo" TEXT NOT NULL DEFAULT '',
    "supplierId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "terms" "SupplierTerms" NOT NULL,
    "tax" DECIMAL(14,2),
    "siteId" UUID,
    "pending" BOOLEAN NOT NULL DEFAULT false,
    "expected" DATE,
    "enteredBy" TEXT,
    "recvDate" DATE,
    "recvBy" TEXT,
    "recvShort" DECIMAL(14,3),
    "recvNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierPayment" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "purchaseId" UUID,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "direction" "Direction" NOT NULL,
    "party" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT '',
    "productId" UUID,
    "productName" TEXT NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "unit" TEXT NOT NULL,
    "lcNo" TEXT NOT NULL DEFAULT '',
    "bank" TEXT NOT NULL DEFAULT '',
    "usd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "rate" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(14,2),
    "custom" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trade" JSONB,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentStep" (
    "shipmentId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "date" DATE,
    "expected" DATE,
    "note" TEXT,
    "by" TEXT,

    CONSTRAINT "ShipmentStep_pkey" PRIMARY KEY ("shipmentId","key")
);

-- CreateTable
CREATE TABLE "ShipmentCost" (
    "id" UUID NOT NULL,
    "shipmentId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "group" TEXT NOT NULL DEFAULT 'other',
    "recoverable" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomsInfo" (
    "shipmentId" UUID NOT NULL,
    "hsCode" TEXT NOT NULL DEFAULT '',
    "port" TEXT NOT NULL DEFAULT '',
    "cnf" TEXT NOT NULL DEFAULT '',
    "boeNo" TEXT NOT NULL DEFAULT '',
    "boeDate" DATE,
    "container" TEXT NOT NULL DEFAULT '',
    "av" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "rates" JSONB NOT NULL DEFAULT '{}',
    "freeUntil" DATE,
    "demurragePerDay" DECIMAL(14,2),
    "stages" JSONB NOT NULL DEFAULT '{}',
    "docs" JSONB NOT NULL DEFAULT '{}',
    "stageNotes" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "CustomsInfo_pkey" PRIMARY KEY ("shipmentId")
);

-- CreateTable
CREATE TABLE "Dealer" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "owner" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "area" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "opening" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "terms" "DealerTerms" NOT NULL DEFAULT 'credit',
    "creditLimit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "days" INTEGER NOT NULL DEFAULT 0,
    "salesId" UUID,
    "courier" BOOLEAN NOT NULL DEFAULT false,
    "sample" BOOLEAN NOT NULL DEFAULT false,
    "custom" JSONB NOT NULL DEFAULT '{}',
    "legacyId" TEXT,

    CONSTRAINT "Dealer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesQuote" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "dealerId" UUID NOT NULL,
    "soldById" UUID,
    "terms" "DealerTerms" NOT NULL,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "validUntil" DATE,
    "note" TEXT NOT NULL DEFAULT '',
    "status" "QuoteStatus" NOT NULL DEFAULT 'draft',
    "sentOn" DATE,
    "answeredOn" DATE,
    "answer" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteLine" (
    "id" UUID NOT NULL,
    "quoteId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "QuoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "no" TEXT,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'draft',
    "date" DATE NOT NULL,
    "dealerId" UUID NOT NULL,
    "soldById" UUID,
    "terms" "DealerTerms" NOT NULL,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "received" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL DEFAULT 'Cash',
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "stockOnDelivery" BOOLEAN NOT NULL DEFAULT true,
    "quoteId" UUID,
    "sample" BOOLEAN NOT NULL DEFAULT false,
    "finalizedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceLine" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "name" TEXT,
    "unit" TEXT,
    "cost" DECIMAL(14,2),

    CONSTRAINT "InvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Delivery" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "invoiceId" UUID NOT NULL,
    "dealerId" UUID NOT NULL,
    "via" "DeliveryVia" NOT NULL,
    "tripId" UUID,
    "parcelId" UUID,
    "receivedBy" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "credit" DECIMAL(14,2),
    "sample" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" UUID,

    CONSTRAINT "Delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryLine" (
    "id" UUID NOT NULL,
    "deliveryId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "DeliveryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesReturn" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "invoiceId" UUID NOT NULL,
    "dealerId" UUID NOT NULL,
    "condition" "ReturnCondition" NOT NULL,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "sample" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" UUID,

    CONSTRAINT "SalesReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnLine" (
    "id" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "ReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Collection" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "dealerId" UUID NOT NULL,
    "invoiceId" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "collectedById" UUID,
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Collection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageLog" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "MessageKind" NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "to" TEXT NOT NULL,
    "dealerId" UUID,
    "name" TEXT,
    "text" TEXT NOT NULL,
    "status" "MessageStatus" NOT NULL,
    "error" TEXT,
    "ref" TEXT,
    "test" BOOLEAN NOT NULL DEFAULT false,
    "providerMessageId" TEXT,
    "sentById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "head" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "transportKind" "TransportCostKind",
    "vehicleId" UUID,
    "tripId" UUID,
    "transporter" TEXT,
    "factoryOrderId" UUID,
    "odometer" INTEGER,
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "regNo" TEXT NOT NULL DEFAULT '',
    "type" "VehicleType" NOT NULL,
    "capacity" TEXT NOT NULL DEFAULT '',
    "ownership" "VehicleOwnership" NOT NULL,
    "owner" TEXT NOT NULL DEFAULT '',
    "monthlyRent" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "driverId" UUID,
    "driverName" TEXT NOT NULL DEFAULT '',
    "driverPhone" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "serviceKm" INTEGER,
    "serviceDays" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "legacyId" TEXT,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehiclePaper" (
    "vehicleId" UUID NOT NULL,
    "key" "PaperKey" NOT NULL,
    "expiresOn" DATE NOT NULL,

    CONSTRAINT "VehiclePaper_pkey" PRIMARY KEY ("vehicleId","key")
);

-- CreateTable
CREATE TABLE "Trip" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "purpose" "TripPurpose" NOT NULL,
    "status" "TripStatus" NOT NULL DEFAULT 'planned',
    "vehicleId" UUID,
    "hireTransporter" TEXT,
    "hireVehicleNo" TEXT,
    "hireDriver" TEXT,
    "hirePhone" TEXT,
    "hireFare" DECIMAL(14,2),
    "from" TEXT NOT NULL DEFAULT '',
    "to" TEXT NOT NULL DEFAULT '',
    "dealerId" UUID,
    "invoiceId" UUID,
    "factoryOrderId" UUID,
    "shipmentId" UUID,
    "load" TEXT NOT NULL DEFAULT '',
    "kmStart" INTEGER,
    "kmEnd" INTEGER,
    "doneOn" DATE,
    "receivedBy" TEXT,
    "deliveryNote" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Advance" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "employeeId" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Advance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Employee" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "jobTitle" TEXT NOT NULL DEFAULT '',
    "payType" "PayType" NOT NULL,
    "salary" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "rate" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "commissionOn" "CommissionOn" NOT NULL DEFAULT 'sales',
    "joined" DATE NOT NULL,
    "salesTarget" DECIMAL(14,2),
    "kind" "StaffKind" NOT NULL DEFAULT 'staff',
    "department" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "nid" TEXT NOT NULL DEFAULT '',
    "emergency" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "dailyRate" DECIMAL(14,2),
    "contractAmount" DECIMAL(14,2),
    "contractStart" DATE,
    "contractEnd" DATE,
    "contractWork" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "leftOn" DATE,
    "extra" JSONB NOT NULL DEFAULT '[]',
    "custom" JSONB NOT NULL DEFAULT '{}',
    "legacyId" TEXT,
    "placeId" UUID,
    "managerId" UUID,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "date" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLine" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "kind" "PayrollKind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PayrollLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "location" TEXT NOT NULL DEFAULT '',
    "vendor" TEXT NOT NULL DEFAULT '',
    "date" DATE NOT NULL,
    "cost" DECIMAL(14,2) NOT NULL,
    "salvage" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "method" "DepreciationMethod" NOT NULL,
    "lifeMonths" INTEGER NOT NULL DEFAULT 0,
    "rate" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "paidFrom" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "status" "AssetStatus" NOT NULL DEFAULT 'active',
    "disposedOn" DATE,
    "disposalAmount" DECIMAL(14,2),
    "disposalMethod" TEXT,
    "disposalNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetDepreciation" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "AssetDepreciation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Investor" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "joined" DATE NOT NULL,
    "status" "InvestorStatus" NOT NULL DEFAULT 'active',
    "legacyId" TEXT,

    CONSTRAINT "Investor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestorTxn" (
    "id" UUID NOT NULL,
    "investorId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "InvestorTxnKind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "distributionId" UUID,
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvestorTxn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfitDistribution" (
    "id" UUID NOT NULL,
    "no" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "period" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProfitDistribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountTransfer" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxRate" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "rate" DECIMAL(7,3) NOT NULL,
    "appliesTo" "TaxAppliesTo" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "TaxRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceTax" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "rateId" UUID,
    "name" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "rate" DECIMAL(7,3) NOT NULL,
    "inclusive" BOOLEAN NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "InvoiceTax_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxPayment" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "period" CHAR(7) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "ref" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeNote" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "area" "ChangeArea" NOT NULL,
    "subject" TEXT NOT NULL,
    "from" TEXT,
    "to" TEXT,
    "note" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "effective" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChangeNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountHead" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AccountHead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseAccount" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "head" TEXT NOT NULL,
    "party" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "frequency" "ExpenseFrequency" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "start" DATE NOT NULL,
    "end" DATE,
    "note" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ExpenseAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseEntry" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "ExpenseEntryKind" NOT NULL,
    "period" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" VARCHAR(24) NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL DEFAULT '',
    "uploadedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScanLog" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" UUID,
    "mode" "ScanMode" NOT NULL,
    "ref" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "productId" UUID,
    "qty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "carton" BOOLEAN NOT NULL DEFAULT false,
    "ok" BOOLEAN NOT NULL,
    "message" TEXT NOT NULL DEFAULT '',
    "siteId" UUID,

    CONSTRAINT "ScanLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Parcel" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "invoiceId" UUID,
    "dealerId" UUID,
    "provider" "CourierProvider" NOT NULL,
    "consignmentId" TEXT NOT NULL DEFAULT '',
    "trackingCode" TEXT NOT NULL DEFAULT '',
    "trackingUrl" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "cod" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "recipientName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "weight" DECIMAL(8,3),
    "areaName" TEXT,
    "charge" DECIMAL(14,2),
    "reference" TEXT,
    "test" BOOLEAN NOT NULL DEFAULT false,
    "lastPolledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Parcel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParcelEvent" (
    "id" UUID NOT NULL,
    "parcelId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParcelEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationSecret" (
    "id" UUID NOT NULL,
    "kind" "IntegrationKind" NOT NULL,
    "provider" TEXT NOT NULL,
    "box" TEXT NOT NULL,
    "hints" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedBy" UUID,

    CONSTRAINT "IntegrationSecret_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL DEFAULT '',
    "detail" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT NOT NULL DEFAULT '',
    "requestId" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BooksDoc" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL,
    "db" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BooksDoc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "key" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "WarehouseSite" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "area" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "manager" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "capacity" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "main" BOOLEAN NOT NULL DEFAULT false,
    "code" TEXT,
    "legacyId" TEXT,

    CONSTRAINT "WarehouseSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobEvent" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "JobEventKind" NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "JobEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkDay" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" "DayStatus" NOT NULL,
    "hours" DECIMAL(5,2),
    "work" TEXT NOT NULL DEFAULT '',
    "output" DECIMAL(14,2),
    "note" TEXT,

    CONSTRAINT "WorkDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockTransfer" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "by" TEXT NOT NULL DEFAULT '',
    "lines" JSONB NOT NULL,

    CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "employeeId" UUID NOT NULL,
    "kind" "LeaveKind" NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "half" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'pending',
    "askedAt" TIMESTAMPTZ(3) NOT NULL,
    "askedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "answer" TEXT,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkPlace" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PlaceKind" NOT NULL,
    "region" TEXT NOT NULL DEFAULT '',
    "area" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "headId" UUID,
    "headName" TEXT,
    "phone" TEXT NOT NULL DEFAULT '',
    "hours" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "siteId" UUID,
    "archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "WorkPlace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffTransfer" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "employeeId" UUID NOT NULL,
    "fromId" UUID,
    "toId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "orderNo" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL,
    "newRole" TEXT,
    "allowance" DECIMAL(14,2),
    "note" TEXT NOT NULL DEFAULT '',
    "by" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "StaffTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkReport" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "employeeId" UUID NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "status" "ReportStatus" NOT NULL DEFAULT 'submitted',
    "submittedAt" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),

    CONSTRAINT "WorkReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportReply" (
    "id" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "by" TEXT NOT NULL,
    "byEmployee" UUID,
    "text" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB,
    "status" "ReportStatus",

    CONSTRAINT "ReportReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE INDEX "User_roleId_idx" ON "User"("roleId");

-- CreateIndex
CREATE INDEX "User_employeeId_idx" ON "User"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenDigest_key" ON "Session"("tokenDigest");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Role_key_key" ON "Role"("key");

-- CreateIndex
CREATE INDEX "FieldDef_entity_idx" ON "FieldDef"("entity");

-- CreateIndex
CREATE INDEX "Category_parentId_idx" ON "Category"("parentId");

-- CreateIndex
CREATE INDEX "Product_kind_archived_idx" ON "Product"("kind", "archived");

-- CreateIndex
CREATE INDEX "Product_categoryId_idx" ON "Product"("categoryId");

-- CreateIndex
CREATE INDEX "Product_name_idx" ON "Product"("name");

-- CreateIndex
CREATE INDEX "ProductSupplier_supplierId_idx" ON "ProductSupplier"("supplierId");

-- CreateIndex
CREATE INDEX "RecipeLine_materialId_idx" ON "RecipeLine"("materialId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipeLine_productId_materialId_key" ON "RecipeLine"("productId", "materialId");

-- CreateIndex
CREATE INDEX "StockMove_productId_date_idx" ON "StockMove"("productId", "date");

-- CreateIndex
CREATE INDEX "StockMove_refType_refId_idx" ON "StockMove"("refType", "refId");

-- CreateIndex
CREATE INDEX "StockAdjustment_date_idx" ON "StockAdjustment"("date");

-- CreateIndex
CREATE INDEX "StockAdjustment_productId_idx" ON "StockAdjustment"("productId");

-- CreateIndex
CREATE INDEX "Production_date_idx" ON "Production"("date");

-- CreateIndex
CREATE INDEX "Production_productId_idx" ON "Production"("productId");

-- CreateIndex
CREATE INDEX "ProductionMaterial_productionId_idx" ON "ProductionMaterial"("productionId");

-- CreateIndex
CREATE INDEX "ProductionMaterial_productId_idx" ON "ProductionMaterial"("productId");

-- CreateIndex
CREATE INDEX "Factory_name_idx" ON "Factory"("name");

-- CreateIndex
CREATE INDEX "FactoryEstimate_status_idx" ON "FactoryEstimate"("status");

-- CreateIndex
CREATE INDEX "FactoryEstimate_factoryId_idx" ON "FactoryEstimate"("factoryId");

-- CreateIndex
CREATE INDEX "FactoryEstimate_productId_idx" ON "FactoryEstimate"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "FactoryEstimate_no_key" ON "FactoryEstimate"("no");

-- CreateIndex
CREATE INDEX "EstimateMaterial_estimateId_idx" ON "EstimateMaterial"("estimateId");

-- CreateIndex
CREATE INDEX "EstimateMaterial_productId_idx" ON "EstimateMaterial"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "FactoryOrder_estimateId_key" ON "FactoryOrder"("estimateId");

-- CreateIndex
CREATE INDEX "FactoryOrder_factoryId_idx" ON "FactoryOrder"("factoryId");

-- CreateIndex
CREATE INDEX "FactoryOrder_placed_idx" ON "FactoryOrder"("placed");

-- CreateIndex
CREATE INDEX "FactoryOrder_productId_idx" ON "FactoryOrder"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "FactoryOrder_no_key" ON "FactoryOrder"("no");

-- CreateIndex
CREATE INDEX "OrderMaterial_orderId_idx" ON "OrderMaterial"("orderId");

-- CreateIndex
CREATE INDEX "OrderMaterial_productId_idx" ON "OrderMaterial"("productId");

-- CreateIndex
CREATE INDEX "FactoryReceipt_orderId_idx" ON "FactoryReceipt"("orderId");

-- CreateIndex
CREATE INDEX "FactoryBill_orderId_idx" ON "FactoryBill"("orderId");

-- CreateIndex
CREATE INDEX "FactoryBill_receiptId_idx" ON "FactoryBill"("receiptId");

-- CreateIndex
CREATE INDEX "FactoryPayment_date_idx" ON "FactoryPayment"("date");

-- CreateIndex
CREATE INDEX "FactoryPayment_orderId_idx" ON "FactoryPayment"("orderId");

-- CreateIndex
CREATE INDEX "OrderAmendment_orderId_idx" ON "OrderAmendment"("orderId");

-- CreateIndex
CREATE INDEX "MaterialSettlement_orderId_idx" ON "MaterialSettlement"("orderId");

-- CreateIndex
CREATE INDEX "MaterialSettlement_productId_idx" ON "MaterialSettlement"("productId");

-- CreateIndex
CREATE INDEX "Supplier_name_idx" ON "Supplier"("name");

-- CreateIndex
CREATE INDEX "Purchase_supplierId_date_idx" ON "Purchase"("supplierId", "date");

-- CreateIndex
CREATE INDEX "Purchase_date_idx" ON "Purchase"("date");

-- CreateIndex
CREATE INDEX "Purchase_pending_idx" ON "Purchase"("pending");

-- CreateIndex
CREATE INDEX "Purchase_productId_idx" ON "Purchase"("productId");

-- CreateIndex
CREATE INDEX "SupplierPayment_supplierId_date_idx" ON "SupplierPayment"("supplierId", "date");

-- CreateIndex
CREATE INDEX "SupplierPayment_date_idx" ON "SupplierPayment"("date");

-- CreateIndex
CREATE INDEX "SupplierPayment_purchaseId_idx" ON "SupplierPayment"("purchaseId");

-- CreateIndex
CREATE INDEX "Shipment_direction_idx" ON "Shipment"("direction");

-- CreateIndex
CREATE INDEX "Shipment_productId_idx" ON "Shipment"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_no_key" ON "Shipment"("no");

-- CreateIndex
CREATE INDEX "ShipmentCost_date_idx" ON "ShipmentCost"("date");

-- CreateIndex
CREATE INDEX "ShipmentCost_shipmentId_idx" ON "ShipmentCost"("shipmentId");

-- CreateIndex
CREATE INDEX "Dealer_name_idx" ON "Dealer"("name");

-- CreateIndex
CREATE INDEX "Dealer_area_idx" ON "Dealer"("area");

-- CreateIndex
CREATE INDEX "Dealer_salesId_idx" ON "Dealer"("salesId");

-- CreateIndex
CREATE INDEX "SalesQuote_status_idx" ON "SalesQuote"("status");

-- CreateIndex
CREATE INDEX "SalesQuote_dealerId_idx" ON "SalesQuote"("dealerId");

-- CreateIndex
CREATE INDEX "SalesQuote_soldById_idx" ON "SalesQuote"("soldById");

-- CreateIndex
CREATE UNIQUE INDEX "SalesQuote_no_key" ON "SalesQuote"("no");

-- CreateIndex
CREATE INDEX "QuoteLine_quoteId_idx" ON "QuoteLine"("quoteId");

-- CreateIndex
CREATE INDEX "QuoteLine_productId_idx" ON "QuoteLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_quoteId_key" ON "Invoice"("quoteId");

-- CreateIndex
CREATE INDEX "Invoice_dealerId_date_idx" ON "Invoice"("dealerId", "date");

-- CreateIndex
CREATE INDEX "Invoice_status_date_idx" ON "Invoice"("status", "date");

-- CreateIndex
CREATE INDEX "Invoice_soldById_idx" ON "Invoice"("soldById");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_no_key" ON "Invoice"("no");

-- CreateIndex
CREATE INDEX "InvoiceLine_invoiceId_idx" ON "InvoiceLine"("invoiceId");

-- CreateIndex
CREATE INDEX "InvoiceLine_productId_idx" ON "InvoiceLine"("productId");

-- CreateIndex
CREATE INDEX "Delivery_invoiceId_idx" ON "Delivery"("invoiceId");

-- CreateIndex
CREATE INDEX "Delivery_date_idx" ON "Delivery"("date");

-- CreateIndex
CREATE INDEX "Delivery_dealerId_idx" ON "Delivery"("dealerId");

-- CreateIndex
CREATE INDEX "Delivery_tripId_idx" ON "Delivery"("tripId");

-- CreateIndex
CREATE INDEX "Delivery_parcelId_idx" ON "Delivery"("parcelId");

-- CreateIndex
CREATE UNIQUE INDEX "Delivery_no_key" ON "Delivery"("no");

-- CreateIndex
CREATE INDEX "DeliveryLine_deliveryId_idx" ON "DeliveryLine"("deliveryId");

-- CreateIndex
CREATE INDEX "DeliveryLine_productId_idx" ON "DeliveryLine"("productId");

-- CreateIndex
CREATE INDEX "SalesReturn_invoiceId_idx" ON "SalesReturn"("invoiceId");

-- CreateIndex
CREATE INDEX "SalesReturn_dealerId_date_idx" ON "SalesReturn"("dealerId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturn_no_key" ON "SalesReturn"("no");

-- CreateIndex
CREATE INDEX "ReturnLine_returnId_idx" ON "ReturnLine"("returnId");

-- CreateIndex
CREATE INDEX "ReturnLine_productId_idx" ON "ReturnLine"("productId");

-- CreateIndex
CREATE INDEX "Collection_dealerId_date_idx" ON "Collection"("dealerId", "date");

-- CreateIndex
CREATE INDEX "Collection_date_idx" ON "Collection"("date");

-- CreateIndex
CREATE INDEX "Collection_invoiceId_idx" ON "Collection"("invoiceId");

-- CreateIndex
CREATE INDEX "Collection_collectedById_idx" ON "Collection"("collectedById");

-- CreateIndex
CREATE INDEX "MessageLog_date_idx" ON "MessageLog"("date");

-- CreateIndex
CREATE INDEX "MessageLog_dealerId_idx" ON "MessageLog"("dealerId");

-- CreateIndex
CREATE INDEX "MessageLog_providerMessageId_idx" ON "MessageLog"("providerMessageId");

-- CreateIndex
CREATE INDEX "Expense_date_idx" ON "Expense"("date");

-- CreateIndex
CREATE INDEX "Expense_head_date_idx" ON "Expense"("head", "date");

-- CreateIndex
CREATE INDEX "Expense_vehicleId_idx" ON "Expense"("vehicleId");

-- CreateIndex
CREATE INDEX "Expense_tripId_idx" ON "Expense"("tripId");

-- CreateIndex
CREATE INDEX "Expense_factoryOrderId_idx" ON "Expense"("factoryOrderId");

-- CreateIndex
CREATE INDEX "Vehicle_archived_idx" ON "Vehicle"("archived");

-- CreateIndex
CREATE INDEX "Vehicle_driverId_idx" ON "Vehicle"("driverId");

-- CreateIndex
CREATE INDEX "VehiclePaper_expiresOn_idx" ON "VehiclePaper"("expiresOn");

-- CreateIndex
CREATE INDEX "Trip_status_date_idx" ON "Trip"("status", "date");

-- CreateIndex
CREATE INDEX "Trip_vehicleId_date_idx" ON "Trip"("vehicleId", "date");

-- CreateIndex
CREATE INDEX "Trip_dealerId_idx" ON "Trip"("dealerId");

-- CreateIndex
CREATE INDEX "Trip_invoiceId_idx" ON "Trip"("invoiceId");

-- CreateIndex
CREATE INDEX "Trip_factoryOrderId_idx" ON "Trip"("factoryOrderId");

-- CreateIndex
CREATE INDEX "Trip_shipmentId_idx" ON "Trip"("shipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_no_key" ON "Trip"("no");

-- CreateIndex
CREATE INDEX "Advance_employeeId_date_idx" ON "Advance"("employeeId", "date");

-- CreateIndex
CREATE INDEX "Employee_name_idx" ON "Employee"("name");

-- CreateIndex
CREATE INDEX "PayrollRun_month_idx" ON "PayrollRun"("month");

-- CreateIndex
CREATE INDEX "PayrollLine_runId_idx" ON "PayrollLine"("runId");

-- CreateIndex
CREATE INDEX "PayrollLine_employeeId_idx" ON "PayrollLine"("employeeId");

-- CreateIndex
CREATE INDEX "FixedAsset_status_idx" ON "FixedAsset"("status");

-- CreateIndex
CREATE UNIQUE INDEX "FixedAsset_no_key" ON "FixedAsset"("no");

-- CreateIndex
CREATE INDEX "AssetDepreciation_month_idx" ON "AssetDepreciation"("month");

-- CreateIndex
CREATE UNIQUE INDEX "AssetDepreciation_assetId_month_key" ON "AssetDepreciation"("assetId", "month");

-- CreateIndex
CREATE INDEX "Investor_status_idx" ON "Investor"("status");

-- CreateIndex
CREATE INDEX "InvestorTxn_investorId_date_idx" ON "InvestorTxn"("investorId", "date");

-- CreateIndex
CREATE INDEX "InvestorTxn_distributionId_idx" ON "InvestorTxn"("distributionId");

-- CreateIndex
CREATE UNIQUE INDEX "ProfitDistribution_no_key" ON "ProfitDistribution"("no");

-- CreateIndex
CREATE INDEX "AccountTransfer_date_idx" ON "AccountTransfer"("date");

-- CreateIndex
CREATE INDEX "TaxRate_active_idx" ON "TaxRate"("active");

-- CreateIndex
CREATE INDEX "InvoiceTax_invoiceId_idx" ON "InvoiceTax"("invoiceId");

-- CreateIndex
CREATE INDEX "TaxPayment_period_idx" ON "TaxPayment"("period");

-- CreateIndex
CREATE INDEX "ChangeNote_area_date_idx" ON "ChangeNote"("area", "date");

-- CreateIndex
CREATE UNIQUE INDEX "AccountHead_name_key" ON "AccountHead"("name");

-- CreateIndex
CREATE INDEX "ExpenseAccount_active_idx" ON "ExpenseAccount"("active");

-- CreateIndex
CREATE INDEX "ExpenseEntry_accountId_date_idx" ON "ExpenseEntry"("accountId", "date");

-- CreateIndex
CREATE INDEX "StoredFile_createdAt_idx" ON "StoredFile"("createdAt");

-- CreateIndex
CREATE INDEX "ScanLog_at_idx" ON "ScanLog"("at");

-- CreateIndex
CREATE INDEX "ScanLog_mode_ref_idx" ON "ScanLog"("mode", "ref");

-- CreateIndex
CREATE INDEX "Parcel_date_idx" ON "Parcel"("date");

-- CreateIndex
CREATE INDEX "Parcel_status_idx" ON "Parcel"("status");

-- CreateIndex
CREATE INDEX "Parcel_provider_consignmentId_idx" ON "Parcel"("provider", "consignmentId");

-- CreateIndex
CREATE INDEX "Parcel_invoiceId_idx" ON "Parcel"("invoiceId");

-- CreateIndex
CREATE INDEX "Parcel_dealerId_idx" ON "Parcel"("dealerId");

-- CreateIndex
CREATE INDEX "ParcelEvent_parcelId_idx" ON "ParcelEvent"("parcelId");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationSecret_kind_provider_key" ON "IntegrationSecret"("kind", "provider");

-- CreateIndex
CREATE INDEX "AuditLog_at_idx" ON "AuditLog"("at");

-- CreateIndex
CREATE INDEX "AuditLog_action_at_idx" ON "AuditLog"("action", "at");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_at_idx" ON "AuditLog"("actorId", "at");

-- CreateIndex
CREATE INDEX "IdempotencyKey_createdAt_idx" ON "IdempotencyKey"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WarehouseSite_code_key" ON "WarehouseSite"("code");

-- CreateIndex
CREATE INDEX "JobEvent_employeeId_date_idx" ON "JobEvent"("employeeId", "date");

-- CreateIndex
CREATE INDEX "WorkDay_date_idx" ON "WorkDay"("date");

-- CreateIndex
CREATE UNIQUE INDEX "WorkDay_employeeId_date_key" ON "WorkDay"("employeeId", "date");

-- CreateIndex
CREATE INDEX "StockTransfer_date_idx" ON "StockTransfer"("date");

-- CreateIndex
CREATE UNIQUE INDEX "StockTransfer_number_key" ON "StockTransfer"("number");

-- CreateIndex
CREATE INDEX "LeaveRequest_status_idx" ON "LeaveRequest"("status");

-- CreateIndex
CREATE INDEX "LeaveRequest_employeeId_fromDate_idx" ON "LeaveRequest"("employeeId", "fromDate");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveRequest_number_key" ON "LeaveRequest"("number");

-- CreateIndex
CREATE UNIQUE INDEX "WorkPlace_name_key" ON "WorkPlace"("name");

-- CreateIndex
CREATE INDEX "StaffTransfer_employeeId_date_idx" ON "StaffTransfer"("employeeId", "date");

-- CreateIndex
CREATE INDEX "StaffTransfer_toId_date_idx" ON "StaffTransfer"("toId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "StaffTransfer_number_key" ON "StaffTransfer"("number");

-- CreateIndex
CREATE INDEX "WorkReport_status_idx" ON "WorkReport"("status");

-- CreateIndex
CREATE INDEX "WorkReport_employeeId_submittedAt_idx" ON "WorkReport"("employeeId", "submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkReport_number_key" ON "WorkReport"("number");

-- CreateIndex
CREATE INDEX "ReportReply_reportId_idx" ON "ReportReply"("reportId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductSupplier" ADD CONSTRAINT "ProductSupplier_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductSupplier" ADD CONSTRAINT "ProductSupplier_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAdjustment" ADD CONSTRAINT "StockAdjustment_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Production" ADD CONSTRAINT "Production_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionMaterial" ADD CONSTRAINT "ProductionMaterial_productionId_fkey" FOREIGN KEY ("productionId") REFERENCES "Production"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionMaterial" ADD CONSTRAINT "ProductionMaterial_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryEstimate" ADD CONSTRAINT "FactoryEstimate_factoryId_fkey" FOREIGN KEY ("factoryId") REFERENCES "Factory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryEstimate" ADD CONSTRAINT "FactoryEstimate_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EstimateMaterial" ADD CONSTRAINT "EstimateMaterial_estimateId_fkey" FOREIGN KEY ("estimateId") REFERENCES "FactoryEstimate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EstimateMaterial" ADD CONSTRAINT "EstimateMaterial_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryOrder" ADD CONSTRAINT "FactoryOrder_factoryId_fkey" FOREIGN KEY ("factoryId") REFERENCES "Factory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryOrder" ADD CONSTRAINT "FactoryOrder_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryOrder" ADD CONSTRAINT "FactoryOrder_estimateId_fkey" FOREIGN KEY ("estimateId") REFERENCES "FactoryEstimate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderMaterial" ADD CONSTRAINT "OrderMaterial_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "FactoryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderMaterial" ADD CONSTRAINT "OrderMaterial_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryReceipt" ADD CONSTRAINT "FactoryReceipt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "FactoryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryBill" ADD CONSTRAINT "FactoryBill_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "FactoryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryBill" ADD CONSTRAINT "FactoryBill_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "FactoryReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactoryPayment" ADD CONSTRAINT "FactoryPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "FactoryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderAmendment" ADD CONSTRAINT "OrderAmendment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "FactoryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialSettlement" ADD CONSTRAINT "MaterialSettlement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "FactoryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialSettlement" ADD CONSTRAINT "MaterialSettlement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentStep" ADD CONSTRAINT "ShipmentStep_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentCost" ADD CONSTRAINT "ShipmentCost_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomsInfo" ADD CONSTRAINT "CustomsInfo_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dealer" ADD CONSTRAINT "Dealer_salesId_fkey" FOREIGN KEY ("salesId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesQuote" ADD CONSTRAINT "SalesQuote_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesQuote" ADD CONSTRAINT "SalesQuote_soldById_fkey" FOREIGN KEY ("soldById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "SalesQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_soldById_fkey" FOREIGN KEY ("soldById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "SalesQuote"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_parcelId_fkey" FOREIGN KEY ("parcelId") REFERENCES "Parcel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryLine" ADD CONSTRAINT "DeliveryLine_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "Delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryLine" ADD CONSTRAINT "DeliveryLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "SalesReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_collectedById_fkey" FOREIGN KEY ("collectedById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageLog" ADD CONSTRAINT "MessageLog_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_factoryOrderId_fkey" FOREIGN KEY ("factoryOrderId") REFERENCES "FactoryOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehiclePaper" ADD CONSTRAINT "VehiclePaper_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_factoryOrderId_fkey" FOREIGN KEY ("factoryOrderId") REFERENCES "FactoryOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetDepreciation" ADD CONSTRAINT "AssetDepreciation_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "FixedAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestorTxn" ADD CONSTRAINT "InvestorTxn_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestorTxn" ADD CONSTRAINT "InvestorTxn_distributionId_fkey" FOREIGN KEY ("distributionId") REFERENCES "ProfitDistribution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceTax" ADD CONSTRAINT "InvoiceTax_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseEntry" ADD CONSTRAINT "ExpenseEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ExpenseAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Parcel" ADD CONSTRAINT "Parcel_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Parcel" ADD CONSTRAINT "Parcel_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParcelEvent" ADD CONSTRAINT "ParcelEvent_parcelId_fkey" FOREIGN KEY ("parcelId") REFERENCES "Parcel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobEvent" ADD CONSTRAINT "JobEvent_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkDay" ADD CONSTRAINT "WorkDay_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportReply" ADD CONSTRAINT "ReportReply_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "WorkReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
