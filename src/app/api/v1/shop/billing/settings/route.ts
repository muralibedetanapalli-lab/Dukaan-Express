import { api } from "@/server/http";
import { updateBillingSettings, zBillingSettings } from "@/server/services/billing";

export const PATCH = api({ roles: ["SHOP_OWNER"], body: zBillingSettings }, async ({ user, body }) => updateBillingSettings(user, body));
