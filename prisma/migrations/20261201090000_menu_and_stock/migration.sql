-- Billing-only shops: a menu separate from inventory, and their own inventory (categories, stock items, history).
CREATE TYPE "StockMove" AS ENUM ('PURCHASE', 'USE', 'WASTE', 'ADJUST', 'SALE', 'RETURN');

CREATE TABLE "MenuItem" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Menu',
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "MenuItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MenuItem_shopId_deletedAt_idx" ON "MenuItem"("shopId", "deletedAt");
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "StockCategory" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StockCategory_shopId_name_key" ON "StockCategory"("shopId", "name");
ALTER TABLE "StockCategory" ADD CONSTRAINT "StockCategory_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "StockItem" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lowStockAt" DOUBLE PRECISION,
    "lastCost" INTEGER,
    "sellPrice" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "StockItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StockItem_shopId_deletedAt_idx" ON "StockItem"("shopId", "deletedAt");
ALTER TABLE "StockItem" ADD CONSTRAINT "StockItem_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StockItem" ADD CONSTRAINT "StockItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "StockCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "type" "StockMove" NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "balance" DOUBLE PRECISION NOT NULL,
    "amount" INTEGER,
    "note" TEXT,
    "expenseId" TEXT,
    "billId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StockMovement_itemId_createdAt_idx" ON "StockMovement"("itemId", "createdAt");
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StockItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BillItem" ADD COLUMN "menuItemId" TEXT, ADD COLUMN "stockItemId" TEXT;
ALTER TABLE "BillItem" ADD CONSTRAINT "BillItem_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BillItem" ADD CONSTRAINT "BillItem_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "StockItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Billing-only menu shops kept their dishes in the online product inventory until now: move them to the menu.
INSERT INTO "MenuItem" ("id", "shopId", "category", "name", "price", "available", "createdAt", "updatedAt")
SELECT 'mi_' || si."id", si."shopId", COALESCE(c."name", 'Menu'), p."name", si."sellingPrice", si."isAvailable", si."createdAt", NOW()
FROM "ShopInventory" si
JOIN "Shop" s ON s."id" = si."shopId"
JOIN "Product" p ON p."id" = si."productId"
LEFT JOIN "Category" c ON c."id" = p."categoryId"
WHERE s."mode" = 'BILLING' AND s."billingStyle" = 'MENU' AND si."deletedAt" IS NULL;
UPDATE "ShopInventory" si SET "deletedAt" = NOW()
FROM "Shop" s WHERE s."id" = si."shopId" AND s."mode" = 'BILLING' AND s."billingStyle" = 'MENU' AND si."deletedAt" IS NULL;
