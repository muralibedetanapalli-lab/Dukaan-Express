import { api } from "@/server/http";
import { orderForBill } from "@/server/services/restaurant";

/** The order's items for the counter screen, to bill it. */
export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user, params }) => orderForBill(user, params.id));
