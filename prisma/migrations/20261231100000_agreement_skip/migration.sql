-- Admin opened a billing-only shop before its agreement was signed: when, and who.
ALTER TABLE "Shop" ADD COLUMN "agreementSkippedAt" TIMESTAMP(3),
ADD COLUMN "agreementSkippedBy" TEXT;
