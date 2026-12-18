import { api } from "@/server/http";
import { getOrder, updateOrder, zOrderUpdate } from "@/server/services/restaurant";

export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user, params }) => getOrder(user, params.id));
export const PATCH = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zOrderUpdate }, async ({ user, params, body }) => updateOrder(user, params.id, body));
