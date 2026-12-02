import { api } from "@/server/http";
import { removeBranch, updateBranch, zBranchUpdate } from "@/server/services/branches";

/** `id` is a branch id, or "main" for the shop's first branch. */
export const PATCH = api({ roles: ["SHOP_OWNER"], body: zBranchUpdate }, async ({ user, params, body }) => updateBranch(user, params.id, body));
export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => removeBranch(user, params.id));
