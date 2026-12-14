-- CreateEnum
CREATE TYPE "KhataEntryType" AS ENUM ('CREDIT', 'PAYMENT');

-- AlterEnum
ALTER TYPE "BillPayment" ADD VALUE 'CREDIT';

-- AlterTable
ALTER TABLE "Bill" ADD COLUMN     "khataCustomerId" TEXT;

-- AlterTable
ALTER TABLE "DayClose" ADD COLUMN     "collected" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "collectedCash" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "credit" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "KhataCustomer" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "note" TEXT,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "creditLimit" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "KhataCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KhataEntry" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT,
    "type" "KhataEntryType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "paymentMode" "BillPayment",
    "billId" TEXT,
    "billNumber" INTEGER,
    "businessDate" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "KhataEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KhataCustomer_shopId_archivedAt_idx" ON "KhataCustomer"("shopId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "KhataCustomer_shopId_phone_key" ON "KhataCustomer"("shopId", "phone");

-- CreateIndex
CREATE INDEX "KhataEntry_customerId_createdAt_idx" ON "KhataEntry"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "KhataEntry_shopId_businessDate_idx" ON "KhataEntry"("shopId", "businessDate");

-- CreateIndex
CREATE INDEX "KhataEntry_billId_idx" ON "KhataEntry"("billId");

-- AddForeignKey
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_khataCustomerId_fkey" FOREIGN KEY ("khataCustomerId") REFERENCES "KhataCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KhataCustomer" ADD CONSTRAINT "KhataCustomer_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KhataEntry" ADD CONSTRAINT "KhataEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "KhataCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

