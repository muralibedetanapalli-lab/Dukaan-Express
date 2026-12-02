-- Agreements are drafted at onboarding and sent only after an admin reviews them.
ALTER TYPE "AgreementStatus" ADD VALUE 'DRAFT' BEFORE 'PENDING';
ALTER TABLE "ShopAgreement" ALTER COLUMN "tokenHash" DROP NOT NULL;
ALTER TABLE "ShopAgreement" ALTER COLUMN "sentAt" DROP NOT NULL;
ALTER TABLE "ShopAgreement" ALTER COLUMN "sentAt" DROP DEFAULT;
ALTER TABLE "ShopAgreement" ALTER COLUMN "terms" DROP NOT NULL;
ALTER TABLE "ShopAgreement" ADD COLUMN "details" JSONB;
ALTER TABLE "ShopAgreement" ADD COLUMN "sentById" TEXT;
