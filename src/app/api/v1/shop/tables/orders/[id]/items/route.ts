import { api } from "@/server/http";
import { addOrderItems, zOrderItems } from "@/server/services/restaurant";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zOrderItems }, async ({ user, params, body }) => addOrderItems(user, params.id, body));
