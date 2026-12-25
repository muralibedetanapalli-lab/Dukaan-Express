import { api } from "@/server/http";
import { addFollowUp, zFollowUp } from "@/server/services/referral-renewals";

/** A referrer's note, reminder or "done" for a shop whose plan needs renewing. */
export const POST = api({ roles: ["REFERRER", "SHOP_OWNER", "DEALER"], rateLimit: { name: "referral-follow-up", limit: 60 }, body: zFollowUp }, async ({ user, body }) => addFollowUp(user, body));
