import { api } from "@/server/http";
import { addStockItem, zStockItem } from "@/server/services/stock";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zStockItem }, async ({ user, body }) => addStockItem(user, body));
