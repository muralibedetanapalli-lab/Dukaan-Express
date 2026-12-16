import { Suspense } from "react";
import { AuthShell } from "@/components/shared/auth-shell";
import { SignupForm } from "../signup/signup-form";

export const metadata = { title: "Sign up your organization" };

/** Public: a shop owner signs up their shop on the Free plan (counter billing + menu, one outlet). */
export default function PartnerSignupPage() {
  return (
    <AuthShell brand="Dukaan Partner">
      <h1 className="text-2xl font-bold">Sign up your organization</h1>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">Set up your organization on Dukaan Partner in two minutes.</p>
      <Suspense>
        <SignupForm partner />
      </Suspense>
    </AuthShell>
  );
}
