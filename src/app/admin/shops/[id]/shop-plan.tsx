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
import { cn } from "@/lib/utils";

type Plan = { plan: "FREE" | "PAID"; moduleInventory: boolean; moduleAccounts: boolean; maxOutlets: number | null };

/** Plan and paid add-ons. Shops that signed up themselves start on Free (billing + menu, one outlet). */
export function ShopPlanCard({ shopId, initial, selfSignup, outlets }: { shopId: string; initial: Plan; selfSignup: boolean; outlets: number }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [limit, setLimit] = useState(initial.maxOutlets == null ? "" : String(initial.maxOutlets));
  const [busy, setBusy] = useState(false);
  const maxOutlets = limit === "" ? null : Math.max(1, Number(limit) || 1);
  const changed = JSON.stringify({ ...v, maxOutlets }) !== JSON.stringify(initial);

  async function save() {
    setBusy(true);
    try {
      await api(`/admin/shops/${shopId}/plan`, { method: "PATCH", body: { ...v, maxOutlets } });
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
          {(["FREE", "PAID"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setV({ ...v, plan: p })}
              className={cn("rounded-md px-3 py-1 text-xs font-bold", v.plan === p ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
            >
              {p === "FREE" ? "Free" : "Paid"}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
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
          <Input id="outlets" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" placeholder="No limit" className="h-8" />
          <p className="text-xs text-muted-foreground">{outlets} in use</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Online orders: change the shop&apos;s mode in the details below. The owner gets a notification when an add-on is switched on.</p>
      <div className="flex justify-end">
        <Button size="sm" onClick={save} disabled={!changed || busy}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save plan
        </Button>
      </div>
    </Card>
  );
}
