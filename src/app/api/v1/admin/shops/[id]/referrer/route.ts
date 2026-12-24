import { z } from "zod";
import { api } from "@/server/http";
import { setShopReferrer } from "@/server/services/referral";

/** Set, change or remove (code: null) who referred the shop. */
export const PATCH = api({ roles: ["SUPER_ADMIN"], body: z.object({ code: z.string().trim().max(20).nullable() }) }, async ({ user, params, body }) => setShopReferrer(user, params.id, body.code || null));
