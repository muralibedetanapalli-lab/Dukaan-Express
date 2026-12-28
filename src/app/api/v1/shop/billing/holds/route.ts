import { api } from "@/server/http";
import { listHolds, saveHold, zHold } from "@/server/services/holds";

/** Bills on hold at this outlet, on every counter. */
export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user }) => listHolds(user));
/** Put a bill (or a table's order) on hold. Safe to send twice. */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zHold, rateLimit: { name: "bill-hold", limit: 120, windowMs: 60_000 } }, async ({ user, body }) => saveHold(user, body));
