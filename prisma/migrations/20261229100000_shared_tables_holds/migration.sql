-- CreateEnum
CREATE TYPE "HeldBillStatus" AS ENUM ('HELD', 'OPEN', 'BILLED', 'REMOVED');

-- AlterTable
ALTER TABLE "Kot" ADD COLUMN     "serveAt" TEXT;

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "tableFreeOnBill" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "TableOrder" ADD COLUMN     "party" TEXT,
ADD COLUMN     "partyShown" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TableSeating" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "tableId" TEXT,
    "tableName" TEXT NOT NULL,
    "seats" INTEGER NOT NULL,
    "main" BOOLEAN NOT NULL DEFAULT true,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "TableSeating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HeldBill" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "branchKey" TEXT NOT NULL DEFAULT '',
    "number" INTEGER NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "tableOrderId" TEXT,
    "lines" JSONB NOT NULL,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "status" "HeldBillStatus" NOT NULL DEFAULT 'HELD',
    "version" INTEGER NOT NULL DEFAULT 1,
    "heldById" TEXT NOT NULL,
    "heldByName" TEXT,
    "heldAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedById" TEXT,
    "openedByName" TEXT,
    "openedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "billId" TEXT,

    CONSTRAINT "HeldBill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TableSeating_tableId_endedAt_idx" ON "TableSeating"("tableId", "endedAt");

-- CreateIndex
CREATE INDEX "TableSeating_orderId_idx" ON "TableSeating"("orderId");

-- CreateIndex
CREATE INDEX "HeldBill_shopId_branchId_status_idx" ON "HeldBill"("shopId", "branchId", "status");

-- CreateIndex
CREATE INDEX "HeldBill_tableOrderId_idx" ON "HeldBill"("tableOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "HeldBill_shopId_clientId_key" ON "HeldBill"("shopId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "HeldBill_shopId_branchKey_number_key" ON "HeldBill"("shopId", "branchKey", "number");

-- AddForeignKey
ALTER TABLE "TableSeating" ADD CONSTRAINT "TableSeating_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "TableOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableSeating" ADD CONSTRAINT "TableSeating_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "DiningTable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HeldBill" ADD CONSTRAINT "HeldBill_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HeldBill" ADD CONSTRAINT "HeldBill_tableOrderId_fkey" FOREIGN KEY ("tableOrderId") REFERENCES "TableOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Orders open right now keep their table: the whole of it unless the number of guests is known.
UPDATE "TableOrder" SET "party" = 'A' WHERE "status" = 'OPEN' AND "tableId" IS NOT NULL;
INSERT INTO "TableSeating" ("id", "shopId", "orderId", "tableId", "tableName", "seats", "startedAt")
SELECT 'seat_' || o."id", o."shopId", o."id", o."tableId", o."tableName", COALESCE(o."guests", t."seats"), o."openedAt"
FROM "TableOrder" o JOIN "DiningTable" t ON t."id" = o."tableId"
WHERE o."status" = 'OPEN';
