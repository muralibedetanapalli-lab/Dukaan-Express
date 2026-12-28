import { api } from "@/server/http";
import { decideRequest, getApproval, zDecision } from "@/server/services/bill-control";

export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user, params }) => getApproval(user, params.id));
/** The owner approves or declines; the person who asked can withdraw. */
export const PATCH = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zDecision }, async ({ user, params, body }) => decideRequest(user, params.id, body));
