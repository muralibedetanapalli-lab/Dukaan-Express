"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, CloudUpload, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { loadQueue } from "@/lib/pos/store";
import type { ShiftListRow } from "@/server/services/shifts";
import { DifferenceText } from "../shift/shift-dialogs";
import { ShiftRows } from "../shift/shift-rows";

type S = {
  date: string;
  billCount: number;
  voidedCount: number;
  sales: number;
  discount: number;
  cash: number;
  upi: number;
  card: number;
  other: number;
  credit: number;
  collected: number;
  collectedCash: number;
  expenses: number;
  cashExpenses: number;
  refunds: number;
  cashRefunds: number;
  expectedCash: number;
  profit: number;
  topItems: { name: string; quantity: number; amount: number }[];
  closed: { countedCash: number | null; expectedCash: number; sales: number; closedAt: string; note: string | null } | null;
};

/** `shifts` and `drawers`: the day's cash shifts and how they came out together, or null when the shop doesn't use them. */
export function DayClient({ s, today, shopId, branchName, shifts, drawers }: { s: S; today: string; shopId: string; branchName: string | null; shifts: ShiftListRow[] | null; drawers: { counted: number; difference: number; open: string[] } | null }) {
  const router = useRouter();
  const [counted, setCounted] = useState(s.closed?.countedCash != null ? String(s.closed.countedCash / 100) : "");
  const [note, setNote] = useState(s.closed?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setPending(loadQueue(shopId).length), 0);
    return () => clearTimeout(t);
  }, [shopId]);
  const countedPaise = counted === "" ? null : Math.round(Number(counted) * 100);
  const diff = countedPaise == null ? null : countedPaise - s.expectedCash;

  async function close() {
    setBusy(true);
    try {
      await api("/shop/billing/day", { body: { date: s.date, countedCash: countedPaise, note: note.trim() || null } });
      toast.success(s.closed ? "Day close updated" : "Day closed");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const tiles = [
    ["Sales", s.sales, "primary"],
    ["Cash", s.cash, ""],
    ["UPI", s.upi, ""],
    ["Card / other", s.card + s.other, ""],
    ...(s.credit || s.collected ? ([["On khata", s.credit, ""], ["Khata received", s.collected, ""]] as const) : []),
    ...(s.refunds ? ([["Refunds", s.refunds, ""]] as const) : []),
    ["Expenses", s.expenses, ""],
    [s.refunds ? "Profit (sales − refunds − expenses)" : "Profit (sales − expenses)", s.profit, s.profit >= 0 ? "success" : "danger"],
  ] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {branchName && <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">{branchName}</span>}
        <Input
          type="date"
          value={s.date}
          max={today}
          onChange={(e) => e.target.value && router.push(`/shop/billing/day?date=${e.target.value}`)}
          className="w-auto"
          aria-label="Date"
        />
        <p className="text-sm text-muted-foreground">
          {s.billCount} bill{s.billCount === 1 ? "" : "s"}
          {s.voidedCount ? ` · ${s.voidedCount} cancelled` : ""}
          {s.discount ? ` · ${formatINR(s.discount)} discount` : ""}
        </p>
      </div>
      {pending > 0 && s.date === today && (
        <p className="flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <CloudUpload className="size-4 shrink-0" /> {pending} bill{pending === 1 ? "" : "s"} on this device haven&apos;t synced, so they&apos;re not in these
          totals yet. Sync before closing the day.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {tiles.map(([label, v, tone]) => (
          <Card key={label} className={cn("gap-1 p-4", tone === "primary" && "bg-primary text-primary-foreground")}>
            <p className={cn("text-xs", tone === "primary" ? "opacity-80" : "text-muted-foreground")}>{label}</p>
            <p className={cn("text-xl font-bold tabular-nums", tone === "success" && "text-emerald-600", tone === "danger" && "text-red-600")}>
              {formatINR(v)}
            </p>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="gap-3 p-4">
          <p className="flex items-center gap-2 font-semibold">
            <CalendarCheck className="size-4 text-primary" /> {s.closed ? "Day closed" : "Close the day"}
          </p>
          <div className="rounded-xl bg-muted/60 p-3 text-sm">
            <p className="flex justify-between">
              <span>Cash sales</span>
              <span className="tabular-nums">{formatINR(s.cash)}</span>
            </p>
            {s.collectedCash > 0 && (
              <p className="flex justify-between">
                <span>Khata payments in cash</span>
                <span className="tabular-nums">+{formatINR(s.collectedCash)}</span>
              </p>
            )}
            <p className="flex justify-between">
              <span>Cash expenses</span>
              <span className="tabular-nums">−{formatINR(s.cashExpenses)}</span>
            </p>
            {s.cashRefunds > 0 && (
              <p className="flex justify-between">
                <span>Cash refunds</span>
                <span className="tabular-nums">−{formatINR(s.cashRefunds)}</span>
              </p>
            )}
            <p className="flex justify-between border-t pt-1 font-bold">
              <span>{drawers ? "Cash the day brought in" : "Cash that should be in the drawer"}</span>
              <span className="tabular-nums">{formatINR(s.expectedCash)}</span>
            </p>
          </div>
          {drawers ? (
            <p className="text-sm">
              {drawers.open.length > 0 ? (
                <span className="text-amber-700 dark:text-amber-400">Close {drawers.open.join(" and ")}&apos;s shift first.</span>
              ) : drawers.counted ? (
                <>
                  {drawers.counted} drawer{drawers.counted === 1 ? "" : "s"} counted: <DifferenceText d={drawers.difference} />
                </>
              ) : (
                <span className="text-muted-foreground">No drawer was counted on this day.</span>
              )}
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="counted">Cash counted in the drawer (₹)</Label>
              <Input
                id="counted"
                value={counted}
                onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ""))}
                inputMode="decimal"
                placeholder={String(s.expectedCash / 100)}
              />
              {diff != null && (
                <p className={cn("text-sm font-semibold", diff === 0 ? "text-emerald-600" : diff > 0 ? "text-sky-700" : "text-red-600")}>
                  {diff === 0 ? "Matches" : diff > 0 ? `${formatINR(diff)} extra` : `${formatINR(-diff)} short`}
                </p>
              )}
            </div>
          )}
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" rows={2} maxLength={300} />
          <Button onClick={close} disabled={busy || s.date > today || !!drawers?.open.length}>
            {busy && <Loader2 className="size-4 animate-spin" />} {s.closed ? "Update day close" : "Close day"}
          </Button>
          {s.closed && (
            <p className="text-xs text-muted-foreground">
              Closed {new Date(s.closed.closedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} with{" "}
              {formatINR(s.closed.sales)} sales.
            </p>
          )}
        </Card>
        {shifts && (
          <Card className="gap-1 p-4">
            <p className="font-semibold">Shifts</p>
            {shifts.length === 0 ? <p className="text-sm text-muted-foreground">No shifts closed on this day.</p> : <ShiftRows shifts={shifts} />}
          </Card>
        )}
        <Card className="gap-2 p-4">
          <p className="font-semibold">Top items</p>
          {s.topItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sales yet.</p>
          ) : (
            s.topItems.map((i) => (
              <p key={i.name} className="flex justify-between gap-2 text-sm">
                <span className="truncate">
                  {i.name} <span className="text-muted-foreground">× {Number(i.quantity.toFixed(3))}</span>
                </span>
                <span className="font-semibold tabular-nums">{formatINR(i.amount)}</span>
              </p>
            ))
          )}
        </Card>
      </div>
    </div>
  );
}
