import { api } from "@/server/http";
import { createSessionCookie } from "@/server/auth/session";
import { signupReferrer, zReferrerSignup } from "@/server/services/referral";

/** Refer & Earn signup (email verified first via /auth/signup/send-code + verify-code). Logs the referrer in. */
export const POST = api({ body: zReferrerSignup, rateLimit: { name: "referrer-signup", limit: 5 } }, async ({ body, ip }) => {
  await createSessionCookie(await signupReferrer(body, ip));
  return { redirect: "/refer" };
});
