"use client";

/* eslint-disable react-hooks/set-state-in-effect -- holds kept on this device, which the server can't render */

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { holdMatches, type HoldLine } from "@/lib/pos/hold";
import { loadHeld, loadServerHolds, saveHeld, saveServerHolds, type HeldBill } from "@/lib/pos/store";
import { isRefused } from "@/lib/pos/sync";
import type { HoldView } from "@/server/services/holds";

type Local = HeldBill<HoldLine>;
export type HoldRow = {
  /** The id it got on the device: the same before and after it reaches the server. */
  key: string;
  /** Empty until the server has given it a number. */
  code: string;
  name: string;
  customerName: string | null;
  customerPhone: string | null;
  table: string | null;
  amount: number;
  itemCount: number;
  heldAt: string;
  by: string | null;
  openAt: string | null;
};

const paise = (s: string) => Math.round((Number(s) || 0) * 100);
export const linesValue = (ls: { quantity: number; unitPrice: number }[]) => ls.reduce((s, l) => s + Math.round(l.unitPrice * l.quantity), 0);

/**
 * The outlet's bills on hold, the same on every counter. A new hold is kept on this device first and sent right away,
 * so holding works without internet; it gets its number (H001…) when it arrives.
 */
export function useHolds(key: string, branchId: string | null, waitingBills: { holdId?: string | null }[], onScreen: string | null) {
  const [local, setLocal] = useState<Local[]>([]);
  const [server, setServer] = useState<HoldView[]>([]);
  /** Billed on this screen: hidden while the bill is on its way to the server. */
  const [billed, setBilled] = useState<string[]>([]);
  const running = useRef<Promise<void> | null>(null);

  const putLocal = useCallback(
    (list: Local[]) => {
      saveHeld(key, list);
      setLocal(list);
    },
    [key],
  );
  const putServer = useCallback(
    (list: HoldView[]) => {
      saveServerHolds(key, list);
      setServer(list);
    },
    [key],
  );

  const run = useCallback(async () => {
    if (!navigator.onLine) return;
    for (const h of loadHeld<HoldLine>(key)) {
      const send = (x: Local) =>
        api<HoldView>("/shop/billing/holds", {
          body: {
            clientId: x.id,
            ...(x.serverId ? { id: x.serverId, version: x.serverVersion } : {}),
            ...(x.branchId !== undefined ? { branchId: x.branchId } : {}),
            name: x.name ?? null,
            customerName: x.customerName ?? null,
            customerPhone: x.customerPhone ?? null,
            lines: x.lines,
            discount: paise(x.discount),
            heldAt: x.heldAt,
          },
          timeoutMs: 15_000,
        });
      try {
        let saved: HoldView;
        try {
          saved = await send(h);
        } catch (e) {
          if (!h.serverId || (e as { status?: number }).status !== 409) throw e;
          // Someone else changed or billed that hold meanwhile. Keep this version as a hold of its own rather than losing it.
          toast.warning(`${errorMessage(e)}. Your version is kept as a separate hold.`);
          saved = await send({ ...h, serverId: null, name: `${h.name ?? "Walk-in"} (copy)`.slice(0, 60) });
        }
        putLocal(loadHeld<HoldLine>(key).filter((x) => x.id !== h.id));
        putServer([...loadServerHolds<HoldView>(key).filter((x) => x.id !== saved.id), saved]);
        toast.success(`${saved.code} ${saved.name} is on hold`);
      } catch (e) {
        if (!isRefused(e)) return; // no connection: later
        // Refused: it stays on this device and can still be resumed here.
      }
    }
    try {
      putServer((await api<{ holds: HoldView[] }>("/shop/billing/holds", { timeoutMs: 10_000 })).holds);
    } catch {
      /* keep what we have */
    }
  }, [key, putLocal, putServer]);

  /** Send what's waiting and get the latest. One at a time: a call while one is running starts another after it. */
  const refresh = useCallback(() => {
    const next = (running.current ?? Promise.resolve()).then(run, run);
    running.current = next;
    return next;
  }, [run]);

  useEffect(() => {
    setLocal(loadHeld<HoldLine>(key));
    setServer(loadServerHolds<HoldView>(key));
    const go = () => void refresh();
    go();
    window.addEventListener("online", go);
    const t = setInterval(() => document.visibilityState === "visible" && go(), 20_000);
    return () => {
      window.removeEventListener("online", go);
      clearInterval(t);
    };
  }, [key, refresh]);

  const waiting = new Set([...local.map((h) => h.serverId), ...waitingBills.map((b) => b.holdId), ...billed, onScreen].filter(Boolean));
  const rows: HoldRow[] = [
    ...server
      .filter((h) => !waiting.has(h.id))
      .map((h) => ({ key: h.clientId, code: h.code, name: h.name, customerName: h.customerName, customerPhone: h.customerPhone, table: h.table, amount: h.amount, itemCount: h.itemCount, heldAt: h.heldAt, by: h.heldByName, openAt: h.open ? (h.openedByName ?? "another counter") : null })),
    ...local.map((h) => ({ key: h.id, code: "", name: h.name || h.customerName || "Walk-in", customerName: h.customerName ?? null, customerPhone: h.customerPhone ?? null, table: null, amount: Math.max(0, linesValue(h.lines) - paise(h.discount)), itemCount: h.lines.length, heldAt: h.heldAt, by: null, openAt: null })),
  ].sort((a, b) => a.heldAt.localeCompare(b.heldAt));

  return {
    rows,
    refresh,
    /** Wait for a hold that's being sent right now, then say where it is. */
    async find(rowKey: string): Promise<{ local: Local } | { server: HoldView } | null> {
      await Promise.race([running.current ?? Promise.resolve(), new Promise((r) => setTimeout(r, 6_000))]);
      const l = loadHeld<HoldLine>(key).find((x) => x.id === rowKey);
      if (l) return { local: l };
      const s = loadServerHolds<HoldView>(key).find((x) => x.clientId === rowKey);
      return s ? { server: s } : null;
    },
    add(h: Omit<Local, "label">) {
      putLocal([...loadHeld<HoldLine>(key), { ...h, label: "", ...(h.branchId === undefined ? { branchId } : {}) }]);
      setBilled((b) => b.filter((x) => x !== h.serverId));
      if (!navigator.onLine) toast.success("On hold on this device. It gets a number once there's internet");
      void refresh();
    },
    dropLocal: (id: string) => putLocal(loadHeld<HoldLine>(key).filter((x) => x.id !== id)),
    forget: (id: string) => setBilled((b) => [...b, id]),
    act: (h: Pick<HoldView, "id" | "version">, action: "resume" | "back" | "remove", takeOver = false) => api<HoldView>(`/shop/billing/holds/${h.id}`, { body: { action, version: h.version, takeOver }, timeoutMs: 10_000 }),
  };
}

