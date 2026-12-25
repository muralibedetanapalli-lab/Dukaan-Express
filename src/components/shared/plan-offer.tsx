import { ArrowLeftRight, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/** The free trial and money-back promises, shown wherever a shop picks or pays for a plan. */
export function PlanOffer({ trialDays, moneyBackDays, className }: { trialDays: number | null; moneyBackDays: number | null; className?: string }) {
  if (!trialDays && !moneyBackDays) return null;
  return (
    <div className={cn("grid gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100", className)}>
      {trialDays && (
        <p className="flex items-start gap-3">
          <ArrowLeftRight className="mt-0.5 size-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
          <span>
            <b className="block text-base">Enjoy a {trialDays}-Day Free Trial.</b>
            <span className="text-sm">Explore your selected plan and switch between eligible subscription plans during your trial period.</span>
          </span>
        </p>
      )}
      {moneyBackDays && (
        <p className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
          <span>
            <b className="block text-base">{moneyBackDays}-day money-back guarantee</b>
            <span className="text-sm">On your first paid plan. Ask within {moneyBackDays} days of paying and, once approved, you get the full amount back, GST included.</span>
          </span>
        </p>
      )}
    </div>
  );
}
