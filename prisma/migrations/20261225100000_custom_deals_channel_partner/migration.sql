-- CreateEnum
CREATE TYPE "ChannelApplicationStatus" AS ENUM ('SUBMITTED', 'AGREEMENT_SENT', 'ACTIVE', 'DECLINED', 'WITHDRAWN', 'ENDED');

-- AlterEnum
ALTER TYPE "ReferralRewardKind" ADD VALUE 'CUSTOM';

-- DropForeignKey
ALTER TABLE "ReferralReward" DROP CONSTRAINT "ReferralReward_planPurchaseId_fkey";

-- AlterTable
ALTER TABLE "ReferralReward" ADD COLUMN     "baseAmount" INTEGER,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "excludedAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "invoiceNumber" TEXT,
ADD COLUMN     "paidOn" TIMESTAMP(3),
ADD COLUMN     "rateBps" INTEGER,
ADD COLUMN     "receiptNumber" TEXT,
ADD COLUMN     "receivedAmount" INTEGER,
ADD COLUMN     "reversedAmount" INTEGER,
ADD COLUMN     "sourceKey" TEXT,
ALTER COLUMN "planPurchaseId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ChannelApplication" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "status" "ChannelApplicationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "territory" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "businessName" TEXT,
    "gstin" TEXT,
    "experience" TEXT NOT NULL,
    "outletCount" INTEGER NOT NULL,
    "reason" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "details" JSONB,
    "agreementNumber" TEXT,
    "terms" JSONB,
    "sentAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "acceptedName" TEXT,
    "acceptedIp" TEXT,
    "acceptedUserAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChannelApplication_agreementNumber_key" ON "ChannelApplication"("agreementNumber");

-- CreateIndex
CREATE INDEX "ChannelApplication_partnerId_createdAt_idx" ON "ChannelApplication"("partnerId", "createdAt");

-- CreateIndex
CREATE INDEX "ChannelApplication_status_idx" ON "ChannelApplication"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralReward_sourceKey_key" ON "ReferralReward"("sourceKey");

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_planPurchaseId_fkey" FOREIGN KEY ("planPurchaseId") REFERENCES "PlanPurchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelApplication" ADD CONSTRAINT "ChannelApplication_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "ReferralPartner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

