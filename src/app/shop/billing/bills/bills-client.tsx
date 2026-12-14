"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, CloudUpload, Loader2, Printer, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { logoEscPos, printReceiptInBrowser, receiptEscPos, receiptLines, toBase64, type ReceiptShop } from "@/lib/pos/receipt";
import { canUseBluetooth, loadPrinter, printBytes } from "@/lib/pos/printer";
import { loadQueue } from "@/lib/pos/store";

type B = {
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
  items: { name: string; variant: string | null; quantity: number; unitPrice: number }[];
};

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

export function BillsClient({
  date,
  today,
  owner,
  shop,
  bills,
}: {
  date: string;
  today: string;
  owner: boolean;
  shop: ReceiptShop & { id: string; logoUrl?: string | null };
  bills: B[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<B | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setPending(loadQueue(shop.id).length), 0);
    return () => clearTimeout(t);
  }, [shop.id]);
  const paid = bills.filter((b) => b.status === "PAID");
  const total = paid.reduce((s, b) => s + b.total, 0);

  async function print(b: B) {
    const p = loadPrinter();
    const lines = receiptLines(shop, { ...b, localRef: b.clientId.slice(0, 8) }, p.width === 80 ? 48 : 32);
    if (canUseBluetooth() && p.address) {
      try {
        await printBytes(p.address, toBase64(receiptEscPos(lines, await logoEscPos(shop.logoUrl, p.width))));
        toast.success("Printed");
      } catch (e) {
        toast.error(`Printer: ${errorMessage(e)}`);
      }
    } else printReceiptInBrowser(lines, p.width, shop.logoUrl);
  }

  async function doVoid() {
    if (!voiding) return;
    setBusy(true);
    try {
      await api(`/shop/billing/bills/${voiding.id}/void`, { body: { reason: reason.trim() } });
      toast.success(`Bill ${voiding.number} cancelled`);
      setVoiding(null);
      setReason("");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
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
                  {(b.customerName || b.customerPhone) && (
                    <p className="text-muted-foreground">Customer: {[b.customerName, b.customerPhone].filter(Boolean).join(" · ")}</p>
                  )}
                  {b.voidReason && <p className="text-red-700">Cancelled: {b.voidReason}</p>}
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => print(b)}>
                      <Printer className="size-4" /> Reprint
                    </Button>
                    {owner && b.status === "PAID" && (
                      <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setVoiding(b)}>
                        Cancel bill
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
      <Dialog open={!!voiding} onOpenChange={(o) => !o && !busy && setVoiding(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel bill #{voiding?.number}?</DialogTitle>
            <DialogDescription>It won&apos;t count in sales any more, and its items go back to stock.</DialogDescription>
          </DialogHeader>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. billed twice" rows={2} maxLength={200} />
          <Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={doVoid}>
            {busy && <Loader2 className="size-4 animate-spin" />} Cancel bill
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
