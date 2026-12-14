import { api } from "@/server/http";
import { setShopPlan, zShopPlan } from "@/server/services/plan";

/** The shop's plan and paid modules (Inventory, Accounts, outlets). */
export const PATCH = api({ roles: ["SUPER_ADMIN"], body: zShopPlan }, async ({ user, params, body }) => setShopPlan(user, params.id, body));
