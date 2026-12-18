import { api } from "@/server/http";
import { openOrder, zOpenOrder } from "@/server/services/restaurant";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zOpenOrder, rateLimit: { name: "table-open", limit: 120, windowMs: 60_000 } }, async ({ user, body }) => openOrder(user, body));
