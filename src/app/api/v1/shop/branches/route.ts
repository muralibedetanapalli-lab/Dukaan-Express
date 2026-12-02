import { api } from "@/server/http";
import { addBranch, listBranches, zBranch } from "@/server/services/branches";

export const GET = api({ roles: ["SHOP_OWNER"] }, async ({ user }) => listBranches(user));
export const POST = api({ roles: ["SHOP_OWNER"], body: zBranch }, async ({ user, body }) => addBranch(user, body));
