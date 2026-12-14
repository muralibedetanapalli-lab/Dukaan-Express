import { api } from "@/server/http";
import { createSessionCookie } from "@/server/auth/session";
import { signupPartner, zPartnerSignup } from "@/server/services/partner-signup";

/** Shop owner self-signup (email verified first via /auth/signup/send-code + verify-code). Free plan; logs the owner in. */
export const POST = api({ body: zPartnerSignup, rateLimit: { name: "partner-signup", limit: 5 } }, async ({ body, ip }) => {
  const { user } = await signupPartner(body, ip);
  await createSessionCookie(user);
  return { redirect: "/shop/billing" };
});
