import { api } from "@/server/http";
import { deleteStockItem, stockHistory, updateStockItem, zStockItemUpdate } from "@/server/services/stock";

export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user, params }) => stockHistory(user, params.id));
export const PATCH = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zStockItemUpdate }, async ({ user, params, body }) => updateStockItem(user, params.id, body));
export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => deleteStockItem(user, params.id));
