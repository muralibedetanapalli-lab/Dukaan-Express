"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Clock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { usePayment, confirmPayment } from "@/components/customer/payment";
import { errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { PLANS, PLAN_ORDER, planCharge, planRank, type PlanKey } from "@/lib/plans";
import { cn } from "@/lib/utils";

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Three plan cards; the current plan starts selected. Paid plans open Cashfree Checkout. */
export function PlanPicker({
  current,
  validUntil,
  usage,
  welcome,
}: {
  current: PlanKey;
  validUntil: string | null;
  usage: { outlets: number; maxOutlets: number | null; staff: number; maxStaff: number | null };
  welcome: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [selected, setSelected] = useState<PlanKey>(current);
  const [busy, setBusy] = useState(false);
  const { pay, dialog } = usePayment({ start: (plan) => `/shop/plan/${plan}/pay`, verify: () => "/shop/plan/verify" });

  // Back from a Cashfree redirect (when Checkout can't open as a popup).
  const checked = useRef(false);
  useEffect(() => {
    const order = params.get("order");
    if (checked.current || params.get("payment") !== "return" || !order) return;
    checked.current = true;
    confirmPayment("", order, "/shop/plan/verify")
      .then((r) => {
        if (r === "paid") toast.success("Payment received. Your plan is on.");
        else if (r === "failed") toast.error("The payment didn't go through. You can try again.");
        else toast.message("We're still waiting for the bank to confirm your payment.");
      })
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => router.replace("/shop/plan"));
  }, [params, router]);

  const sel = PLANS[selected];
  const isCurrent = selected === current;
  const lower = planRank(selected) < planRank(current);

  async function go() {
    if (selected === "FREE" || lower) {
      router.push("/shop/billing");
      return;
    }
    setBusy(true);
    try {
      const r = await pay(selected);
      if (r === "paid") {
        toast.success(`You're on the ${sel.name} plan.`);
        router.refresh();
        if (welcome) router.push("/shop/billing");
      } else if (r === "failed") toast.error("The payment didn't go through. You can try again.");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const action =
    selected === "FREE"
      ? current === "FREE"
        ? welcome
          ? "Continue with Free"
          : null
        : null
      : lower
        ? null
        : isCurrent
          ? `Renew for 1 year · ${formatINR(planCharge(selected).total)}`
          : `Pay ${formatINR(planCharge(selected).total)} and upgrade`;

  return (
    <div className="space-y-4">
      {current !== "FREE" && validUntil && (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          You&apos;re on the <b>{PLANS[current].name}</b> plan until <b>{fmtDate(validUntil)}</b>. After that the shop goes back to Free unless you renew.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Plans">
        {PLAN_ORDER.map((k) => {
          const d = PLANS[k];
          const on = selected === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${d.name} plan, ${d.pricePerYear ? `${formatINR(d.pricePerYear)} a year` : "free"}`}
              onClick={() => setSelected(k)}
              className={cn(
                "flex flex-col gap-3 rounded-2xl border bg-card p-5 text-left transition",
                on ? "border-primary ring-2 ring-primary/30" : "hover:border-primary/40",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-lg font-bold">{d.name}</p>
                  <p className="text-xs text-muted-foreground">{d.tagline}</p>
                </div>
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40")}>
                  {on && <Check className="size-3" strokeWidth={3} />}
                </span>
              </div>
              <p>
                <span className="text-2xl font-extrabold">{d.pricePerYear ? formatINR(d.pricePerYear) : "₹0"}</span>
                <span className="text-sm text-muted-foreground">{d.pricePerYear ? " + GST / year" : " forever"}</span>
              </p>
              {k === current && <span className="w-fit rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">Current plan</span>}
              <ul className="grid gap-1.5 text-sm">
                {d.features.map((f) => (
                  <li key={f.text} className="flex items-start gap-2">
                    {f.soon ? <Clock className="mt-0.5 size-4 shrink-0 text-amber-600" /> : <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />}
                    <span>
                      {f.text}
                      {f.soon && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 uppercase">Coming soon</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm text-muted-foreground">
          In use: {usage.outlets} of {usage.maxOutlets ?? "unlimited"} outlet{usage.maxOutlets === 1 ? "" : "s"} · {usage.staff} of {usage.maxStaff ?? "unlimited"} staff login
          {usage.maxStaff === 1 ? "" : "s"}
          {lower && <span className="block text-foreground">Your {PLANS[current].name} plan already includes everything in {sel.name}.</span>}
          {selected !== "FREE" && !lower && (
            <span className="block text-foreground">
              {formatINR(sel.pricePerYear)} + 18% GST ({formatINR(planCharge(selected).gst)}) = {formatINR(planCharge(selected).total)} for one year. You&apos;ll get a GST invoice in Invoices.
            </span>
          )}
          {selected === "PRO" && current === "STANDARD" && <span className="block text-foreground">Pro starts today and runs for one year.</span>}
          {selected === "PRO" && current !== "PRO" && <span className="block text-foreground">Pro features marked &quot;Coming soon&quot; switch on for you as soon as they&apos;re ready.</span>}
        </p>
        {action && (
          <Button size="lg" onClick={go} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {action}
          </Button>
        )}
      </div>
      {dialog}
    </div>
  );
}
