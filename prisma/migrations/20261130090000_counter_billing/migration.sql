-- Counter billing (POS), merged from TENT: shop mode, cashiers, bills, expenses, day close.
ALTER TYPE "UserRole" ADD VALUE 'CASHIER';

CREATE TYPE "ShopMode" AS ENUM ('ONLINE', 'BILLING', 'BOTH');
CREATE TYPE "BillingStyle" AS ENUM ('PRODUCTS', 'MENU');
CREATE TYPE "BillPayment" AS ENUM ('CASH', 'UPI', 'CARD', 'OTHER');
CREATE TYPE "BillStatus" AS ENUM ('PAID', 'VOID');

ALTER TABLE "Shop" ADD COLUMN "mode" "ShopMode" NOT NULL DEFAULT 'ONLINE',
ADD COLUMN "billingStyle" "BillingStyle" NOT NULL DEFAULT 'PRODUCTS',
ADD COLUMN "billSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "tokensEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "receiptFooter" TEXT;

ALTER TABLE "ShopInventory" ADD COLUMN "trackStock" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "ShopStaff" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShopStaff_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ShopStaff_userId_key" ON "ShopStaff"("userId");
CREATE INDEX "ShopStaff_shopId_idx" ON "ShopStaff"("shopId");
ALTER TABLE "ShopStaff" ADD CONSTRAINT "ShopStaff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShopStaff" ADD CONSTRAINT "ShopStaff_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Bill" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "clientId" TEXT NOT NULL,
    "token" INTEGER,
    "businessDate" TEXT NOT NULL,
    "status" "BillStatus" NOT NULL DEFAULT 'PAID',
    "itemCount" DOUBLE PRECISION NOT NULL,
    "subtotal" INTEGER NOT NULL,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL,
    "paymentMode" "BillPayment" NOT NULL,
    "cashReceived" INTEGER,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "cashierId" TEXT NOT NULL,
    "cashierName" TEXT,
    "billedAt" TIMESTAMP(3) NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,
    CONSTRAINT "Bill_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Bill_shopId_clientId_key" ON "Bill"("shopId", "clientId");
CREATE UNIQUE INDEX "Bill_shopId_number_key" ON "Bill"("shopId", "number");
CREATE INDEX "Bill_shopId_businessDate_idx" ON "Bill"("shopId", "businessDate");
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BillItem" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "inventoryId" TEXT,
    "name" TEXT NOT NULL,
    "variant" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "lineTotal" INTEGER NOT NULL,
    CONSTRAINT "BillItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BillItem_billId_idx" ON "BillItem"("billId");
CREATE INDEX "BillItem_inventoryId_idx" ON "BillItem"("inventoryId");
ALTER TABLE "BillItem" ADD CONSTRAINT "BillItem_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BillItem" ADD CONSTRAINT "BillItem_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "ShopInventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ShopExpense" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "paymentMode" "BillPayment" NOT NULL DEFAULT 'CASH',
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "ShopExpense_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ShopExpense_shopId_date_idx" ON "ShopExpense"("shopId", "date");
ALTER TABLE "ShopExpense" ADD CONSTRAINT "ShopExpense_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DayClose" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "billCount" INTEGER NOT NULL,
    "sales" INTEGER NOT NULL,
    "cash" INTEGER NOT NULL,
    "upi" INTEGER NOT NULL,
    "card" INTEGER NOT NULL,
    "other" INTEGER NOT NULL,
    "expenses" INTEGER NOT NULL,
    "cashExpenses" INTEGER NOT NULL,
    "expectedCash" INTEGER NOT NULL,
    "countedCash" INTEGER,
    "note" TEXT,
    "closedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DayClose_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DayClose_shopId_businessDate_key" ON "DayClose"("shopId", "businessDate");
ALTER TABLE "DayClose" ADD CONSTRAINT "DayClose_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
