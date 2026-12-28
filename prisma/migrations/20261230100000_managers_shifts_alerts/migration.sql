-- CreateEnum
CREATE TYPE "CashMoveType" AS ENUM ('IN', 'OUT');

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "alertRules" JSONB,
ADD COLUMN     "alertsOn" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cashShifts" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "managerLimit" INTEGER NOT NULL DEFAULT 50000;

-- AlterTable
ALTER TABLE "ShopStaff" ADD COLUMN     "canManage" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Bill" ADD COLUMN     "shiftId" TEXT;

-- AlterTable
ALTER TABLE "ShopExpense" ADD COLUMN     "shiftId" TEXT;

-- AlterTable
ALTER TABLE "BillRefund" ADD COLUMN     "shiftId" TEXT;

-- AlterTable
ALTER TABLE "KhataEntry" ADD COLUMN     "shiftId" TEXT;

-- CreateTable
CREATE TABLE "CashShift" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "staffId" TEXT NOT NULL,
    "staffName" TEXT,
    "clientRef" TEXT NOT NULL,
    "openingCash" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closedByName" TEXT,
    "totals" JSONB,
    "expectedCash" INTEGER,
    "firstCount" INTEGER,
    "countedCash" INTEGER,
    "difference" INTEGER,
    "reason" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedBy" TEXT,
    "reviewNote" TEXT,

    CONSTRAINT "CashShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashMove" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "type" "CashMoveType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "billId" TEXT,
    "clientRef" TEXT NOT NULL,
    "byId" TEXT NOT NULL,
    "byName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopAlert" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "key" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "staffId" TEXT,
    "staffName" TEXT,
    "value" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,
    "billId" TEXT,
    "billNumber" INTEGER,
    "shiftId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedBy" TEXT,
    "reviewNote" TEXT,

    CONSTRAINT "ShopAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashShift_shopId_branchId_openedAt_idx" ON "CashShift"("shopId", "branchId", "openedAt");

-- CreateIndex
CREATE INDEX "CashShift_staffId_openedAt_idx" ON "CashShift"("staffId", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CashShift_shopId_clientRef_key" ON "CashShift"("shopId", "clientRef");

-- CreateIndex
CREATE INDEX "CashMove_shiftId_idx" ON "CashMove"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "CashMove_shopId_clientRef_key" ON "CashMove"("shopId", "clientRef");

-- CreateIndex
CREATE INDEX "ShopAlert_shopId_reviewedAt_createdAt_idx" ON "ShopAlert"("shopId", "reviewedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopAlert_shopId_key_key" ON "ShopAlert"("shopId", "key");

-- CreateIndex
CREATE INDEX "Bill_shiftId_idx" ON "Bill"("shiftId");

-- CreateIndex
CREATE INDEX "ShopExpense_shiftId_idx" ON "ShopExpense"("shiftId");

-- CreateIndex
CREATE INDEX "BillRefund_shiftId_idx" ON "BillRefund"("shiftId");

-- CreateIndex
CREATE INDEX "KhataEntry_shiftId_idx" ON "KhataEntry"("shiftId");

-- AddForeignKey
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMove" ADD CONSTRAINT "CashMove_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMove" ADD CONSTRAINT "CashMove_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopAlert" ADD CONSTRAINT "ShopAlert_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One open shift per person at an outlet, even when two phones tap at the same moment.
CREATE UNIQUE INDEX "CashShift_one_open" ON "CashShift"("shopId", "staffId", COALESCE("branchId", '')) WHERE "closedAt" IS NULL;

ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_opening_check" CHECK ("openingCash" >= 0);
ALTER TABLE "CashMove" ADD CONSTRAINT "CashMove_amount_check" CHECK ("amount" > 0);

-- Closed once; after that only the review can be filled in, once.
CREATE FUNCTION "dx_shift_closed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."closedAt" IS NOT NULL AND (to_jsonb(NEW) - ARRAY['reviewedAt', 'reviewedById', 'reviewedBy', 'reviewNote', 'branchId']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['reviewedAt', 'reviewedById', 'reviewedBy', 'reviewNote', 'branchId']) THEN
    RAISE EXCEPTION 'This shift is closed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."firstCount" IS NOT NULL AND NEW."firstCount" IS DISTINCT FROM OLD."firstCount" THEN
    RAISE EXCEPTION 'The first count is kept' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."reviewedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This is already marked as checked' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "CashShift_no_delete" BEFORE DELETE ON "CashShift" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "CashShift_locked" BEFORE UPDATE ON "CashShift" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"('closedAt', 'closedById', 'closedByName', 'totals', 'expectedCash', 'firstCount', 'countedCash', 'difference', 'reason', 'reviewedAt', 'reviewedById', 'reviewedBy', 'reviewNote');
CREATE TRIGGER "CashShift_closed" BEFORE UPDATE ON "CashShift" FOR EACH ROW EXECUTE FUNCTION "dx_shift_closed"();

CREATE TRIGGER "CashMove_no_delete" BEFORE DELETE ON "CashMove" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "CashMove_locked" BEFORE UPDATE ON "CashMove" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"();

CREATE TRIGGER "ShopAlert_no_delete" BEFORE DELETE ON "ShopAlert" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "ShopAlert_locked" BEFORE UPDATE ON "ShopAlert" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"('reviewedAt', 'reviewedById', 'reviewedBy', 'reviewNote');
CREATE TRIGGER "ShopAlert_review" BEFORE UPDATE ON "ShopAlert" FOR EACH ROW EXECUTE FUNCTION "dx_event_review"();
