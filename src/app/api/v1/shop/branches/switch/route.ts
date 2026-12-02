import { z } from "zod";
import { api } from "@/server/http";
import { switchBranch } from "@/server/services/branches";

/** The owner picks the branch they're working at (stock, billing, day close and expenses follow it). */
export const POST = api({ roles: ["SHOP_OWNER"], body: z.object({ branch: z.string().min(1).max(40) }) }, async ({ user, body }) => switchBranch(user, body.branch));
