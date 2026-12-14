import { api } from "@/server/http";
import { listTransfers, sendTransfer, zTransfer } from "@/server/services/branches";

export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user }) => listTransfers(user));
/** Send stock from the current branch to another branch. */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zTransfer }, async ({ user, body }) => sendTransfer(user, body));
