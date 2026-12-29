"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChefHat, Loader2, Minus, MoreVertical, Plus, Printer, ReceiptText, Search, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { logEvent, TABLES_CHANGED } from "@/lib/pos/events";
import { KOT_SENT, kotPrintsItself, printKot, type KotPrint } from "@/lib/pos/kot";
import { newClientId } from "@/lib/pos/store";
import { cn } from "@/lib/utils";
import type { HoldView } from "@/server/services/holds";
import { HoldDialog } from "@/components/shop/hold-dialog";
import type { OrderScreen, TableFloor } from "@/server/services/restaurant";

type Item = OrderScreen["catalog"][number];
type Draft = { key: string; item: Item; quantity: number; note: string };

const itemsText = (n: number) => `${n} item${n === 1 ? "" : "s"}`;
const KOT_LABEL: Record<string, string> = { NEW: "Sent", PREPARING: "Cooking", READY: "Ready", SERVED: "Served", CANCELLED: "Cancelled" };
const KOT_TONE: Record<string, string> = {
  NEW: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300",
  PREPARING: "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300",
  READY: "bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200",
  SERVED: "bg-muted text-muted-foreground",
  CANCELLED: "bg-muted text-muted-foreground line-through",
};

/**
 * One table's order. New items are collected on the device, then sent together: as a KOT to the kitchen (Kitchen KOT
 * module) or straight onto the order. Items already sent show the kitchen's progress. The counter bills it from here.
 */
