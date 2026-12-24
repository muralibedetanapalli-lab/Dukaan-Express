import { api } from "@/server/http";
import { savePan, zPan } from "@/server/services/referral";

export const PATCH = api({ roles: ["REFERRER", "SHOP_OWNER", "DEALER"], body: zPan, rateLimit: { name: "referral-pan", limit: 10 } }, async ({ user, body }) => savePan(user, body.pan));
