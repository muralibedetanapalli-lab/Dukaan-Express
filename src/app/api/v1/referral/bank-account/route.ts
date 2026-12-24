import { api } from "@/server/http";
import { saveReferralBank, zBankInput } from "@/server/services/referral";

export const PATCH = api({ roles: ["REFERRER", "SHOP_OWNER"], body: zBankInput, rateLimit: { name: "bank-account", limit: 10 } }, async ({ user, body }) => ({ bankAccount: await saveReferralBank(user, body) }));