export function OrderClient({ initial }: { initial: OrderScreen }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState<Draft[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<Draft | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; name: string } | null>(null);
  const [dialog, setDialog] = useState<"move" | "waiter" | "cancel" | "seats" | "hold" | "leave" | null>(null);
  /** Joined tables: where the next kitchen ticket goes ("" = the whole party). */
  const [serveAt, setServeAt] = useState("");
  const [mobileTab, setMobileTab] = useState<"menu" | "order">("menu");
  const o = data.order;
  const kitchen = data.modules.kitchen;

  const gone = useRef(false); // left this screen: no more messages about the order

  const refresh = useCallback(async () => {
    try {
      const d = await api<OrderScreen>(`/shop/tables/orders/${initial.order.id}`);
      if (gone.current) return;
      if (d.order.status !== "OPEN") {
        gone.current = true;
        toast.message(d.order.status === "BILLED" ? `${d.order.tableName} was billed` : `${d.order.tableName} was cancelled`);
        router.replace("/shop/tables");
        return;
      }
      setData(d);
    } catch {
      /* keep what we have */
    }
  }, [initial.order.id, router]);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  const categories = useMemo(() => [...new Set(data.catalog.map((i) => i.category))], [data.catalog]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return data.catalog.filter((i) => (s ? i.name.toLowerCase().includes(s) : !cat || i.category === cat));
  }, [data.catalog, q, cat]);

  const live = o.items.filter((i) => !i.cancelled);

  // Leaving any other way (the tablet's own back button, the menu): a table with nothing ordered becomes free again; the
  // server decides. Done as this screen goes away, because Next removes it before the browser's back event gets here.
  const empty = o.items.length === 0;
  const isEmpty = useRef(empty);
  useEffect(() => {
    isEmpty.current = empty;
  }, [empty]);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(leaving.current); // development shows every screen twice
    const id = initial.order.id;
    return () => {
      leaving.current = setTimeout(() => {
        if (gone.current) return;
        gone.current = true;
        if (!isEmpty.current) return;
        api(`/shop/tables/orders/${id}`, { method: "PATCH", body: { action: "leave" } }).then(
          () => window.dispatchEvent(new Event(TABLES_CHANGED)),
          () => {},
        );
      }, 0);
    };
  }, [initial.order.id]);

  /** The back arrow (`leave`) and the Close table button (`close`). */
  async function exit(action: "leave" | "close") {
    if (action === "leave" && !empty) return router.push("/shop/tables");
    setBusy("exit");
    try {
      const r = await api<{ closed: boolean }>(`/shop/tables/orders/${o.id}`, { method: "PATCH", body: { action }, timeoutMs: 6000 });
      if (r.closed) toast.success(o.tableId ? `${o.tableName} is vacant` : "Order closed");
    } catch (e) {
      toast.error(errorMessage(e));
      if (action === "close") {
        setDialog(null);
        setBusy(null);
        return refresh();
      }
    }
    gone.current = true;
    router.replace("/shop/tables");
  }

  const draftTotal = draft.reduce((s, d) => s + Math.round(d.item.price * d.quantity), 0);
  const unsentOnServer = live.filter((i) => !i.kot);

  function add(item: Item) {
    setDraft((d) => {
      const hit = d.find((x) => x.item.id === item.id && x.item.source === item.source && !x.note);
      return hit ? d.map((x) => (x === hit ? { ...x, quantity: x.quantity + 1 } : x)) : [...d, { key: `${item.source}:${item.id}:${Date.now()}`, item, quantity: 1, note: "" }];
    });
  }
  const bump = (key: string, by: number) => setDraft((d) => d.flatMap((x) => (x.key !== key ? [x] : x.quantity + by <= 0 ? [] : [{ ...x, quantity: x.quantity + by }])));

  /** Save the new items to the order, then (with the kitchen module) send everything not yet sent as one KOT. */
  async function send() {
    if (!draft.length && !unsentOnServer.length) return;
    setBusy("send");
    let saved = false;
    try {
      if (draft.length) {
        await api(`/shop/tables/orders/${o.id}/items`, {
          body: { items: draft.map((d) => ({ source: d.item.source, refId: d.item.id, quantity: d.quantity, note: d.note || null })) },
        });
        saved = true;
      }
      if (kitchen) {
        const r = await api<{ kot: KotPrint }>(`/shop/tables/orders/${o.id}/kot`, { method: "POST", body: { tableId: o.tables.some((t) => t.id === serveAt) ? serveAt : null } });
        window.dispatchEvent(new Event(KOT_SENT)); // this PC prints it, if it has the kitchen printer
        toast.success(`KOT ${r.kot.number} sent to the kitchen`, kotPrintsItself() ? undefined : { action: { label: "Print", onClick: () => printKot(r.kot) } });
      } else toast.success("Added to the order");
      await refresh();
      setDraft([]);
      setMobileTab("order");
    } catch (e) {
      toast.error(errorMessage(e));
      if (saved) setDraft([]);
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function changeItem(id: string, quantity: number, reason?: string) {
    setBusy(id);
    try {
      await api(`/shop/tables/orders/${o.id}/items/${id}`, { method: "PATCH", body: { quantity, reason } });
      setCancelling(null);
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function served(kotId: string) {
    setBusy(kotId);
    try {
      await api(`/shop/kitchen/${kotId}`, { body: { status: "SERVED" } });
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function update(body: Record<string, unknown>, done: string) {
    setBusy("update");
    try {
      await api(`/shop/tables/orders/${o.id}`, { method: "PATCH", body });
      toast.success(done);
      if (body.action === "cancel") return router.replace("/shop/tables");
      setDialog(null);
      await refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const readyKots = o.kots.filter((k) => k.status === "READY");
  const serveName = o.tables.length > 1 ? o.tables.find((t) => t.id === serveAt)?.name : null;
  const sendLabel = kitchen ? `Send to KOT${serveName ? ` for ${serveName}` : ""}` : "Add to order";

  const menu = (
    <Card className="gap-3 p-3">
      <div className="relative">
        <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the menu" className="pl-8" aria-label="Search the menu" />
      </div>
      {!q && categories.length > 1 && (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] md:flex-wrap">
          {[null, ...categories].map((c) => (
            <button
              key={c ?? "all"}
              type="button"
              onClick={() => setCat(c)}
              className={cn("rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap", cat === c ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground")}
            >
              {c ?? "All"}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {shown.map((i) => {
          const inDraft = draft.filter((d) => d.item.id === i.id && d.item.source === i.source).reduce((s, d) => s + d.quantity, 0);
          return (
            <button
              key={`${i.source}:${i.id}`}
              type="button"
              onClick={() => add(i)}
              className={cn("relative rounded-lg border p-2 text-left text-sm transition hover:border-primary", inDraft && "border-primary bg-primary/5")}
            >
              <span className="line-clamp-2 font-semibold">{i.name}</span>
              <span className="text-xs text-muted-foreground">{formatINR(i.price)}</span>
              {inDraft > 0 && <span className="absolute top-1 right-1 rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">{inDraft}</span>}
            </button>
          );
        })}
        {shown.length === 0 && <p className="col-span-full p-4 text-center text-sm text-muted-foreground">No items match.</p>}
      </div>
    </Card>
  );

  const order = (
    <Card className="gap-3 p-3">
      {readyKots.length > 0 && (
        <div className="space-y-1 rounded-lg border-2 border-amber-500 bg-amber-50 p-2 dark:bg-amber-950/40">
          {readyKots.map((k) => (
            <div key={k.id} className="flex items-center gap-2 text-sm">
              <ChefHat className="size-4 text-amber-700" />
              <span className="flex-1 font-semibold">KOT {k.number} is ready</span>
              <Button size="sm" onClick={() => served(k.id)} disabled={busy === k.id}>
                {busy === k.id && <Loader2 className="size-4 animate-spin" />} Served
              </Button>
            </div>
          ))}
        </div>
      )}

      {draft.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-primary">New · not sent yet</p>
          {draft.map((d) => (
            <div key={d.key} className="flex items-center gap-2 rounded-lg bg-primary/5 p-1.5 text-sm">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setNoteFor(d)} aria-label={`Add a note for ${d.item.name}`}>
                <span className="block truncate font-medium">{d.item.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{d.note ? `> ${d.note}` : "Tap to add a note"}</span>
              </button>
              <Button variant="outline" size="icon" className="size-7" onClick={() => bump(d.key, -1)} aria-label={`One less ${d.item.name}`}>
                <Minus className="size-3" />
              </Button>
              <span className="w-5 text-center font-semibold">{d.quantity}</span>
              <Button variant="outline" size="icon" className="size-7" onClick={() => bump(d.key, 1)} aria-label={`One more ${d.item.name}`}>
                <Plus className="size-3" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-1">
        {o.items.length === 0 && draft.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">Tap items on the menu to start the order.</p>}
        {o.items.map((i) => (
          <div key={i.id} className={cn("flex items-center gap-2 p-1.5 text-sm", i.cancelled && "text-muted-foreground line-through")}>
            <span className="w-8 text-right font-semibold">{i.quantity}×</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{i.name}</span>
              {i.note && <span className="block truncate text-xs text-muted-foreground">&gt; {i.note}</span>}
            </span>
            {i.cancelled ? (
              <span className="text-xs">Cancelled</span>
            ) : i.kot ? (
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", KOT_TONE[i.kot.status])}>
                {kitchen ? `KOT ${i.kot.number} · ` : ""}
                {i.kot.status === "NEW" && i.kot.printed ? "Printed" : KOT_LABEL[i.kot.status]}
              </span>
            ) : (
              <span className="text-xs font-semibold text-primary">Not sent</span>
            )}
            <span className="w-16 text-right">{formatINR(Math.round(i.quantity * i.unitPrice))}</span>
            {!i.cancelled && (!i.kot || data.me.counter) && (
              <Button variant="ghost" size="icon" className="size-7" disabled={busy === i.id} onClick={() => (i.kot ? setCancelling({ id: i.id, name: i.name }) : changeItem(i.id, 0))} aria-label={i.kot ? `Cancel ${i.name}` : `Remove ${i.name}`}>
                {busy === i.id ? <Loader2 className="size-3 animate-spin" /> : i.kot ? <X className="size-3" /> : <Trash2 className="size-3" />}
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between border-t pt-2 text-sm">
        <span className="text-muted-foreground">Order total</span>
        <span className="text-lg font-bold">{formatINR(o.total + draftTotal)}</span>
      </div>
      {kitchen && o.tables.length > 1 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold">Serve this ticket at</p>
          <div className="flex flex-wrap gap-1.5">
            {[{ id: "", name: "All tables" }, ...o.tables].map((t) => (
              <Button key={t.id ?? t.name} type="button" size="sm" aria-pressed={serveAt === t.id} variant={serveAt === t.id ? "default" : "outline"} onClick={() => setServeAt(t.id ?? "")}>
                {t.name}
              </Button>
            ))}
          </div>
        </div>
      )}
      <Button onClick={send} disabled={busy === "send" || (!draft.length && !unsentOnServer.length)} className="w-full">
        {busy === "send" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {sendLabel}
        {draft.length ? ` · ${itemsText(draft.reduce((s, d) => s + d.quantity, 0))}` : unsentOnServer.length ? ` · ${unsentOnServer.length} waiting` : ""}
      </Button>
      {data.me.counter && (
        <Button asChild variant="outline" className="w-full" disabled={!live.length || draft.length > 0}>
          <Link href={live.length && !draft.length ? `/shop/billing?order=${o.id}` : "#"} aria-disabled={!live.length || draft.length > 0}>
            <ReceiptText className="size-4" /> Bill {o.tableName} · {formatINR(o.total)}
          </Link>
        </Button>
      )}
    </Card>
  );

  return (
    <div className="space-y-3 pb-4">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" aria-label="Back to tables" disabled={busy === "exit" || busy === "send"} onClick={() => (draft.length ? setDialog("leave") : void exit("leave"))}>
          {busy === "exit" ? <Loader2 className="size-5 animate-spin" /> : <ArrowLeft className="size-5" />}
        </Button>
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-xl font-bold">{o.tableName}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {[o.hold ? `On hold ${o.hold.code} ${o.hold.name}` : null, o.guests ? `${o.guests} guests` : null, o.waiterName, `opened ${new Date(o.openedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {live.length === 0 && (
          <Button variant="outline" size="sm" disabled={busy === "exit" || busy === "send"} onClick={() => (draft.length ? setDialog("leave") : void exit("close"))}>
            <X className="size-4" /> {o.tableId ? "Close table" : "Close order"}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="More for this order">
              <MoreVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {o.tableId && <DropdownMenuItem onClick={() => setDialog("seats")}>Guests and joined tables</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => setDialog("move")}>{o.tableId ? "Move to another table" : "Move to a table"}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog("hold")}>{o.hold ? "Change the hold name" : "Hold with a name"}</DropdownMenuItem>
            {data.me.counter && data.modules.waiters && <DropdownMenuItem onClick={() => setDialog("waiter")}>Change waiter</DropdownMenuItem>}
            {kitchen && o.kots.length > 0 && (
              <DropdownMenuItem
                onClick={() => {
                  logEvent(data.shopId, { type: "KOT_PRINT", tableOrderId: o.id, note: `${o.tableName}, all sent items` });
                  printKot({
                    shopName: "",
                    branchName: "",
                    number: o.kots[o.kots.length - 1].number,
                    tableName: o.tableName,
                    at: new Date().toISOString(),
                    by: o.waiterName,
                    items: live.filter((i) => i.kot).map((i) => ({ name: i.name, quantity: i.quantity, note: i.note })),
                  });
                }}
              >
                <Printer className="size-4" /> Print all sent items
              </DropdownMenuItem>
            )}
            {data.me.counter && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onClick={() => setDialog("cancel")}>
                  Cancel this order
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Phones: menu and order as two tabs. Wider screens: side by side. */}
      <div className="flex gap-1 rounded-lg border p-0.5 md:hidden">
        {(["menu", "order"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setMobileTab(t)} className={cn("flex-1 rounded-md py-1.5 text-sm font-semibold", mobileTab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
            {t === "menu" ? "Menu" : `Order · ${formatINR(o.total + draftTotal)}${draft.length ? ` (${draft.length} new)` : ""}`}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className={cn(mobileTab !== "menu" && "hidden md:block")}>
          {menu}
          {draft.length > 0 && (
            <div className="sticky bottom-20 mt-3 md:hidden">
              <Button onClick={send} disabled={busy === "send"} className="h-12 w-full shadow-lg">
                {busy === "send" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {sendLabel} · {itemsText(draft.reduce((s, d) => s + d.quantity, 0))} ·{" "}
                {formatINR(draftTotal)}
              </Button>
            </div>
          )}
        </div>
        <div className={cn("md:sticky md:top-20 md:max-h-[calc(100dvh-6rem)] md:self-start md:overflow-y-auto", mobileTab !== "order" && "hidden md:block")}>{order}</div>
      </div>

      {noteFor && (
        <NoteDialog
          d={noteFor}
          onClose={() => setNoteFor(null)}
          onSave={(note) => {
            setDraft((ds) => ds.map((x) => (x.key === noteFor.key ? { ...x, note } : x)));
            setNoteFor(null);
          }}
        />
      )}
      {dialog === "move" && <MoveDialog orderId={o.id} current={o.tableId} busy={busy === "update"} onClose={() => setDialog(null)} onMove={(tableId, name) => update({ action: "move", tableId }, `Moved to ${name}`)} />}
      {dialog === "waiter" && (
        <PickDialog
          title="Waiter for this order"
          options={[{ id: "none", name: "No waiter" }, ...data.waiters]}
          value={o.waiterId ?? "none"}
          busy={busy === "update"}
          onClose={() => setDialog(null)}
          onPick={(id) => update({ action: "waiter", waiterId: id === "none" ? null : id }, "Waiter changed")}
        />
      )}
      {dialog === "seats" && <SeatsDialog o={o} counter={data.me.counter} busy={busy === "update"} onClose={() => setDialog(null)} onSave={(body, done) => update(body, done)} />}
      {dialog === "hold" && (
        <HoldDialog
          initial={o.hold?.name ?? ""}
          text="The order, its kitchen tickets and seats stay as they are. The counter finds it by this name."
          onClose={() => setDialog(null)}
          onHold={async (h) => {
            try {
              const r = await api<HoldView>("/shop/billing/holds", { body: { clientId: newClientId(), tableOrderId: o.id, ...h } });
              toast.success(`${r.code} ${r.name} is on hold`);
              setDialog(null);
              await refresh();
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
        />
      )}
      {cancelling && (
        <ReasonDialog title={`Cancel ${cancelling.name}?`} text="The kitchen already has it. The owner can see the reason." busy={busy === cancelling.id} onClose={() => setCancelling(null)} onDone={(reason) => changeItem(cancelling.id, 0, reason)} />
      )}
      {dialog === "leave" && (
        <Dialog open onOpenChange={(x) => !x && busy !== "exit" && setDialog(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{itemsText(draft.reduce((s, d) => s + d.quantity, 0))} not sent yet</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              {live.length === 0 ? `If you leave now they're removed${o.tableId ? ` and ${o.tableName} becomes vacant` : ""}.` : "If you leave now they're removed. What was already sent stays on the order."}
            </p>
            <DialogFooter>
              <Button variant="outline" disabled={busy === "exit"} onClick={() => void exit(live.length === 0 ? "close" : "leave")}>
                {busy === "exit" && <Loader2 className="size-4 animate-spin" />} {live.length === 0 && o.tableId ? "Close table" : "Leave"}
              </Button>
              <Button disabled={busy === "exit"} onClick={() => setDialog(null)}>
                Keep ordering
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {dialog === "cancel" && (
        <CancelDialog sent={live.some((i) => i.kot)} busy={busy === "update"} onClose={() => setDialog(null)} onCancel={(reason) => update({ action: "cancel", reason }, `${o.tableName} order cancelled`)} />
      )}
    </div>
  );
}

function NoteDialog({ d, onClose, onSave }: { d: Draft; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState(d.note);
  const quick = ["Less spicy", "No onion", "Extra spicy", "Parcel", "Jain"];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Note for {d.item.name}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {quick.map((x) => (
            <Button key={x} type="button" size="sm" variant="outline" onClick={() => setNote(note ? `${note}, ${x.toLowerCase()}` : x)}>
              {x}
            </Button>
          ))}
        </div>
        <Input value={note} onChange={(e) => setNote(e.target.value.slice(0, 120))} placeholder="For the kitchen" aria-label="Note for the kitchen" autoFocus />
        <DialogFooter>
          <Button onClick={() => onSave(note.trim())}>Save note</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MoveDialog({ orderId, current, busy, onClose, onMove }: { orderId: string; current: string | null; busy: boolean; onClose: () => void; onMove: (tableId: string, name: string) => void }) {
  const [tables, setTables] = useState<TableFloor["tables"] | null>(null);
  useEffect(() => {
    api<TableFloor>("/shop/tables")
      .then((f) => setTables(f.tables))
      .catch((e) => toast.error(errorMessage(e)));
  }, [orderId]);
  const free = (tables ?? []).filter((t) => t.free > 0 && t.id !== current);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to</DialogTitle>
        </DialogHeader>
        {!tables ? (
          <Loader2 className="mx-auto size-5 animate-spin" />
        ) : free.length === 0 ? (
          <p className="text-sm text-muted-foreground">No free tables right now.</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {free.map((t) => (
              <Button key={t.id} variant="outline" disabled={busy} onClick={() => onMove(t.id, t.name)}>
                {t.name}
                <span className="text-xs text-muted-foreground">{t.parties.length ? `${t.free} free, shared` : `${t.seats} seats`}</span>
              </Button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** How many guests, and which tables they have. */
function SeatsDialog({ o, counter, busy, onClose, onSave }: { o: OrderScreen["order"]; counter: boolean; busy: boolean; onClose: () => void; onSave: (body: Record<string, unknown>, done: string) => void }) {
  const [guests, setGuests] = useState(o.guests ? String(o.guests) : "");
  const [extra, setExtra] = useState(false);
  const [tables, setTables] = useState<TableFloor["tables"] | null>(null);
  useEffect(() => {
    api<TableFloor>("/shop/tables")
      .then((f) => setTables(f.tables))
      .catch((e) => toast.error(errorMessage(e)));
  }, []);
  const free = (tables ?? []).filter((t) => !t.parties.length);
  return (
    <Dialog open onOpenChange={(x) => !x && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{o.tableName}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ action: "guests", guests: guests ? Number(guests) : null, ...(extra ? { extra: true } : {}) }, "Guests changed");
          }}
        >
          <Label htmlFor="party-guests">Guests</Label>
          <div className="flex gap-2">
            <Input id="party-guests" value={guests} onChange={(e) => setGuests(e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 2))} inputMode="numeric" placeholder="Whole table" className="w-32" />
            <Button type="submit" variant="outline" disabled={busy || guests === (o.guests ? String(o.guests) : "")}>
              Save
            </Button>
          </div>
          {counter && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={extra} onChange={(e) => setExtra(e.target.checked)} className="size-4 accent-primary" /> Extra chairs added
            </label>
          )}
        </form>
        {o.tables.length > 1 && (
          <div className="space-y-1">
            <p className="text-sm font-semibold">Joined tables</p>
            {o.tables.map((t) => (
              <div key={t.id ?? t.name} className="flex items-center justify-between rounded-lg border p-2 text-sm">
                <span>
                  <b>{t.name}</b> · {t.seats} seats
                </span>
                <Button variant="ghost" size="sm" disabled={busy || !t.id} onClick={() => onSave({ action: "unjoin", tableId: t.id }, `${t.name} is free`)}>
                  Give back
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-1">
          <p className="text-sm font-semibold">Join a free table</p>
          {!tables ? (
            <Loader2 className="size-5 animate-spin" />
          ) : free.length === 0 ? (
            <p className="text-sm text-muted-foreground">No free tables right now.</p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {free.map((t) => (
                <Button key={t.id} variant="outline" disabled={busy} onClick={() => onSave({ action: "join", tableIds: [t.id] }, `${t.name} joined`)}>
                  <Plus className="size-3" /> {t.name} · {t.seats}
                </Button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Joined tables share one order and one bill.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PickDialog({ title, options, value, busy, onClose, onPick }: { title: string; options: { id: string; name: string }[]; value: string; busy: boolean; onClose: () => void; onPick: (id: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <Select value={v} onValueChange={setV}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((x) => (
              <SelectItem key={x.id} value={x.id}>
                {x.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button onClick={() => onPick(v)} disabled={busy || v === value}>
            {busy && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({ title, text, busy, onClose, onDone }: { title: string; text: string; busy: boolean; onClose: () => void; onDone: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const quick = ["Ordered by mistake", "Guest changed their mind", "Not available", "Sent back"];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{text}</p>
        <div className="flex flex-wrap gap-1.5">
          {quick.map((x) => (
            <Button key={x} type="button" size="sm" variant="outline" onClick={() => setReason(x)}>
              {x}
            </Button>
          ))}
        </div>
        <Input value={reason} onChange={(e) => setReason(e.target.value.slice(0, 200))} placeholder="Reason" aria-label="Reason" />
        <DialogFooter>
          <Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => onDone(reason.trim())}>
            {busy && <Loader2 className="size-4 animate-spin" />} Cancel item
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ sent, busy, onClose, onCancel }: { sent: boolean; busy: boolean; onClose: () => void; onCancel: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Cancel this order?</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          The table becomes free and nothing is billed.{sent ? " Some items already went to the kitchen, so give a reason." : ""}
        </p>
        <div className="space-y-1">
          <Label htmlFor="reason">Reason{sent ? "" : " (optional)"}</Label>
          <Input id="reason" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 200))} placeholder="Guests left" />
        </div>
        <DialogFooter>
          <Button variant="destructive" disabled={busy || (sent && !reason.trim())} onClick={() => onCancel(reason.trim())}>
            {busy && <Loader2 className="size-4 animate-spin" />} Cancel order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
