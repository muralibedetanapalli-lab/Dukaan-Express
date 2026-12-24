-- AlterTable
ALTER TABLE "Dealer" ADD COLUMN     "channelPartnerId" TEXT;

-- AlterTable
ALTER TABLE "DealerPayout" ADD COLUMN     "grossAmount" INTEGER,
ADD COLUMN     "recoveredAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tdsAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tdsBps" INTEGER;

-- CreateTable
CREATE TABLE "ChannelReversal" (
    "id" TEXT NOT NULL,
    "commissionId" TEXT NOT NULL,
    "refundId" TEXT,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "payoutId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelReversal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChannelReversal_refundId_key" ON "ChannelReversal"("refundId");

-- CreateIndex
CREATE INDEX "ChannelReversal_commissionId_idx" ON "ChannelReversal"("commissionId");

-- CreateIndex
CREATE INDEX "ChannelReversal_payoutId_idx" ON "ChannelReversal"("payoutId");

-- CreateIndex
CREATE UNIQUE INDEX "Dealer_channelPartnerId_key" ON "Dealer"("channelPartnerId");

-- AddForeignKey
ALTER TABLE "Dealer" ADD CONSTRAINT "Dealer_channelPartnerId_fkey" FOREIGN KEY ("channelPartnerId") REFERENCES "ReferralPartner"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelReversal" ADD CONSTRAINT "ChannelReversal_commissionId_fkey" FOREIGN KEY ("commissionId") REFERENCES "Commission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelReversal" ADD CONSTRAINT "ChannelReversal_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelReversal" ADD CONSTRAINT "ChannelReversal_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "DealerPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

