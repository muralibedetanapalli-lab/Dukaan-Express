-- CreateEnum
CREATE TYPE "ReferralPartnerStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ReferralRewardKind" AS ENUM ('NEW', 'RENEWAL', 'UPGRADE');

-- CreateEnum
CREATE TYPE "ReferralRewardStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PAID');

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'REFERRER';

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "referredAt" TIMESTAMP(3),
ADD COLUMN     "referredById" TEXT;

-- CreateTable
CREATE TABLE "ReferralPartner" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "ReferralPartnerStatus" NOT NULL DEFAULT 'ACTIVE',
    "suspendReason" TEXT,
    "termsVersion" TEXT NOT NULL,
    "termsAcceptedAt" TIMESTAMP(3) NOT NULL,
    "panEnc" TEXT,
    "panHash" TEXT,
    "panLast4" TEXT,
    "accountHolderName" TEXT,
    "accountNumberEnc" TEXT,
    "accountHash" TEXT,
    "accountLast4" TEXT,
    "ifsc" TEXT,
    "bankName" TEXT,
    "upiId" TEXT,
    "bankUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReferralPartner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralReward" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "planPurchaseId" TEXT NOT NULL,
    "kind" "ReferralRewardKind" NOT NULL,
    "plan" "ShopPlan" NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "ReferralRewardStatus" NOT NULL DEFAULT 'PENDING',
    "eligibleAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "reason" TEXT,
    "payoutId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "recoveredInId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralReward_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralPayout" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "grossAmount" INTEGER NOT NULL,
    "recoveredAmount" INTEGER NOT NULL DEFAULT 0,
    "tdsBps" INTEGER NOT NULL,
    "tdsAmount" INTEGER NOT NULL,
    "netAmount" INTEGER NOT NULL,
    "bankSnapshot" JSONB NOT NULL,
    "panLast4" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "payoutMethod" TEXT NOT NULL,
    "proofUrl" TEXT,
    "notes" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReferralPartner_userId_key" ON "ReferralPartner"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralPartner_code_key" ON "ReferralPartner"("code");

-- CreateIndex
CREATE INDEX "ReferralPartner_panHash_idx" ON "ReferralPartner"("panHash");

-- CreateIndex
CREATE INDEX "ReferralPartner_accountHash_idx" ON "ReferralPartner"("accountHash");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralReward_planPurchaseId_key" ON "ReferralReward"("planPurchaseId");

-- CreateIndex
CREATE INDEX "ReferralReward_partnerId_status_idx" ON "ReferralReward"("partnerId", "status");

-- CreateIndex
CREATE INDEX "ReferralReward_shopId_idx" ON "ReferralReward"("shopId");

-- CreateIndex
CREATE INDEX "ReferralReward_status_eligibleAt_idx" ON "ReferralReward"("status", "eligibleAt");

-- CreateIndex
CREATE INDEX "ReferralPayout_partnerId_paidAt_idx" ON "ReferralPayout"("partnerId", "paidAt");

-- CreateIndex
CREATE INDEX "Shop_referredById_idx" ON "Shop"("referredById");

-- AddForeignKey
ALTER TABLE "Shop" ADD CONSTRAINT "Shop_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "ReferralPartner"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralPartner" ADD CONSTRAINT "ReferralPartner_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "ReferralPartner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_planPurchaseId_fkey" FOREIGN KEY ("planPurchaseId") REFERENCES "PlanPurchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "ReferralPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_recoveredInId_fkey" FOREIGN KEY ("recoveredInId") REFERENCES "ReferralPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralPayout" ADD CONSTRAINT "ReferralPayout_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "ReferralPartner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

