-- CreateEnum
CREATE TYPE "BillRequestKind" AS ENUM ('DISCOUNT', 'TABLE_LOWER', 'REFUND', 'CANCEL');

-- CreateEnum
CREATE TYPE "BillRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterEnum
ALTER TYPE "KhataEntryType" ADD VALUE 'REFUND';

-- AlterTable
ALTER TABLE "Bill" ADD COLUMN     "adjustReason" TEXT,
ADD COLUMN     "madeOffline" BOOLEAN,
ADD COLUMN     "orderTotal" INTEGER;

-- AlterTable
ALTER TABLE "DayClose" ADD COLUMN     "cashRefunds" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "refunds" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "billControls" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "discountLimitBps" INTEGER NOT NULL DEFAULT 500;

-- CreateTable
CREATE TABLE "BillRequest" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "kind" "BillRequestKind" NOT NULL,
    "status" "BillRequestStatus" NOT NULL DEFAULT 'PENDING',
    "clientRef" TEXT NOT NULL,
    "billClientId" TEXT,
    "billId" TEXT,
    "tableOrderId" TEXT,
    "originalTotal" INTEGER NOT NULL,
    "proposedTotal" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "requestedById" TEXT NOT NULL,
    "requestedByName" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "selfApproved" BOOLEAN NOT NULL DEFAULT false,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "BillRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillRefund" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "billId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "paymentMode" "BillPayment" NOT NULL,
    "businessDate" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "lines" JSONB,
    "restocked" BOOLEAN NOT NULL DEFAULT false,
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT NOT NULL,
    "approvedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillEvent" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "branchId" TEXT,
    "type" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "billId" TEXT,
    "billNumber" INTEGER,
    "tableOrderId" TEXT,
    "requestId" TEXT,
    "amount" INTEGER,
    "staffId" TEXT NOT NULL,
    "staffName" TEXT,
    "reason" TEXT,
    "details" JSONB,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "clientRef" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewNote" TEXT,

    CONSTRAINT "BillEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BillRequest_shopId_status_requestedAt_idx" ON "BillRequest"("shopId", "status", "requestedAt");

-- CreateIndex
CREATE INDEX "BillRequest_billId_idx" ON "BillRequest"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "BillRequest_shopId_clientRef_key" ON "BillRequest"("shopId", "clientRef");

-- CreateIndex
CREATE UNIQUE INDEX "BillRefund_requestId_key" ON "BillRefund"("requestId");

-- CreateIndex
CREATE INDEX "BillRefund_shopId_businessDate_idx" ON "BillRefund"("shopId", "businessDate");

-- CreateIndex
CREATE INDEX "BillRefund_billId_idx" ON "BillRefund"("billId");

-- CreateIndex
CREATE INDEX "BillEvent_shopId_businessDate_idx" ON "BillEvent"("shopId", "businessDate");

-- CreateIndex
CREATE INDEX "BillEvent_shopId_flagged_reviewedAt_idx" ON "BillEvent"("shopId", "flagged", "reviewedAt");

-- CreateIndex
CREATE INDEX "BillEvent_billId_idx" ON "BillEvent"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "BillEvent_shopId_clientRef_key" ON "BillEvent"("shopId", "clientRef");

-- AddForeignKey
ALTER TABLE "BillRequest" ADD CONSTRAINT "BillRequest_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillRequest" ADD CONSTRAINT "BillRequest_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillRefund" ADD CONSTRAINT "BillRefund_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillRefund" ADD CONSTRAINT "BillRefund_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillEvent" ADD CONSTRAINT "BillEvent_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────────── Locks: nobody (owner, admin or the app itself) deletes or rewrites these ─────────────

CREATE FUNCTION "dx_no_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% records are kept and can''t be deleted', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

-- Rows may only change in the columns named as trigger arguments. A linked record being removed may also blank its link.
CREATE FUNCTION "dx_only_columns"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := to_jsonb(OLD);
  n jsonb := to_jsonb(NEW);
  k text;
