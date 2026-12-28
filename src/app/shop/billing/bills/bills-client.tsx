"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, CloudUpload, Hourglass, Printer, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { logoEscPos, printReceiptInBrowser, receiptEscPos, receiptLines, toBase64, type ReceiptShop } from "@/lib/pos/receipt";
import { canUseBluetooth, loadPrinter, printBytes } from "@/lib/pos/printer";
import { loadQueue } from "@/lib/pos/store";
import { logEvent } from "@/lib/pos/events";
import { AdjustDialog } from "./adjust-dialog";

export type B = {
  id: string;
  number: number;
  clientId: string;
  token: number | null;
  status: "PAID" | "VOID";
  billedAt: string;
  cashierName: string;
  paymentMode: string;
  subtotal: number;
  discount: number;
  total: number;
  cashReceived: number | null;
  customerName: string | null;
  customerPhone: string | null;
  voidReason: string | null;
  adjustReason: string | null;
  refunds: { id: string; amount: number; mode: string; reason: string; by: string; at: string; lines: { billItemId: string; quantity: number }[] }[];
  /** A change someone asked for, waiting for the owner. */
  waiting: { id: string; kind: string; amount: number; by: string; mine: boolean } | null;
  items: { id: string; tracked: boolean; lineTotal: number; name: string; variant: string | null; quantity: number; unitPrice: number }[];
};
export const refundedOf = (b: B) => b.refunds.reduce((s, r) => s + r.amount, 0);
const MODE: Record<string, string> = { CASH: "cash", UPI: "UPI", CARD: "card", OTHER: "other", CREDIT: "taken off khata" };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

