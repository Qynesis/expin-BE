-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "siteId" UUID;

-- AlterTable
ALTER TABLE "ShipmentCost" ADD COLUMN     "refundedOn" DATE;
