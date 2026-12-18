"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api-client";
import { PLANS, type ShopPlanName } from "@/lib/plans";
import { cn } from "@/lib/utils";

type Plan = {
  plan: ShopPlanName;
  moduleInventory: boolean;
  moduleAccounts: boolean;
  moduleTables: boolean;
  moduleKitchen: boolean;
  moduleWaiters: boolean;
  maxOutlets: number | null;
  maxStaff: number | null;
  validUntil: string | null; // YYYY-MM-DD
};

const OPTIONS: { key: ShopPlanName; label: string }[] = [
  { key: "FREE", label: "Free" },
  { key: "STANDARD", label: "Standard" },
  { key: "PRO", label: "Pro" },
  { key: "PAID", label: "Custom" },
];

const yearFromToday = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const numOrNull = (s: string) => (s === "" ? null : Math.max(0, Number(s) || 0));

/**
 * Plan, modules and limits. Owners buy Standard / Pro themselves on their plan screen; the admin can also set a plan
 * here (e.g. paid in cash), or use Custom for shops the team set up.
 */
export function ShopPlanCard({ shopId, initial, selfSignup, outlets, staff }: { shopId: string; initial: Plan; selfSignup: boolean; outlets: number; staff: number }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [outletLimit, setOutletLimit] = useState(initial.maxOutlets == null ? "" : String(initial.maxOutlets));
  const [staffLimit, setStaffLimit] = useState(initial.maxStaff == null ? "" : String(initial.maxStaff));
  const [busy, setBusy] = useState(false);
  const yearly = v.plan === "STANDARD" || v.plan === "PRO";
  const maxOutlets = outletLimit === "" ? null : Math.max(1, Number(outletLimit) || 1);
  const maxStaff = numOrNull(staffLimit);
  const body = { ...v, maxOutlets, maxStaff, validUntil: yearly ? v.validUntil : null };
  const changed = JSON.stringify(body) !== JSON.stringify(initial);

  function choose(p: ShopPlanName) {
    if (p === "PAID") return setV({ ...v, plan: p });
    const d = PLANS[p];
    setOutletLimit(String(d.maxOutlets));
    setStaffLimit(String(d.maxStaff));
    setV({
      ...v,
      plan: p,
      moduleInventory: d.inventory,
      moduleAccounts: d.accounts,
      moduleTables: d.tables,
      moduleKitchen: d.kitchen,
      moduleWaiters: d.waiters,
      validUntil: p === "FREE" ? null : initial.plan === p && initial.validUntil ? initial.validUntil : yearFromToday(),
    });
  }

  async function save() {
    setBusy(true);
    try {
      await api(`/admin/shops/${shopId}/plan`, { method: "PATCH", body });
      toast.success("Plan saved");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="size-5 text-primary" />
        <p className="flex-1 text-sm font-semibold">
          Plan & add-ons {selfSignup && <span className="ml-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">Signed up themselves</span>}
        </p>
        <div className="flex rounded-lg border p-0.5">
          {OPTIONS.map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => choose(o.key)}
              className={cn("rounded-md px-3 py-1 text-xs font-bold", v.plan === o.key ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
          <span>
            <span className="block font-semibold">Inventory</span>
            <span className="text-xs text-muted-foreground">Stock tracking</span>
          </span>
          <Switch checked={v.moduleInventory} onCheckedChange={(c) => setV({ ...v, moduleInventory: c })} />
        </label>
        <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
          <span>
            <span className="block font-semibold">Accounts</span>
            <span className="text-xs text-muted-foreground">P&amp;L, expenses, reports</span>
          </span>
          <Switch checked={v.moduleAccounts} onCheckedChange={(c) => setV({ ...v, moduleAccounts: c })} />
        </label>
        <div className="space-y-1 rounded-lg border p-3">
          <Label htmlFor="outlets" className="text-sm font-semibold">
            Outlets allowed
          </Label>
          <Input id="outlets" value={outletLimit} onChange={(e) => setOutletLimit(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" placeholder="No limit" className="h-8" />
          <p className="text-xs text-muted-foreground">{outlets} in use</p>
        </div>
        <div className="space-y-1 rounded-lg border p-3">
          <Label htmlFor="staff" className="text-sm font-semibold">
            Staff logins allowed
          </Label>
          <Input id="staff" value={staffLimit} onChange={(e) => setStaffLimit(e.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" placeholder="No limit" className="h-8" />
          <p className="text-xs text-muted-foreground">{staff} active</p>
        </div>
      </div>
      <p className="text-xs font-semibold text-muted-foreground">Restaurant modules</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <ModuleSwitch title="Table management" hint="Tables, running orders, bill at the counter" on={v.moduleTables} set={(c) => setV({ ...v, moduleTables: c, moduleWaiters: c && v.moduleWaiters })} />
        <ModuleSwitch title="Kitchen KOT" hint="Kitchen order tickets and kitchen screen" on={v.moduleKitchen} set={(c) => setV({ ...v, moduleKitchen: c })} />
        <ModuleSwitch
          title="Waiter management"
          hint={v.moduleTables ? "Waiter logins that take table orders" : "Needs table management"}
          on={v.moduleWaiters}
          disabled={!v.moduleTables}
          set={(c) => setV({ ...v, moduleWaiters: c })}
        />
      </div>
      {yearly && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <Label htmlFor="until" className="text-sm font-semibold">
            Plan ends on
          </Label>
          <Input id="until" type="date" value={v.validUntil ?? ""} onChange={(e) => setV({ ...v, validUntil: e.target.value || null })} className="h-8 w-44" />
          <p className="text-xs text-muted-foreground">After this date the shop goes back to Free unless the owner renews.</p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Choosing Free, Standard or Pro fills in that plan&apos;s modules and limits. Online orders: change the shop&apos;s mode in the details below. The owner gets a notification when an
        add-on is switched on.
      </p>
      <div className="flex justify-end">
        <Button size="sm" onClick={save} disabled={!changed || busy}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save plan
        </Button>
      </div>
    </Card>
  );
}

function ModuleSwitch({ title, hint, on, set, disabled }: { title: string; hint: string; on: boolean; set: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn("flex items-center justify-between gap-3 rounded-lg border p-3 text-sm", disabled && "opacity-60")}>
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={on} disabled={disabled} onCheckedChange={set} />
    </label>
  );
}