const ago = (iso: string) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} days`;
};

/** The last few as buttons, and all of them behind "All". */
export function HoldsBar({ rows, busy, onResume, onAll }: { rows: HoldRow[]; busy: string | null; onResume: (r: HoldRow) => void; onAll: () => void }) {
  if (!rows.length) return null;
  return (
    <div className="flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/40">
      <span className="flex shrink-0 items-center gap-1 px-1 font-semibold text-amber-900 dark:text-amber-200">
        <Pause className="size-3.5" /> On hold
      </span>
      <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {rows
          .filter((r) => !r.openAt)
          .slice(-4)
          .map((r) => (
            <button key={r.key} type="button" disabled={!!busy} onClick={() => onResume(r)} title="Resume this bill" className="flex shrink-0 items-center gap-1 rounded-full border bg-card px-2.5 py-1 font-semibold hover:bg-muted disabled:opacity-60">
              {busy === r.key ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />}
              <span className="max-w-40 truncate">
                {r.code} {r.name}
              </span>
              · {formatINR(r.amount)}
            </button>
          ))}
      </div>
      <Button variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={onAll}>
        All ({rows.length})
      </Button>
    </div>
  );
}

export function HoldsDialog({ rows, busy, onClose, onResume, onRemove }: { rows: HoldRow[]; busy: string | null; onClose: () => void; onResume: (r: HoldRow) => void; onRemove: (r: HoldRow) => void }) {
  const [q, setQ] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const shown = rows.filter((r) => holdMatches(r, q));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Bills on hold ({rows.length})</DialogTitle>
          <DialogDescription>The same list on every counter of this outlet.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="H003, name, mobile or table" aria-label="Search bills on hold" className="pl-8" />
        </div>
        <ul className="divide-y rounded-lg border">
          {shown.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">Nothing matches.</li>}
          {shown.map((r) => (
            <li key={r.key} className="space-y-2 p-3 text-sm">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    {r.code && <span className="text-primary">{r.code} </span>}
                    {r.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[r.table, r.customerName !== r.name ? r.customerName : null, r.customerPhone, `${r.itemCount} item${r.itemCount === 1 ? "" : "s"}`, ago(r.heldAt), r.by].filter(Boolean).join(" · ")}
                  </p>
                  {r.openAt && <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">Open at {r.openAt}</p>}
                  {!r.code && <p className="text-xs text-muted-foreground">Kept on this device. It gets a number once there&apos;s internet.</p>}
                </div>
                <span className="font-bold">{formatINR(r.amount)}</span>
              </div>
              {removing === r.key ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-2 text-xs">
                  <span className="flex-1">{r.table ? "Take it off this list? The order stays on its table." : "Remove this bill? The shop owner will see that it was removed."}</span>
                  <Button variant="ghost" size="sm" onClick={() => setRemoving(null)}>
                    Keep
                  </Button>
                  <Button variant="destructive" size="sm" disabled={!!busy} onClick={() => (setRemoving(null), onRemove(r))}>
                    Remove
                  </Button>
                </div>
              ) : (
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => setRemoving(r.key)} aria-label={`Remove ${r.code} ${r.name}`}>
                    <Trash2 className="size-4" />
                  </Button>
                  <Button size="sm" variant={r.openAt ? "outline" : "default"} disabled={!!busy} onClick={() => onResume(r)}>
                    {busy === r.key ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} {r.openAt ? "Open here instead" : "Resume"}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
