"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api-client";

type Settings = { trialEnabled: boolean; trialDays: number; moneyBackEnabled: boolean; moneyBackDays: number };

export function PlanSettings({ initial }: { initial: Settings }) {
  const router = useRouter();
  const [trialEnabled, setTrial] = useState(initial.trialEnabled);
  const [trialDays, setTrialDays] = useState(String(initial.trialDays));
  const [moneyBackEnabled, setBack] = useState(initial.moneyBackEnabled);
  const [moneyBackDays, setBackDays] = useState(String(initial.moneyBackDays));
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/admin/settings", { method: "PATCH", body: { group: "plans", values: { trialEnabled, trialDays: Number(trialDays), moneyBackEnabled, moneyBackDays: Number(moneyBackDays) } } });
      toast.success("Saved");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const row = (id: string, title: string, hint: string, on: boolean, setOn: (v: boolean) => void, days: string, setDays: (v: string) => void) => (
    <div className="grid gap-3 sm:grid-cols-[1fr_8rem] sm:items-end">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-muted-foreground">{hint}</span>
        </span>
        <Switch checked={on} onCheckedChange={setOn} aria-label={title} />
      </label>
      <div className="grid gap-1.5">
        <Label htmlFor={id} className="text-xs">
          Days
        </Label>
        <Input id={id} value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} inputMode="numeric" required disabled={!on} />
      </div>
    </div>
  );
  return (
    <Card className="p-5">
      <form onSubmit={save} className="grid gap-5">
        {row("p-trial", "Free trial", "Once per owner, before their first paid plan. No payment is taken.", trialEnabled, setTrial, trialDays, setTrialDays)}
        {row("p-back", "Money-back guarantee", "On an owner's first paid plan. You approve each refund.", moneyBackEnabled, setBack, moneyBackDays, setBackDays)}
        <p className="text-xs text-muted-foreground">Changes count for new trials and payments. Trials already running, and payments already made, keep what they were promised.</p>
        <Button type="submit" disabled={busy} className="justify-self-start">
          {busy && <Loader2 className="animate-spin" />} Save
        </Button>
      </form>
    </Card>
  );
}
