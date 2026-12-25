"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";

const METHODS = ["IMPS", "NEFT", "RTGS", "UPI", "OTHER"] as const;
const decimal = (s: string) => s.replace(/[^\d.]/g, "");

/** Same rounding as the server: TDS in whole rupees. The server refuses the payout if the two disagree. */
const split = (taxable: number, tdsBps: number) => {
  const tds = Math.round(Math.round((taxable * tdsBps) / 10_000) / 100) * 100;
  return { tds, net: taxable - tds };
};

export function PayReferrer({ id, name, gross, recovered, defaultTdsBps }: { id: string; name: string; gross: number; recovered: number; defaultTdsBps: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tds, setTds] = useState(String(defaultTdsBps / 100));
  const [ref, setRef] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("IMPS");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const bps = Math.round((Number(tds) || 0) * 100);
  const s = split(gross - recovered, bps);
  const ok = tds !== "" && bps >= 0 && bps <= 3000 && ref.trim().length >= 3;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/referrals/partners/${id}/pay`, { body: { netAmount: s.net, tdsBps: bps, reference: ref.trim(), payoutMethod: method, notes: notes.trim() || null } });
      toast.success("Payout recorded");
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Record transfer
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pay {name}</DialogTitle>
            <DialogDescription>Transfer the amount from your bank first, then record it here.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="grid gap-3">
            <dl className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
              <Row label="Approved rewards" value={formatINR(gross)} />
              {recovered > 0 && <Row label="Taken back (refunded shops)" value={`− ${formatINR(recovered)}`} />}
              <Row label={`TDS ${bps / 100}%`} value={`− ${formatINR(s.tds)}`} />
              <div className="flex justify-between border-t pt-1 text-base font-bold">
                <dt>Transfer</dt>
                <dd className="tabular-nums">{formatINR(s.net)}</dd>
              </div>
            </dl>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="r-tds">TDS %</Label>
                <Input id="r-tds" value={tds} onChange={(e) => setTds(decimal(e.target.value))} inputMode="decimal" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="r-method">Method</Label>
                <select id="r-method" value={method} onChange={(e) => setMethod(e.target.value as (typeof METHODS)[number])} className="h-9 rounded-md border bg-background px-3 text-sm">
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m === "OTHER" ? "Other" : m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="r-utr">UTR / transaction reference</Label>
              <Input id="r-utr" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} autoComplete="off" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="r-notes">Note (optional)</Label>
              <Input id="r-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
            </div>
            <Button type="submit" disabled={!ok || busy}>
              {busy && <Loader2 className="animate-spin" />} I transferred {formatINR(s.net)}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** Approve a custom-deal reward, leaving out costs that were only passed on. */
export function ApproveCustom({ id, shop, base, rateBps, description }: { id: string; shop: string; base: number; rateBps: number; description: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cost, setCost] = useState("");
  const [busy, setBusy] = useState(false);
  const excluded = Math.round((Number(cost) || 0) * 100);
  const amount = Math.round((Math.max(0, base - excluded) * rateBps) / 10_000);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/referrals/rewards/${id}`, { body: { action: "approve", excludedAmount: excluded } });
      toast.success("Approved");
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Review
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{shop}: custom deal</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="c-cost">Costs passed on to others, before GST (₹)</Label>
              <Input id="c-cost" value={cost} onChange={(e) => setCost(decimal(e.target.value))} inputMode="decimal" placeholder="0" />
              <p className="text-xs text-muted-foreground">For example hardware or SMS charges included in this payment. They earn no commission.</p>
            </div>
            <dl className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
              <Row label="Received, before GST" value={formatINR(base)} />
              {excluded > 0 && <Row label="Left out" value={`− ${formatINR(excluded)}`} />}
              <div className="flex justify-between border-t pt-1 text-base font-bold">
                <dt>Reward ({rateBps / 100}%)</dt>
                <dd className="tabular-nums">{formatINR(amount)}</dd>
              </div>
            </dl>
            <Button type="submit" disabled={busy || amount <= 0}>
              {busy && <Loader2 className="animate-spin" />} Approve {formatINR(amount)}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function SyncDeals() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const r = await api<{ added: number; changed: number; error: string | null }>("/admin/referrals/sync", { method: "POST" });
      if (r.error) toast.error(r.error);
      else toast.success(r.added || r.changed ? `${r.added} new, ${r.changed} changed` : "Nothing new");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>Payments on custom deals come from Veloft One every 30 minutes.</span>
      <Button size="sm" variant="outline" onClick={run} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check now
      </Button>
    </div>
  );
}

