import { api } from "@/server/http";
import { tryPlan } from "@/server/services/subscription";

/** Start the free trial on a plan (STANDARD or PRO), or switch to it during the trial. */
export const POST = api({ roles: ["SHOP_OWNER"], rateLimit: { name: "plan-trial", limit: 20 } }, async ({ user, params }) => tryPlan(user, params.plan));
