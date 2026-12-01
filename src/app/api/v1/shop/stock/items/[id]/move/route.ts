import { api } from "@/server/http";
import { moveStock, zStockMove } from "@/server/services/stock";

/** Add stock (purchase), record used / wasted stock, or set the counted quantity. */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zStockMove }, async ({ user, params, body }) => moveStock(user, params.id, body));
