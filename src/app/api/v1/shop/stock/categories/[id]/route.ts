import { api } from "@/server/http";
import { deleteStockCategory, renameStockCategory, zStockCategory } from "@/server/services/stock";

export const PATCH = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zStockCategory }, async ({ user, params, body }) => renameStockCategory(user, params.id, body));
export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => deleteStockCategory(user, params.id));