type Settings = { enabled: boolean; standardReward: number; proReward: number; customBps: number; channelMinShops: number; holdDays: number; tdsBps: number | null; renewalReminderDays: number[]; renewalAfterEveryDays: number; renewalAfterTimes: number };

export function ReferralSettings({ initial }: { initial: Settings }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [std, setStd] = useState(String(initial.standardReward / 100));
  const [pro, setPro] = useState(String(initial.proReward / 100));
  const [custom, setCustom] = useState(String(initial.customBps / 100));
  const [min, setMin] = useState(String(initial.channelMinShops));
  const [hold, setHold] = useState(String(initial.holdDays));
  const [before, setBefore] = useState(initial.renewalReminderDays.join(", "));
  const [every, setEvery] = useState(String(initial.renewalAfterEveryDays));
  const [times, setTimes] = useState(String(initial.renewalAfterTimes));
  const [tds, setTds] = useState(initial.tdsBps == null ? "" : String(initial.tdsBps / 100));
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if ([std, pro, custom, min, hold, before.trim(), every, times].includes("")) return void toast.error("Fill in every box except TDS");
    if (enabled && !initial.enabled && !confirm("Open Refer & Earn? The signup page, the terms and the shop menu item become visible to everyone.")) return;
    setBusy(true);
    try {
      await api("/admin/settings", {
        method: "PATCH",
        body: {
          group: "referral",
          values: { enabled, standardReward: Math.round(Number(std) * 100), proReward: Math.round(Number(pro) * 100), customBps: Math.round(Number(custom) * 100), channelMinShops: Number(min), holdDays: Number(hold), tdsBps: tds === "" ? null : Math.round(Number(tds) * 100), renewalReminderDays: [...new Set(before.split(/[^0-9]+/).filter(Boolean).map(Number))], renewalAfterEveryDays: Number(every), renewalAfterTimes: Number(times) },
        },
      });
      toast.success("Saved");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="gap-4 p-5">
      <form onSubmit={save} className="grid gap-4">
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block font-semibold">Programme open</span>
            <span className="block text-sm text-muted-foreground">When closed, nobody can join and codes don&apos;t work. Shops already referred keep earning for their referrer.</span>
          </span>
          <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Programme open" />
        </label>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Num id="s-std" label="Standard plan (₹)" value={std} set={setStd} />
          <Num id="s-pro" label="Pro plan (₹)" value={pro} set={setPro} />
          <Num id="s-custom" label="Custom deals (% of money received)" value={custom} set={setCustom} />
          <Num id="s-min" label="Paid shops to apply for Channel Partner" value={min} set={(v) => setMin(v.replace(/\D/g, ""))} />
          <Num id="s-hold" label="Approve after (days)" value={hold} set={(v) => setHold(v.replace(/\D/g, ""))} />
          <Num id="s-tds" label="TDS (%)" value={tds} set={setTds} placeholder="Not set" />
        </div>
        <fieldset className="grid gap-3 border-t pt-4 md:grid-cols-3">
          <legend className="float-left mb-1 w-full font-semibold md:col-span-3">Renewal reminders to referrers</legend>
          <div className="grid gap-1.5">
            <Label htmlFor="s-before" className="text-xs">
              Days before the plan ends
            </Label>
            <Input id="s-before" value={before} onChange={(e) => setBefore(e.target.value.replace(/[^0-9, ]/g, ""))} placeholder="15, 7, 3" />
          </div>
          <Num id="s-every" label="After it ends, repeat every (days)" value={every} set={(v) => setEvery(v.replace(/\D/g, ""))} />
          <Num id="s-times" label="How many times" value={times} set={(v) => setTimes(v.replace(/\D/g, ""))} />
          <p className="text-xs text-muted-foreground md:col-span-3">They are always told on the day the plan ends. The largest number above also decides when a shop moves to their follow-ups.</p>
        </fieldset>
        <p className="text-xs text-muted-foreground">
          A shop&apos;s first paid plan also waits until its money-back period is over. New rates count for payments made after you save. Ask your CA for the TDS rate; payouts can&apos;t be recorded until it&apos;s set (enter 0 if none applies).{" "}
          <a href="/legal/referral-terms" target="_blank" className="font-medium text-primary hover:underline">
            Read the terms referrers accept
          </a>
        </p>
        <Button type="submit" disabled={busy} className="justify-self-start">
          {busy && <Loader2 className="animate-spin" />} Save
        </Button>
      </form>
    </Card>
  );
}

function Num({ id, label, value, set, placeholder }: { id: string; label: string; value: string; set: (v: string) => void; placeholder?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input id={id} value={value} onChange={(e) => set(decimal(e.target.value))} inputMode="decimal" placeholder={placeholder} />
    </div>
  );
}
