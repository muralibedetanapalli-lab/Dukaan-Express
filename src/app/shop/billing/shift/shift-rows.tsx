"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import type { ShiftListRow, ShiftTotals } from "@/server/services/shifts";
import { CloseShiftDialog, DifferenceText } from "./shift-dialogs";

export const shiftTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** What the drawer should hold, line by line. */
const lines = (t: ShiftTotals): [string, number][] =>
  (
    [
      ["Started with", t.opening],
      ["Cash bills", t.cashSales],
      ["Khata paid in cash", t.khataCash],
      ["Cash put in", t.cashIn],
      ["Cash taken out", -t.cashOut],
      ["Cash refunds", -t.cashRefunds],
      ["Cash expenses", -t.cashExpenses],
    ] as [string, number][]
  ).filter(([, v], i) => i < 2 || v !== 0);

/** Shifts for a manager or the owner: how each drawer came out, and a tick once someone has looked. */
export function ShiftRows({ shifts }: { shifts: (ShiftListRow & { branch?: string | null })[] }) {
  const router = useRouter();
  const [closing, setClosing] = useState<ShiftListRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  async function checked(id: string) {
    setBusy(id);
    try {
      await api(`/shop/billing/shifts/${id}`, { method: "PATCH", body: {} });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
      router.refresh();
    }
  }
  return (
    <>
      <ul className="divide-y text-sm">
        {shifts.map((s) => (
          <li key={s.id} className="space-y-1 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold">
                  {s.name} {!s.closedAt && <Pill tone="info">Open</Pill>} {s.reviewedBy && <Pill tone="success">Checked</Pill>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[`${shiftTime(s.openedAt)}${s.closedAt ? ` to ${shiftTime(s.closedAt)}` : ""}`, s.branch, s.closedBy && `closed by ${s.closedBy}`].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                {s.difference != null && <DifferenceText d={s.difference} className="block" />}
                {s.expected != null && <span className="text-xs text-muted-foreground">should be {formatINR(s.expected)}</span>}
              </div>
            </div>
            {s.reason && <p className="break-words">&ldquo;{s.reason}&rdquo;</p>}
            {s.closedAt && s.firstCount !== s.counted && <p className="text-xs text-amber-700 dark:text-amber-400">First count was {formatINR(s.firstCount ?? 0)}, then {formatINR(s.counted ?? 0)}.</p>}
            {s.late > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{formatINR(s.late)} of cash bills made without internet arrived after this was counted.</p>}
            {s.totals && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">
                  {s.totals.bills} bill{s.totals.bills === 1 ? "" : "s"}, {formatINR(s.totals.sales)}
                </summary>
                <div className="mt-1 rounded-lg bg-muted/60 p-2">
                  {lines(s.totals).map(([k, v]) => (
                    <p key={k} className="flex justify-between gap-2">
                      <span>{k}</span>
                      <span className="tabular-nums">
                        {v < 0 ? "−" : ""}
                        {formatINR(Math.abs(v))}
                      </span>
                    </p>
                  ))}
                  <p className="mt-1 border-t pt-1">
                    Not in the drawer: UPI {formatINR(s.totals.upi)}, card {formatINR(s.totals.card)}, other {formatINR(s.totals.other)}, khata {formatINR(s.totals.khata)}
                  </p>
                </div>
              </details>
            )}
            {(s.canReview || s.canClose) && (
              <div className="flex justify-end gap-2">
                {s.canClose && (
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setClosing(s)}>
                    Close it
                  </Button>
                )}
                {s.canReview && (
                  <Button size="sm" variant="outline" className="h-7" disabled={busy === s.id} onClick={() => checked(s.id)}>
                    {busy === s.id ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Checked
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {closing && (
        <CloseShiftDialog
          id={closing.id}
          person={closing.name}
          onClose={() => setClosing(null)}
          onDone={() => {
            setClosing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
