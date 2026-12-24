import { z } from "zod";
import { api } from "@/server/http";
import { joinReferrals } from "@/server/services/referral";

/** A shop owner joins Refer & Earn with their own login. */
export const POST = api({ roles: ["SHOP_OWNER"], body: z.object({ acceptTerms: z.literal(true) }), rateLimit: { name: "referral-join", limit: 10 } }, async ({ user }) => joinReferrals(user));