BEGIN
  FOR k IN SELECT jsonb_object_keys(n) LOOP
    CONTINUE WHEN n -> k IS NOT DISTINCT FROM o -> k;
    CONTINUE WHEN k = ANY (TG_ARGV);
    CONTINUE WHEN k = ANY (ARRAY['actorId', 'branchId', 'khataCustomerId', 'inventoryId', 'menuItemId', 'stockItemId']) AND n ->> k IS NULL;
    RAISE EXCEPTION '%.% can''t be changed once saved', TG_TABLE_NAME, k USING ERRCODE = 'restrict_violation';
  END LOOP;
  RETURN NEW;
END $$;

-- An issued bill can be cancelled once; a cancelled bill stays cancelled.
CREATE FUNCTION "dx_bill_status"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'VOID' AND (NEW."status", NEW."voidedAt", NEW."voidReason", NEW."voidedById") IS DISTINCT FROM (OLD."status", OLD."voidedAt", OLD."voidReason", OLD."voidedById") THEN
    RAISE EXCEPTION 'A cancelled bill can''t be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Items are written together with their bill, never added to one already issued.
CREATE FUNCTION "dx_bill_item_insert"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Bill" b WHERE b."id" = NEW."billId" AND b.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'Items can''t be added to an issued bill' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- A decision is made once.
CREATE FUNCTION "dx_request_decision"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'PENDING' AND (NEW."status", NEW."decidedById", NEW."decidedAt", NEW."decisionNote") IS DISTINCT FROM (OLD."status", OLD."decidedById", OLD."decidedAt", OLD."decisionNote") THEN
    RAISE EXCEPTION 'This request is already decided' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."usedAt" IS NOT NULL AND NEW."usedAt" IS DISTINCT FROM OLD."usedAt" THEN
    RAISE EXCEPTION 'This approval is already used' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- A review is written once.
CREATE FUNCTION "dx_event_review"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."reviewedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This is already marked as checked' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "AuditLog_no_delete" BEFORE DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "AuditLog_locked" BEFORE UPDATE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"();

CREATE TRIGGER "Bill_no_delete" BEFORE DELETE ON "Bill" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "Bill_locked" BEFORE UPDATE ON "Bill" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"('status', 'voidedAt', 'voidReason', 'voidedById');
CREATE TRIGGER "Bill_status" BEFORE UPDATE ON "Bill" FOR EACH ROW EXECUTE FUNCTION "dx_bill_status"();

CREATE TRIGGER "BillItem_no_delete" BEFORE DELETE ON "BillItem" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "BillItem_locked" BEFORE UPDATE ON "BillItem" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"();
CREATE TRIGGER "BillItem_insert" BEFORE INSERT ON "BillItem" FOR EACH ROW EXECUTE FUNCTION "dx_bill_item_insert"();

CREATE TRIGGER "BillRefund_no_delete" BEFORE DELETE ON "BillRefund" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "BillRefund_locked" BEFORE UPDATE ON "BillRefund" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"();

CREATE TRIGGER "BillRequest_no_delete" BEFORE DELETE ON "BillRequest" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "BillRequest_locked" BEFORE UPDATE ON "BillRequest" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"('status', 'decidedById', 'decidedByName', 'decidedAt', 'decisionNote', 'selfApproved', 'usedAt', 'billId');
CREATE TRIGGER "BillRequest_decision" BEFORE UPDATE ON "BillRequest" FOR EACH ROW EXECUTE FUNCTION "dx_request_decision"();

CREATE TRIGGER "BillEvent_no_delete" BEFORE DELETE ON "BillEvent" FOR EACH ROW EXECUTE FUNCTION "dx_no_delete"();
CREATE TRIGGER "BillEvent_locked" BEFORE UPDATE ON "BillEvent" FOR EACH ROW EXECUTE FUNCTION "dx_only_columns"('reviewedAt', 'reviewedById', 'reviewNote');
CREATE TRIGGER "BillEvent_review" BEFORE UPDATE ON "BillEvent" FOR EACH ROW EXECUTE FUNCTION "dx_event_review"();
