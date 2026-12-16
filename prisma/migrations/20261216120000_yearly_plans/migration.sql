
-- CreateEnum
CREATE TYPE "PlanPurchaseStatus" AS ENUM ('PENDING', 'PAID', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ShopPlan" ADD VALUE 'STANDARD';
ALTER TYPE "ShopPlan" ADD VALUE 'PRO';

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "maxStaff" INTEGER,
ADD COLUMN     "planValidUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PlanPurchase" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "plan" "ShopPlan" NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "PlanPurchaseStatus" NOT NULL DEFAULT 'PENDING',
    "gatewayOrderId" TEXT NOT NULL,
    "gatewayPaymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlanPurchase_gatewayOrderId_key" ON "PlanPurchase"("gatewayOrderId");

-- CreateIndex
CREATE INDEX "PlanPurchase_shopId_createdAt_idx" ON "PlanPurchase"("shopId", "createdAt");

-- AddForeignKey
ALTER TABLE "PlanPurchase" ADD CONSTRAINT "PlanPurchase_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Free shops get one staff login (paid and custom shops keep no limit).
UPDATE "Shop" SET "maxStaff" = 1 WHERE "plan" = 'FREE';
