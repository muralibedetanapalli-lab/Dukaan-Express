import { api } from "@/server/http";
import { payReferrer, zReferralPay } from "@/server/services/referral";

/** Record the bank transfer of everything approved for this referrer. */
export const POST = api({ roles: ["SUPER_ADMIN"], body: zReferralPay }, async ({ user, params, body }) => payReferrer(user, params.id, body));
