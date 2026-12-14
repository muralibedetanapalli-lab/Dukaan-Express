-- CreateEnum
CREATE TYPE "StockKind" AS ENUM ('RAW', 'MENU');

-- AlterTable
ALTER TABLE "ShopStaff" ADD COLUMN     "canBill" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canStock" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StockItem" ADD COLUMN     "kind" "StockKind" NOT NULL DEFAULT 'RAW';

-- AlterTable
ALTER TABLE "StockTransfer" ADD COLUMN     "kind" "StockKind" NOT NULL DEFAULT 'RAW';

-- AlterTable
ALTER TABLE "StockTransferItem" ADD COLUMN     "sellPrice" INTEGER;

