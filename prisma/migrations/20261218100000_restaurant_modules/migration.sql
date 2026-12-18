
-- CreateEnum
CREATE TYPE "TableOrderStatus" AS ENUM ('OPEN', 'BILLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "KotStatus" AS ENUM ('NEW', 'PREPARING', 'READY', 'SERVED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "moduleKitchen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "moduleTables" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "moduleWaiters" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ShopStaff" ADD COLUMN     "canKitchen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "canWait" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DiningTable" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "name" TEXT NOT NULL,
    "area" TEXT NOT NULL DEFAULT '',
    "seats" INTEGER NOT NULL DEFAULT 4,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "DiningTable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TableOrder" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "tableId" TEXT,
    "tableName" TEXT NOT NULL,
    "guests" INTEGER,
    "waiterId" TEXT,
    "waiterName" TEXT,
    "status" "TableOrderStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "openedById" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "billId" TEXT,
    "cancelReason" TEXT,

    CONSTRAINT "TableOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TableOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "source" TEXT,
    "refId" TEXT,
    "name" TEXT NOT NULL,
    "variant" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "note" TEXT,
    "kotId" TEXT,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "addedById" TEXT NOT NULL,
    "addedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TableOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Kot" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "branchKey" TEXT NOT NULL DEFAULT '',
    "businessDate" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "orderId" TEXT NOT NULL,
    "tableName" TEXT NOT NULL,
    "status" "KotStatus" NOT NULL DEFAULT 'NEW',
    "sentById" TEXT NOT NULL,
    "sentByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "servedAt" TIMESTAMP(3),

    CONSTRAINT "Kot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DiningTable_shopId_branchId_deletedAt_idx" ON "DiningTable"("shopId", "branchId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TableOrder_billId_key" ON "TableOrder"("billId");

-- CreateIndex
CREATE INDEX "TableOrder_shopId_branchId_status_idx" ON "TableOrder"("shopId", "branchId", "status");

-- CreateIndex
CREATE INDEX "TableOrder_waiterId_status_idx" ON "TableOrder"("waiterId", "status");

-- CreateIndex
CREATE INDEX "TableOrderItem_orderId_idx" ON "TableOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "TableOrderItem_kotId_idx" ON "TableOrderItem"("kotId");

-- CreateIndex
CREATE INDEX "Kot_shopId_branchId_status_idx" ON "Kot"("shopId", "branchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Kot_shopId_branchKey_businessDate_number_key" ON "Kot"("shopId", "branchKey", "businessDate", "number");

-- AddForeignKey
ALTER TABLE "DiningTable" ADD CONSTRAINT "DiningTable_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiningTable" ADD CONSTRAINT "DiningTable_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "ShopBranch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableOrder" ADD CONSTRAINT "TableOrder_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableOrder" ADD CONSTRAINT "TableOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "ShopBranch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableOrder" ADD CONSTRAINT "TableOrder_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "DiningTable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableOrderItem" ADD CONSTRAINT "TableOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "TableOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableOrderItem" ADD CONSTRAINT "TableOrderItem_kotId_fkey" FOREIGN KEY ("kotId") REFERENCES "Kot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Kot" ADD CONSTRAINT "Kot_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Kot" ADD CONSTRAINT "Kot_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "ShopBranch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Kot" ADD CONSTRAINT "Kot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "TableOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

