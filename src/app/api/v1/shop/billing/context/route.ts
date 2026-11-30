import { api } from "@/server/http";
import { billingContext } from "@/server/services/billing";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

/** Everything the billing screen needs to work (also offline): shop details for the receipt, catalogue, last token. */
export const GET = api({ roles }, async ({ user }) => billingContext(user));
