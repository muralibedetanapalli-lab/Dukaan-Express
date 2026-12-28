import { api } from "@/server/http";
import { adjustBill, zAdjust } from "@/server/services/bill-control";

/** Refund part of a bill, or cancel it. Owners: done at once. Staff: goes to the owner to approve. */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zAdjust, rateLimit: { name: "bill-adjust", limit: 60 } }, async ({ user, params, body }) => adjustBill(user, params.id, body));
