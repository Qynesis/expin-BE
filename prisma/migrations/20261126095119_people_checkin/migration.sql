-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "leaveQuota" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "WorkDay" ADD COLUMN     "distance" INTEGER,
ADD COLUMN     "editedAt" TIMESTAMPTZ(3),
ADD COLUMN     "editedBy" TEXT,
ADD COLUMN     "inAt" VARCHAR(5),
ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "leaveId" UUID,
ADD COLUMN     "lng" DOUBLE PRECISION,
ADD COLUMN     "outAt" VARCHAR(5),
ADD COLUMN     "source" VARCHAR(10);

-- AlterTable
ALTER TABLE "WorkPlace" ADD COLUMN     "graceMin" INTEGER,
ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "lng" DOUBLE PRECISION,
ADD COLUMN     "radius" INTEGER,
ADD COLUMN     "startTime" VARCHAR(5);
