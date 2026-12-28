"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, CloudUpload, HandCoins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import { loadQueue } from "@/lib/pos/store";
import type { MyShift } from "@/server/services/shifts";
import { CashMoveDialog, CloseShiftDialog, DifferenceText, OpenShiftDialog } from "./shift-dialogs";
import { shiftTime } from "./shift-rows";

export function ShiftClient({ data, shopId }: { data: MyShift; shopId: string }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"open" | "IN" | "OUT" | "close" | null>(null);
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const look = () => setWaiting(loadQueue(shopId).length);
    const [t, i] = [setTimeout(look, 0), setInterval(look, 5_000)];
    return () => (clearTimeout(t), clearInterval(i));
  }, [shopId]);
  const done = () => {
    setDialog(null);
    router.refresh();
  };
  const s = data.open;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="gap-3 self-start p-4">
        <h1 className="flex items-center gap-2 font-semibold">
          <HandCoins className="size-4 text-primary" /> {s ? "Your shift is open" : "No shift open"}
        </h1>
        {!s ? (
          <>
            <p className="text-sm text-muted-foreground">Open a shift before you bill. When you finish, count the drawer and close it.</p>
            <Button onClick={() => setDialog("open")}>Open shift</Button>
          </>
        ) : (
          <>
            <div className="rounded-xl bg-muted/60 p-3 text-sm">
              <Line left="Opened" right={shiftTime(s.openedAt)} />
              <Line left="Started with" right={formatINR(s.openingCash)} />
              <Line left="Bills" right={String(s.bills)} />
            </div>
            {s.moves.length > 0 && (
              <ul className="divide-y text-sm">
                {s.moves.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2 py-2">
                    <span className="min-w-0 break-words">
                      {m.reason} <span className="text-xs text-muted-foreground">{shiftTime(m.at)}</span>
                    </span>
                    <span className="font-semibold tabular-nums">
                      {m.type === "IN" ? "+" : "−"}
                      {formatINR(m.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => setDialog("IN")}>
                <ArrowDownToLine className="size-4" /> Put cash in
              </Button>
              <Button variant="outline" onClick={() => setDialog("OUT")}>
                <ArrowUpFromLine className="size-4" /> Take cash out
              </Button>
            </div>
            {waiting > 0 && (
              <p className="flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <CloudUpload className="size-4 shrink-0" /> {waiting} bill{waiting === 1 ? "" : "s"} on this device {waiting === 1 ? "hasn't" : "haven't"} synced. Open New bill with internet on first, so {waiting === 1 ? "it counts" : "they count"} in this shift.
              </p>
            )}
            <Button onClick={() => setDialog("close")} disabled={waiting > 0}>
              Count cash and close
            </Button>
          </>
        )}
      </Card>
      <Card className="gap-2 self-start p-4">
        <h2 className="font-semibold">Your last shifts</h2>
        {data.past.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
        <ul className="divide-y text-sm">
          {data.past.map((p) => (
            <li key={p.id} className="flex justify-between gap-2 py-2">
              <span>
                {shiftTime(p.openedAt)} to {shiftTime(p.closedAt!)}
                {p.closedBy && <span className="block text-xs text-muted-foreground">closed by {p.closedBy}</span>}
              </span>
              <span className="text-right tabular-nums">
                {formatINR(p.counted ?? 0)}
                <DifferenceText d={p.difference ?? 0} className="block text-xs" />
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {dialog === "open" && <OpenShiftDialog onClose={() => setDialog(null)} onOpened={done} />}
      {(dialog === "IN" || dialog === "OUT") && <CashMoveDialog type={dialog} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "close" && s && <CloseShiftDialog id={s.id} onClose={() => setDialog(null)} onDone={done} />}
    </div>
  );
}

const Line = ({ left, right }: { left: string; right: string }) => (
  <p className="flex justify-between gap-2">
    <span>{left}</span>
    <span className="tabular-nums">{right}</span>
  </p>
);
