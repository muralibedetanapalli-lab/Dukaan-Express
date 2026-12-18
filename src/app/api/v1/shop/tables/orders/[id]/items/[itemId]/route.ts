import { api } from "@/server/http";
import { changeOrderItem, zOrderItemChange } from "@/server/services/restaurant";

export const PATCH = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zOrderItemChange }, async ({ user, params, body }) => changeOrderItem(user, params.id, params.itemId, body));
