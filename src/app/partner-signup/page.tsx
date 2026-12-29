import { Suspense } from "react";
import { AuthShell } from "@/components/shared/auth-shell";
import { skipIfSignedIn } from "@/server/auth/session";
import { PlanOffer } from "@/components/shared/plan-offer";
import { getSettings } from "@/server/services/settings";
import { referralOpen } from "@/server/services/referral";
import { SignupForm } from "../signup/signup-form";

export const metadata = { title: "Sign up your organization" };
export const dynamic = "force-dynamic";

/** Public: a shop owner signs up their shop on the Free plan (counter billing + menu, one outlet). */
export default async function PartnerSignupPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[] }> }) {
  await skipIfSignedIn();
  const { ref } = await searchParams;
  const code = (await referralOpen()) ? (typeof ref === "string" ? ref.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20) : "") : null;
  const s = (await getSettings()).plans;
  return (
    <AuthShell brand="Dukaan Partner">
      <h1 className="text-2xl font-bold">Sign up your organization</h1>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">Set up your organization on Dukaan Partner in two minutes.</p>
      <PlanOffer className="mb-6" trialDays={s.trialEnabled ? s.trialDays : null} moneyBackDays={s.moneyBackEnabled ? s.moneyBackDays : null} />
      <Suspense>
        <SignupForm partner referralCode={code} />
      </Suspense>
    </AuthShell>
  );
}
