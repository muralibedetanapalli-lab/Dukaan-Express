-- CreateEnum
CREATE TYPE "PlanChangeKind" AS ENUM ('TRIAL_STARTED', 'TRIAL_SWITCHED', 'TRIAL_ENDED', 'PAID', 'EXPIRED', 'REFUNDED', 'ADMIN');

-- CreateEnum
CREATE TYPE "PlanRefundStatus" AS ENUM ('REQUESTED', 'REJECTED', 'PROCESSING', 'FAILED', 'PROCESSED');

-- AlterTable
ALTER TABLE "PlanPurchase" ADD COLUMN     "refundableUntil" TIMESTAMP(3),
ADD COLUMN     "refundedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "trialEndsAt" TIMESTAMP(3),
ADD COLUMN     "trialRemindedAt" TIMESTAMP(3),
ADD COLUMN     "trialStartedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PlanChange" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "kind" "PlanChangeKind" NOT NULL,
    "fromPlan" "ShopPlan" NOT NULL,
    "toPlan" "ShopPlan" NOT NULL,
    "validUntil" TIMESTAMP(3),
    "byId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanRefund" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "baseAmount" INTEGER NOT NULL,
    "gstAmount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "PlanRefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestedById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "providerRefundId" TEXT,
    "reference" TEXT,
    "failureReason" TEXT,
    "processedAt" TIMESTAMP(3),
    "planAfter" "ShopPlan",
    "planAfterUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralFollowUp" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "termEnd" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "remindAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralFollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RenewalReminder" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "termEnd" TIMESTAMP(3) NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RenewalReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlanChange_shopId_createdAt_idx" ON "PlanChange"("shopId", "createdAt");

-- CreateIndex
CREATE INDEX "PlanChange_createdAt_idx" ON "PlanChange"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlanRefund_purchaseId_key" ON "PlanRefund"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanRefund_providerRefundId_key" ON "PlanRefund"("providerRefundId");

-- CreateIndex
CREATE INDEX "PlanRefund_status_createdAt_idx" ON "PlanRefund"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PlanRefund_processedAt_idx" ON "PlanRefund"("processedAt");

-- CreateIndex
CREATE INDEX "ReferralFollowUp_shopId_createdAt_idx" ON "ReferralFollowUp"("shopId", "createdAt");

-- CreateIndex
CREATE INDEX "ReferralFollowUp_partnerId_createdAt_idx" ON "ReferralFollowUp"("partnerId", "createdAt");

-- CreateIndex
CREATE INDEX "ReferralFollowUp_remindAt_idx" ON "ReferralFollowUp"("remindAt");

-- CreateIndex
CREATE UNIQUE INDEX "RenewalReminder_shopId_termEnd_key_key" ON "RenewalReminder"("shopId", "termEnd", "key");

-- AddForeignKey
ALTER TABLE "PlanChange" ADD CONSTRAINT "PlanChange_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanRefund" ADD CONSTRAINT "PlanRefund_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "PlanPurchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanRefund" ADD CONSTRAINT "PlanRefund_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralFollowUp" ADD CONSTRAINT "ReferralFollowUp_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "ReferralPartner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralFollowUp" ADD CONSTRAINT "ReferralFollowUp_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenewalReminder" ADD CONSTRAINT "RenewalReminder_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rewards still being checked for a shop's first paid plan wait for the 30-day money-back period too.
UPDATE "ReferralReward" r
SET "eligibleAt" = GREATEST(r."eligibleAt", p."paidAt" + interval '30 days')
FROM "PlanPurchase" p
WHERE p.id = r."planPurchaseId" AND r.status = 'PENDING' AND r.kind = 'NEW' AND p."paidAt" IS NOT NULL;
