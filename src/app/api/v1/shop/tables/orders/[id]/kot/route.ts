import { api } from "@/server/http";
import { sendKot } from "@/server/services/restaurant";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user, params }) => sendKot(user, params.id));
