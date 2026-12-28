import { api } from "@/server/http";
import { askApproval, zApprovalAsk } from "@/server/services/bill-control";

/** Ask the owner before billing: a big discount, or a table's bill below its order. */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zApprovalAsk, rateLimit: { name: "bill-ask", limit: 60 } }, async ({ user, body }) => askApproval(user, body));
