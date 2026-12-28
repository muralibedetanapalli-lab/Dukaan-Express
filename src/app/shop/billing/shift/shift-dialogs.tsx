"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { newClientId } from "@/lib/pos/store";
import { cn } from "@/lib/utils";

const paise = (s: string) => Math.round(Number(s) * 100);
const isMoney = (s: string) => /^\d+(\.\d{0,2})?$/.test(s);
const clean = (s: string) => s.replace(/[^\d.]/g, "").slice(0, 10);

/** "₹50 short", "₹20 extra" or "Matches". */
export const differenceText = (d: number) => (d === 0 ? "Matches" : d < 0 ? `${formatINR(-d)} short` : `${formatINR(d)} extra`);
export const DifferenceText = ({ d, className }: { d: number; className?: string }) => <span className={cn("font-semibold", d < 0 ? "text-red-600" : d > 0 ? "text-sky-700 dark:text-sky-400" : "text-emerald-600", className)}>{differenceText(d)}</span>;

export function OpenShiftDialog({ onClose, onOpened }: { onClose: () => void; onOpened: (openedAt: string) => void }) {
  const [cash, setCash] = useState("");
  const [busy, setBusy] = useState(false);
  const [clientRef] = useState(newClientId);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await api<{ openedAt: string }>("/shop/billing/shifts", { body: { openingCash: paise(cash), clientRef } });
              toast.success("Shift opened");
              onOpened(r.openedAt);
            } catch (err) {
              toast.error(errorMessage(err));
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Open your shift</DialogTitle>
            <DialogDescription>Count the cash already in the drawer. Enter 0 if it&apos;s empty.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="opening">Cash in the drawer now (₹)</Label>
            <Input id="opening" value={cash} onChange={(e) => setCash(clean(e.target.value))} inputMode="decimal" placeholder="1000" autoFocus />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy || !isMoney(cash)} className="w-full sm:w-auto">
              {busy && <Loader2 className="size-4 animate-spin" />} Open shift
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CashMoveDialog({ type, onClose, onDone }: { type: "IN" | "OUT"; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [clientRef] = useState(newClientId);
  const out = type === "OUT";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api("/shop/billing/shifts", { method: "PATCH", body: { type, amount: paise(amount), reason: reason.trim(), clientRef } });
              toast.success("Saved");
              onDone();
            } catch (err) {
              toast.error(errorMessage(err));
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{out ? "Take cash out" : "Put cash in"}</DialogTitle>
            <DialogDescription>{out ? "For example cash given to the owner or taken to the bank. Record shop costs in Expenses instead." : "For example change brought from the bank."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="move-amount">Amount (₹)</Label>
            <Input id="move-amount" value={amount} onChange={(e) => setAmount(clean(e.target.value))} inputMode="decimal" autoFocus />
          </div>
          <div className="space-y-1">
            <Label htmlFor="move-reason">What it&apos;s for</Label>
            <Input id="move-reason" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 200))} placeholder={out ? "Given to the owner" : "Change from the bank"} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy || !isMoney(amount) || paise(amount) < 1 || reason.trim().length < 3} className="w-full sm:w-auto">
              {busy && <Loader2 className="size-4 animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Count first; the difference shows only after that, and then needs a reason. */
export function CloseShiftDialog({ id, person, onClose, onDone }: { id: string; /** Someone else's shift (manager or owner). */ person?: string; onClose: () => void; onDone: () => void }) {
  const [cash, setCash] = useState("");
  const [reason, setReason] = useState("");
  const [diff, setDiff] = useState<{ difference: number; expected: number } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await api<{ closed: boolean; difference: number; expected: number }>(`/shop/billing/shifts/${id}`, { body: { countedCash: paise(cash), reason: diff ? reason.trim() || null : null } });
              if (r.closed) {
                toast.success(r.difference === 0 ? "Shift closed. The cash matches." : `Shift closed: ${differenceText(r.difference)}`);
                return onDone();
              }
              setDiff(r);
            } catch (err) {
              toast.error(errorMessage(err));
            }
            setBusy(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>{person ? `Close ${person}'s shift` : "Close your shift"}</DialogTitle>
            <DialogDescription>Count all the cash in the drawer, including what it started with.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="counted">Cash counted (₹)</Label>
            <Input id="counted" value={cash} onChange={(e) => setCash(clean(e.target.value))} inputMode="decimal" autoFocus />
          </div>
          {diff && (
            <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
              <p>
                There should be {formatINR(diff.expected)}: <DifferenceText d={diff.difference} />. Count again, or say what happened. Your first count is kept.
              </p>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} rows={2} placeholder="Why is it different?" aria-label="Why is it different?" />
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy || !isMoney(cash)} className="w-full sm:w-auto">
              {busy && <Loader2 className="size-4 animate-spin" />} {diff ? "Close shift" : "Check and close"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
