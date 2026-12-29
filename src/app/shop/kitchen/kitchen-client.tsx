"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, ChefHat, Loader2, Printer, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/misc";
import { api, errorMessage } from "@/lib/api-client";
import { logEvent } from "@/lib/pos/events";
import { kotPrintsItself, printKot } from "@/lib/pos/kot";
import { cn } from "@/lib/utils";
import type { KitchenBoard } from "@/server/services/restaurant";

type Kot = KitchenBoard["kots"][number];

const COLUMNS: { status: Kot["status"]; title: string; tone: string }[] = [
  { status: "NEW", title: "New", tone: "border-sky-500" },
  { status: "PREPARING", title: "Cooking", tone: "border-orange-500" },
  { status: "READY", title: "Ready to serve", tone: "border-amber-500" },
];

const minutes = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));

/** A short beep for a new ticket (no sound file needed). */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.15;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.25);
    setTimeout(() => void ctx.close(), 500);
  } catch {
    /* no audio */
  }
}

/**
 * The kitchen screen: tickets oldest first in three columns. Refreshes every few seconds; a new ticket beeps
 * (and can print itself). Tap Start, then Ready; the waiter marks it served from the table.
 */
export function KitchenClient({ initial }: { initial: KitchenBoard }) {
  const [board, setBoard] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  // This screen's own choices, remembered on the device.
  const [sound, setSound] = useState(() => typeof window === "undefined" || localStorage.getItem("dx_kitchen_sound") !== "off");
  const [autoPrint, setAutoPrint] = useState(() => typeof window !== "undefined" && localStorage.getItem("dx_kitchen_print") === "on");
  const seen = useRef(new Set(initial.kots.map((k) => k.id)));

  const refresh = useCallback(async () => {
    try {
      const b = await api<KitchenBoard>("/shop/kitchen");
      const fresh = b.kots.filter((k) => k.status === "NEW" && !seen.current.has(k.id));
      b.kots.forEach((k) => seen.current.add(k.id));
      if (fresh.length) {
        if (sound) beep();
        if (autoPrint && !kotPrintsItself()) fresh.forEach((k) => printKot(k.ticket));
        toast.message(fresh.length === 1 ? `New KOT ${fresh[0].number} · ${fresh[0].tableName}` : `${fresh.length} new KOTs`);
      }
      setBoard(b);
      setNow(Date.now());
    } catch {
      /* keep showing what we have */
    }
  }, [sound, autoPrint]);
  useEffect(() => {
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  async function move(k: Kot, status: "PREPARING" | "READY" | "SERVED") {
    setBusy(k.id);
    try {
      await api(`/shop/kitchen/${k.id}`, { body: { status } });
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function toggle(key: "sound" | "print") {
    if (key === "sound") {
      localStorage.setItem("dx_kitchen_sound", sound ? "off" : "on");
      setSound(!sound);
      if (!sound) beep();
    } else {
      localStorage.setItem("dx_kitchen_print", autoPrint ? "off" : "on");
      setAutoPrint(!autoPrint);
    }
  }

  const open = board.kots.filter((k) => k.status !== "SERVED" && k.status !== "CANCELLED");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h1 className="text-xl font-bold">Kitchen</h1>
          <p className="text-sm text-muted-foreground">
            {open.length ? `${open.length} open ticket${open.length === 1 ? "" : "s"}` : "No open tickets"}
            {board.branch.name ? ` · ${board.branch.name}` : ""}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => toggle("sound")} aria-pressed={sound}>
          {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} Sound {sound ? "on" : "off"}
        </Button>
        <Button variant={autoPrint ? "default" : "outline"} size="sm" onClick={() => toggle("print")} aria-pressed={autoPrint}>
          <Printer className="size-4" /> Auto-print {autoPrint ? "on" : "off"}
        </Button>
      </div>

      {open.length === 0 ? (
        <EmptyState icon={ChefHat} title="All caught up" description="New orders from tables show up here as tickets (KOT) as soon as they're sent." />
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          {COLUMNS.map((col) => {
            const kots = open.filter((k) => k.status === col.status);
            return (
              <section key={col.status} className="space-y-2">
                <h2 className="text-sm font-semibold text-muted-foreground">
                  {col.title} · {kots.length}
                </h2>
                {kots.map((k) => {
                  const age = minutes(k.createdAt, now);
                  return (
                    <Card key={k.id} className={cn("gap-2 border-l-4 p-3", col.tone)}>
                      <div className="flex items-start gap-2">
                        <div className="flex-1">
                          <p className="text-lg leading-tight font-extrabold">
                            KOT {k.number} · {k.tableName}
                          </p>
                          <p className="text-xs text-muted-foreground">{k.waiterName ?? ""}</p>
                        </div>
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", age >= 20 ? "bg-red-100 text-red-800" : age >= 10 ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground")}>
                          {age} min
                        </span>
                        <Button variant="ghost" size="icon" className="size-7" onClick={() => (printKot(k.ticket), logEvent(initial.shop.id, { type: "KOT_PRINT", note: `KOT ${k.number}, ${k.tableName}` }))} aria-label={`Print KOT ${k.number}`}>
                          <Printer className="size-4" />
                        </Button>
                      </div>
                      <ul className="space-y-0.5">
                        {k.items.map((i) => (
                          <li key={i.id} className={cn("text-sm", i.cancelled && "text-muted-foreground line-through")}>
                            <span className="font-bold">{Number.isInteger(i.quantity) ? i.quantity : i.quantity.toFixed(2)} ×</span> {i.name}
                            {i.cancelled && <span className="ml-1 text-xs font-semibold no-underline">(cancelled)</span>}
                            {i.note && <span className="block pl-5 text-xs font-semibold text-orange-700 dark:text-orange-300">&gt; {i.note}</span>}
                          </li>
                        ))}
                      </ul>
                      {board.me.kitchen && k.status === "NEW" && (
                        <div className="grid grid-cols-2 gap-2">
                          <Button variant="outline" disabled={busy === k.id} onClick={() => move(k, "PREPARING")}>
                            Start cooking
                          </Button>
                          <Button disabled={busy === k.id} onClick={() => move(k, "READY")}>
                            {busy === k.id && <Loader2 className="size-4 animate-spin" />} Ready
                          </Button>
                        </div>
                      )}
                      {board.me.kitchen && k.status === "PREPARING" && (
                        <Button disabled={busy === k.id} onClick={() => move(k, "READY")}>
                          {busy === k.id && <Loader2 className="size-4 animate-spin" />} Ready
                        </Button>
                      )}
                      {k.status === "READY" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex basis-full items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            <BellRing className="size-3.5" /> Waiting for the waiter
                          </span>
                          {board.me.counter && (
                            <Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => move(k, "SERVED")}>
                              Served
                            </Button>
                          )}
                          {board.me.kitchen && (
                            <Button size="sm" variant="ghost" disabled={busy === k.id} onClick={() => move(k, "PREPARING")}>
                              Not yet
                            </Button>
                          )}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