export function BillsClient({
  date,
  openId,
  today,
  owner,
  shop,
  bills,
}: {
  date: string;
  openId: string | null;
  today: string;
  owner: boolean;
  shop: ReceiptShop & { id: string; logoUrl?: string | null };
  bills: B[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(openId);
  const [change, setChange] = useState<{ bill: B; type: "REFUND" | "CANCEL" } | null>(null);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setPending(loadQueue(shop.id).length), 0);
    return () => clearTimeout(t);
  }, [shop.id]);
  const paid = bills.filter((b) => b.status === "PAID");
  const total = paid.reduce((s, b) => s + b.total, 0);
  const refunded = paid.reduce((s, b) => s + refundedOf(b), 0);

  async function print(b: B) {
    const printed = () => logEvent(shop.id, { type: "REPRINT", billRef: b.id, amount: b.total });
    const p = loadPrinter();
    const lines = receiptLines(shop, { ...b, localRef: b.clientId.slice(0, 8), copy: true, cancelled: b.status === "VOID", refunded: refundedOf(b) }, p.width === 80 ? 48 : 32);
    if (canUseBluetooth() && p.address) {
      try {
        await printBytes(p.address, toBase64(receiptEscPos(lines, await logoEscPos(shop.logoUrl, p.width))));
        toast.success("Printed");
        printed();
      } catch (e) {
        toast.error(`Printer: ${errorMessage(e)}`);
      }
    } else {
      printReceiptInBrowser(lines, p.width, shop.logoUrl);
      printed();
    }
  }

  async function withdraw(id: string) {
    try {
      await api(`/shop/billing/approvals/${id}`, { method: "PATCH", body: { action: "withdraw" } });
      toast.success("Request taken back");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="date"
          value={date}
          max={today}
          onChange={(e) => e.target.value && router.push(`/shop/billing/bills?date=${e.target.value}`)}
          className="w-auto"
          aria-label="Date"
        />
        <p className="text-sm text-muted-foreground">
          {paid.length} bill{paid.length === 1 ? "" : "s"} · <b className="text-foreground">{formatINR(total)}</b>
          {refunded > 0 && ` · ${formatINR(refunded)} refunded`}
        </p>
      </div>
      {pending > 0 && date === today && (
        <p className="flex items-center gap-2 rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
          <CloudUpload className="size-4" /> {pending} bill{pending === 1 ? "" : "s"} on this device haven&apos;t synced yet. Open New bill with internet on to
          send them.
        </p>
      )}
      {bills.length === 0 ? (
        <EmptyState icon={ReceiptText} title="No bills on this day" />
      ) : (
        <Card className="gap-0 divide-y overflow-hidden p-0">
          {bills.map((b) => (
            <div key={b.id} className={cn(b.status === "VOID" && "opacity-60")}>
              <button
                type="button"
                onClick={() => setOpen(open === b.id ? null : b.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50"
              >
                <span className="w-12 text-sm font-bold">#{b.number}</span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="flex flex-wrap items-center gap-1.5">
                    {time(b.billedAt)}
                    {b.token && <Pill tone="info">Token {b.token}</Pill>}
                    {b.status === "VOID" && <Pill tone="danger">Cancelled</Pill>}
                    {b.refunds.length > 0 && <Pill tone="warning">Refunded {formatINR(refundedOf(b))}</Pill>}
                    {b.waiting && <Pill tone="warning">Waiting for owner</Pill>}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {b.items.length} item{b.items.length === 1 ? "" : "s"} · {b.paymentMode === "CREDIT" ? `Khata${b.customerName ? ` (${b.customerName})` : ""}` : b.paymentMode} · {b.cashierName}
                  </span>
                </span>
                <span className={cn("font-bold tabular-nums", b.status === "VOID" && "line-through")}>{formatINR(b.total)}</span>
                <ChevronDown className={cn("size-4 text-muted-foreground transition", open === b.id && "rotate-180")} />
              </button>
              {open === b.id && (
                <div className="space-y-2 bg-muted/30 px-4 pb-3 text-sm">
                  {b.items.map((i, n) => (
                    <p key={n} className="flex justify-between gap-2">
                      <span>
                        {i.quantity} × {i.name}
                        {i.variant ? ` (${i.variant})` : ""}
                      </span>
                      <span className="tabular-nums">{formatINR(Math.round(i.quantity * i.unitPrice))}</span>
                    </p>
                  ))}
                  {b.discount > 0 && <p className="text-muted-foreground">Discount {formatINR(b.discount)}</p>}
                  {b.adjustReason && <p className="text-muted-foreground">Reason: {b.adjustReason}</p>}
                  {b.refunds.length > 0 && (
                    <div className="rounded-lg border bg-card p-2">
                      <p className="flex justify-between">
                        <span>Billed at first</span>
                        <span className="tabular-nums">{formatINR(b.total)}</span>
                      </p>
                      {b.refunds.map((r) => (
                        <p key={r.id} className="flex justify-between gap-2 text-red-700 dark:text-red-300">
                          <span className="min-w-0">
                            Refund ({MODE[r.mode] ?? r.mode}): {r.reason}
                            <span className="block text-xs text-muted-foreground">
                              {r.by}, {new Date(r.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}
                            </span>
                          </span>
                          <span className="tabular-nums">−{formatINR(r.amount)}</span>
                        </p>
                      ))}
                      <p className="flex justify-between border-t pt-1 font-semibold">
                        <span>Now</span>
                        <span className="tabular-nums">{formatINR(b.total - refundedOf(b))}</span>
                      </p>
                    </div>
                  )}
                  {b.waiting && (
                    <p className="flex flex-wrap items-center gap-2 text-amber-800 dark:text-amber-200">
                      <Hourglass className="size-4 shrink-0" /> {b.waiting.by} asked to {b.waiting.kind === "CANCEL" ? "cancel this bill" : `refund ${formatINR(b.waiting.amount)}`}.
                      {owner ? (
                        <Link href="/shop/billing/checks" className="font-semibold underline">
                          Answer
                        </Link>
                      ) : (
                        b.waiting.mine && (
                          <button type="button" className="font-semibold underline" onClick={() => withdraw(b.waiting!.id)}>
                            Take it back
                          </button>
                        )
                      )}
                    </p>
                  )}
                  {(b.customerName || b.customerPhone) && (
                    <p className="text-muted-foreground">Customer: {[b.customerName, b.customerPhone].filter(Boolean).join(" · ")}</p>
                  )}
                  {b.voidReason && <p className="text-red-700">Cancelled: {b.voidReason}</p>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => print(b)}>
                      <Printer className="size-4" /> Reprint
                    </Button>
                    {b.status === "PAID" && !b.waiting && refundedOf(b) < b.total && (
                      <Button size="sm" variant="outline" onClick={() => setChange({ bill: b, type: "REFUND" })}>
                        {owner ? "Refund" : "Ask for a refund"}
                      </Button>
                    )}
                    {b.status === "PAID" && !b.waiting && b.refunds.length === 0 && (
                      <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setChange({ bill: b, type: "CANCEL" })}>
                        {owner ? "Cancel bill" : "Ask to cancel"}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
      {change && (
        <AdjustDialog
          key={change.bill.id + change.type}
          bill={change.bill}
          type={change.type}
          owner={owner}
          onClose={() => setChange(null)}
          onDone={() => {
            setChange(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
