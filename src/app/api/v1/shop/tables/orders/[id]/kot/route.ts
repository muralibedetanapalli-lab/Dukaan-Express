import { api } from "@/server/http";
import { sendKot, zSendKot } from "@/server/services/restaurant";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zSendKot }, async ({ user, params, body }) => sendKot(user, params.id, body));
