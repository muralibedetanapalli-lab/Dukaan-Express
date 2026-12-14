-- CreateEnum
CREATE TYPE "ShopPlan" AS ENUM ('FREE', 'PAID');

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "maxOutlets" INTEGER,
ADD COLUMN     "moduleAccounts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "moduleInventory" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "plan" "ShopPlan" NOT NULL DEFAULT 'PAID',
ADD COLUMN     "selfSignup" BOOLEAN NOT NULL DEFAULT false;

