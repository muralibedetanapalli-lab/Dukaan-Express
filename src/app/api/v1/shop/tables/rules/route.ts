import { api } from "@/server/http";
import { setTableRules, zTableRules } from "@/server/services/restaurant";

export const PATCH = api({ roles: ["SHOP_OWNER"], body: zTableRules }, async ({ user, body }) => setTableRules(user, body));
