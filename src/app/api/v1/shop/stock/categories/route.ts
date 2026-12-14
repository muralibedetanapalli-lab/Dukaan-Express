import { api } from "@/server/http";
import { addStockCategory, zStockCategory } from "@/server/services/stock";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zStockCategory }, async ({ user, body }) => addStockCategory(user, body));
