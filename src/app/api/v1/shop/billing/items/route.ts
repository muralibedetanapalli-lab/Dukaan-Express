import { api } from "@/server/http";
import { quickAddItem, zQuickItem } from "@/server/services/billing";

/** Add a menu item / product with just a name and price. */
export const POST = api({ roles: ["SHOP_OWNER"], body: zQuickItem }, async ({ user, body }) => quickAddItem(user, body));
