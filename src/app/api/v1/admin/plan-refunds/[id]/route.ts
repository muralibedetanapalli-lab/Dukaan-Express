import { z } from "zod";
import { api } from "@/server/http";
import { approvePlanRefund, rejectPlanRefund } from "@/server/services/plan-refund";

/** Approve (sends the money back through Cashfree; also retries) or refuse a plan refund. */
export const POST = api(
  { roles: ["SUPER_ADMIN"], body: z.discriminatedUnion("action", [z.object({ action: z.literal("approve") }), z.object({ action: z.literal("reject"), reason: z.string().trim().min(3, "Give a reason").max(300) })]) },
  async ({ user, params, body }) => (body.action === "approve" ? approvePlanRefund(user, params.id) : rejectPlanRefund(user, params.id, body.reason)),
);
