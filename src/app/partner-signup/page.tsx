import { Suspense } from "react";
import { Check, Lock } from "lucide-react";
import { AuthShell } from "@/components/shared/auth-shell";
import { SignupForm } from "../signup/signup-form";

export const metadata = { title: "Start billing free" };

/** Public: a shop owner signs up their shop on the Free plan (counter billing + menu, one outlet). */
export default function PartnerSignupPage() {
  return (
    <AuthShell>
      <h1 className="text-2xl font-bold">Start billing free</h1>
      <p className="mt-1 text-sm text-muted-foreground">Set up your shop on Dukaan Partner in two minutes. No payment needed.</p>
      <div className="mt-4 grid gap-1.5 rounded-xl bg-muted/60 p-3 text-sm">
        <p className="font-semibold">Free plan includes</p>
        {["Counter billing with printed and WhatsApp bills", "Your menu: items and prices", "Khata, cashiers and day close", "1 outlet"].map((t) => (
          <p key={t} className="flex items-center gap-2">
            <Check className="size-4 shrink-0 text-emerald-600" /> {t}
          </p>
        ))}
        <p className="mt-1 flex items-start gap-2 text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" /> More outlets, Inventory, Accounts (P&amp;L) and online orders are paid add-ons. Contact the admin for details.
        </p>
      </div>
      <Suspense>
        <SignupForm partner />
      </Suspense>
    </AuthShell>
  );
}
