import { api } from "@/server/http";
import { startPlanPayment } from "@/server/services/subscription";

/** Start paying for a yearly plan (STANDARD or PRO): returns Cashfree Checkout options. */
export const POST = api({ roles: ["SHOP_OWNER"], rateLimit: { name: "plan-pay", limit: 20 } }, async ({ user, params }) => startPlanPayment(user, params.plan));
