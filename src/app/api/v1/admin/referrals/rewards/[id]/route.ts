import { z } from "zod";
import { api } from "@/server/http";
import { approveReward, rejectReward, reverseReward } from "@/server/services/referral";

const reason = z.string().trim().min(3, "Give a reason").max(300);

/** approve, reject (not paid yet) or reverse (paid, then the shop was refunded). */
export const POST = api(
  { roles: ["SUPER_ADMIN"], body: z.discriminatedUnion("action", [z.object({ action: z.literal("approve"), excludedAmount: z.number().int().min(0).default(0) }), z.object({ action: z.literal("reject"), reason }), z.object({ action: z.literal("reverse"), reason })]) },
  async ({ user, params, body }) =>
    body.action === "approve" ? approveReward(user, params.id, body.excludedAmount) : body.action === "reject" ? rejectReward(user, params.id, body.reason) : reverseReward(user, params.id, body.reason),
);
