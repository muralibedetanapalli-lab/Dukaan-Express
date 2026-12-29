import Link from "next/link";
import { Suspense } from "react";
import { AuthShell } from "@/components/shared/auth-shell";
import { skipIfSignedIn } from "@/server/auth/session";
import { bpsToPercent, formatINR } from "@/lib/money";
import { referralOpen } from "@/server/services/referral";
import { getSettings } from "@/server/services/settings";
import { SignupForm } from "../signup/signup-form";

export const metadata = { title: "Refer & Earn" };
export const dynamic = "force-dynamic";

/** Public: join Refer & Earn. Shop owners join from their shop menu instead, with the login they have. */
export default async function ReferSignupPage() {
  await skipIfSignedIn();
  const r = (await getSettings()).referral;
  if (!(await referralOpen())) {
    return (
      <AuthShell brand="Dukaan Partner">
        <h1 className="text-2xl font-bold">Refer &amp; Earn isn&apos;t open yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">Please check back soon.</p>
        <Link href="/login/staff" className="mt-6 inline-block text-sm font-semibold text-primary hover:underline">
          Back to login
        </Link>
      </AuthShell>
    );
  }
  return (
    <AuthShell brand="Dukaan Partner">
      <h1 className="text-2xl font-bold">Refer shops and earn</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Earn {formatINR(r.standardReward)} when a shop you refer buys the Standard plan and {formatINR(r.proReward)} for Pro. You earn again when they renew, and {bpsToPercent(r.customBps)} of what we receive for custom plans.
      </p>
      <p className="mt-3 rounded-lg bg-muted p-3 text-sm">
        Own a shop on Dukaan Partner?{" "}
        <Link href="/login/staff?next=/refer" className="font-semibold text-primary hover:underline">
          Log in
        </Link>{" "}
        and open <b>Refer &amp; earn</b> in your menu. You don&apos;t need a new account.
      </p>
      <Suspense>
        <SignupForm referrer />
      </Suspense>
    </AuthShell>
  );
}
