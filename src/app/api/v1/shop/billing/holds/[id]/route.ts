import { api } from "@/server/http";
import { changeHold, zHoldAction } from "@/server/services/holds";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zHoldAction }, async ({ user, params, body }) => changeHold(user, params.id, body));
