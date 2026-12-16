import { z } from "zod";
import { api } from "@/server/http";
import { verifyPlanPayment } from "@/server/services/subscription";

/** Ask the server (which asks Cashfree) how a plan payment ended. */
export const POST = api(
  {
    roles: ["SHOP_OWNER"],
    body: z.object({
      orderId: z.string().optional(), // unused; sent by the shared checkout hook
      gatewayOrderId: z.string().min(1).max(45),
      sandboxOutcome: z.enum(["success", "failure"]).optional(),
    }),
    rateLimit: { name: "plan-verify", limit: 30 },
  },
  async ({ user, body }) => verifyPlanPayment(user, body),
);
