"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";
import { refundForLines } from "@/lib/bill-checks";
import { formatINR } from "@/lib/money";
import { newClientId } from "@/lib/pos/store";
import { cn } from "@/lib/utils";
import { refundedOf, type B } from "./bills-client";

const MODES = [
  { key: "CASH", label: "Cash" },
  { key: "UPI", label: "UPI" },
  { key: "CARD", label: "Card" },
  { key: "OTHER", label: "Other" },
] as const;

/** Refund part of a bill, or cancel it. The owner does it here; staff send it to the owner. */
export function AdjustDialog({ bill, type, owner, onClose, onDone }: { bill: B; type: "REFUND" | "CANCEL"; owner: boolean; onClose: () => void; onDone: () => void }) {
  const [clientRef] = useState(newClientId);
  const [by, setBy] = useState<"items" | "amount">("items");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [rupees, setRupees] = useState("");
  const [mode, setMode] = useState<(typeof MODES)[number]["key"]>(bill.paymentMode === "CREDIT" ? "CASH" : (bill.paymentMode as "CASH"));
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const refund = type === "REFUND";
  const khata = bill.paymentMode === "CREDIT";
  const left = bill.total - refundedOf(bill);
  const leftQty = (id: string, quantity: number) => Math.round((quantity - bill.refunds.flatMap((r) => r.lines).reduce((s, l) => s + (l.billItemId === id ? l.quantity : 0), 0)) * 1000) / 1000;

  const picked = bill.items.map((i) => ({ item: i, quantity: Number(qty[i.id] || 0), max: leftQty(i.id, i.quantity) })).filter((x) => x.quantity > 0);
  const tooMany = by === "items" && picked.some((x) => x.quantity > x.max);
  const amount = by === "items" ? Math.min(left, picked.reduce((s, x) => s + refundForLines(bill, [{ lineTotal: x.item.lineTotal, quantity: x.item.quantity, refund: x.quantity }]), 0)) : Math.round((Number(rupees) || 0) * 100);
  const canRestock = by === "items" && picked.some((x) => x.item.tracked);
  const ok = reason.trim().length >= 3 && (!refund || (amount > 0 && amount <= left && !tooMany));

  async function send() {
    setBusy(true);
    try {
      await api(`/shop/billing/bills/${bill.id}/adjust`, {
        body: {
          type,
          clientRef,
          reason: reason.trim(),
          ...(refund
            ? {
                paymentMode: mode,
                ...(by === "items" ? { lines: picked.map((x) => ({ billItemId: x.item.id, quantity: x.quantity })), restock: canRestock && restock } : { amount }),
              }
            : {}),
        },
      });
      toast.success(owner ? (refund ? `${formatINR(amount)} refunded on bill ${bill.number}` : `Bill ${bill.number} cancelled`) : "Sent to the owner");
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {refund ? `Refund on bill #${bill.number}` : `Cancel bill #${bill.number}?`}
          </DialogTitle>
          <DialogDescription>
            {refund ? "The bill stays as it was printed. The refund is recorded next to it." : "It won't count in sales any more, and its items go back to stock."}
            {!owner && " The owner has to approve it first."}
          </DialogDescription>
        </DialogHeader>
        {refund && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              {(["items", "amount"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setBy(k)} aria-pressed={by === k} className={cn("rounded-xl border py-2 text-sm font-semibold", by === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                  {k === "items" ? "For items" : "An amount"}
                </button>
              ))}
            </div>
            {by === "items" ? (
              <ul className="divide-y rounded-xl border">
                {bill.items.map((i) => {
                  const max = leftQty(i.id, i.quantity);
                  const n = Number(qty[i.id] || 0);
                  return (
                    <li key={i.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{i.name}</span>
                        <span className={cn("text-xs", n > max ? "text-red-600" : "text-muted-foreground")}>
                          {max > 0 ? `${max} on the bill · ${formatINR(i.unitPrice)} each` : "Already refunded"}
                        </span>
                      </span>
                      <Input
                        value={qty[i.id] ?? ""}
                        onChange={(e) => setQty({ ...qty, [i.id]: e.target.value.replace(/[^\d.]/g, "") })}
                        inputMode="decimal"
                        placeholder="0"
                        disabled={max <= 0}
                        className="h-8 w-16 text-center"
                        aria-label={`Quantity of ${i.name} to refund`}
                      />
                      <Button type="button" size="sm" variant="ghost" disabled={max <= 0} onClick={() => setQty({ ...qty, [i.id]: String(max) })}>
                        All
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="refund-amount">Amount to give back (₹)</Label>
                <Input id="refund-amount" value={rupees} onChange={(e) => setRupees(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={`Up to ${left / 100}`} />
              </div>
            )}
            {bill.discount > 0 && by === "items" && <p className="text-xs text-muted-foreground">The bill had a discount, so each item is refunded at what the customer actually paid.</p>}
            <div className="rounded-xl bg-muted/60 p-3 text-sm">
              <p className="flex justify-between">
                <span>Bill {bill.refunds.length ? "after earlier refunds" : "as printed"}</span>
                <span className="tabular-nums">{formatINR(left)}</span>
              </p>
              <p className={cn("flex justify-between", amount > left && "text-red-600")}>
                <span>Refund</span>
                <span className="tabular-nums">−{formatINR(amount)}</span>
              </p>
              <p className="flex justify-between border-t pt-1 font-bold">
                <span>New total</span>
                <span className="tabular-nums">{formatINR(Math.max(0, left - amount))}</span>
              </p>
            </div>
            {khata ? (
              <p className="text-sm text-muted-foreground">This bill is on khata, so the amount comes off what {bill.customerName ?? "the customer"} owes.</p>
            ) : (
              <div className="space-y-1">
                <Label>Money goes back by</Label>
                <div className="grid grid-cols-4 gap-1.5">
                  {MODES.map((m) => (
                    <button key={m.key} type="button" onClick={() => setMode(m.key)} aria-pressed={mode === m.key} className={cn("rounded-lg border py-2 text-sm font-semibold", mode === m.key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted")}>
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {canRestock && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={restock} onCheckedChange={(v) => setRestock(v === true)} /> Put the items back in stock
              </label>
            )}
          </>
        )}
        <div className="space-y-1">
          <Label htmlFor="adjust-reason">Reason</Label>
          <Textarea id="adjust-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={refund ? "e.g. customer returned one item" : "e.g. billed twice"} rows={2} maxLength={200} />
        </div>
        <Button variant={refund ? "default" : "destructive"} disabled={busy || !ok} onClick={send}>
          {busy && <Loader2 className="size-4 animate-spin" />} {owner ? (refund ? `Refund ${formatINR(amount)}` : "Cancel bill") : "Ask the owner"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
