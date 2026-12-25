import { z } from "zod";
import { api } from "@/server/http";
import { requestPlanRefund } from "@/server/services/plan-refund";

/** Money-back guarantee: ask for a refund of a plan payment. */
export const POST = api(
  { roles: ["SHOP_OWNER"], rateLimit: { name: "plan-refund", limit: 10 }, body: z.object({ purchaseId: z.string().min(1), reason: z.string().trim().min(3, "Tell us why").max(500) }) },
  async ({ user, body }) => requestPlanRefund(user, body.purchaseId, body.reason),
);
