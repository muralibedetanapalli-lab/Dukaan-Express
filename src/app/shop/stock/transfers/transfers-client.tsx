"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Loader2, Package, Plus, Send, Trash2, Truck, Undo2, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { formatINR } from "@/lib/money";
import type { TransferList } from "@/server/services/branches";

type Transfer = TransferList["transfers"][number];
type StockItem = { id: string; name: string; unit: string; quantity: number; category: string; kind: "RAW" | "MENU"; sellPrice: number | null };
type Kind = "RAW" | "MENU";
const q3 = (n: number) => Number(n.toFixed(3));
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function TransfersClient({
  owner,
  canSend,
  branch,
  others,
  items,
  transfers,
}: {
  owner: boolean;
  /** The owner, or a kitchen / store login: sends stock and calls it back. */
  canSend: boolean;
  branch: { key: string; name: string };
  others: { key: string; name: string }[];
  items: StockItem[];
  transfers: Transfer[];
}) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [receiving, setReceiving] = useState<Transfer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialogKey, setDialogKey] = useState(0);

  const incoming = transfers.filter((t) => t.status === "SENT" && t.direction === "in");
  const outgoing = transfers.filter((t) => t.status === "SENT" && t.direction === "out");
  const done = transfers.filter((t) => t.status !== "SENT");

  async function cancel(t: Transfer) {
    if (!window.confirm(`Cancel transfer ${t.number}? Everything in it goes back to ${t.from}'s stock.`)) return;
    setBusy(t.id);
    try {
      await api(`/shop/stock/transfers/${t.id}`, { body: { action: "cancel" } });
      toast.success("Transfer cancelled. The stock is back.");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  if (others.length === 0) {
    return (
      <EmptyState
        icon={ArrowLeftRight}
        title="Only one branch"
        description="Add another branch in Branches to move stock between them."
        action={owner ? <Button onClick={() => router.push("/shop/branches")}>Go to Branches</Button> : undefined}
      />
    );
  }

  return (
    <div className="space-y-6">
      {canSend && (
        <Card className="flex-row flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="font-semibold">Send stock from {branch.name}</p>
            <p className="text-sm text-muted-foreground">
              Raw materials: the other branch confirms what arrives. Menu items: go straight onto the other branch&apos;s menu with the quantity sent.
            </p>
          </div>
          <Button
            onClick={() => {
              setDialogKey((k) => k + 1);
              setSending(true);
            }}
            disabled={items.length === 0}
          >
            <Send className="size-4" /> Send stock
          </Button>
          {items.length === 0 && <p className="w-full text-xs text-muted-foreground">There is no stock at {branch.name} to send.</p>}
        </Card>
      )}

      <Section icon={ArrowDownToLine} title={`To receive at ${branch.name}`} empty="Nothing on the way to this branch.">
        {incoming.map((t) => (
          <TransferCard key={t.id} t={t}>
            <Button
              size="sm"
              onClick={() => {
                setDialogKey((k) => k + 1);
                setReceiving(t);
              }}
            >
              <ArrowDownToLine className="size-4" /> Receive
            </Button>
          </TransferCard>
        ))}
      </Section>

      <Section icon={Truck} title="Sent, on the way" empty="Nothing sent from this branch is waiting.">
        {outgoing.map((t) => (
          <TransferCard key={t.id} t={t}>
            {canSend && (
              <Button size="sm" variant="outline" onClick={() => cancel(t)} disabled={busy === t.id}>
                {busy === t.id ? <Loader2 className="size-4 animate-spin" /> : <Undo2 className="size-4" />} Cancel
              </Button>
            )}
          </TransferCard>
        ))}
      </Section>

      <Section icon={ArrowLeftRight} title="History" empty="No transfers yet.">
        {done.map((t) => (
          <TransferCard key={t.id} t={t} />
        ))}
      </Section>

      {sending && <SendDialog key={`s${dialogKey}`} others={others} items={items} from={branch.name} onClose={() => setSending(false)} onDone={() => router.refresh()} />}
      {receiving && <ReceiveDialog key={`r${dialogKey}`} t={receiving} onClose={() => setReceiving(null)} onDone={() => router.refresh()} />}
    </div>
  );
}

function Section({ icon: Icon, title, empty, children }: { icon: typeof Truck; title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-2 font-semibold">
        <Icon className="size-4 text-primary" /> {title}
        {children.length > 0 && <span className="text-sm font-normal text-muted-foreground">({children.length})</span>}
      </h2>
      {children.length ? <div className="grid gap-3 lg:grid-cols-2">{children}</div> : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

function TransferCard({ t, children }: { t: Transfer; children?: React.ReactNode }) {
  const short = t.items.filter((i) => i.received != null && i.received < i.sent);
  return (
    <Card className="gap-2 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            Transfer {t.number}
            {t.kind === "MENU" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <UtensilsCrossed className="size-3" /> Menu items
              </span>
            )}
            {t.direction === "in" ? <ArrowDownToLine className="size-4 text-emerald-600" /> : <ArrowUpFromLine className="size-4 text-sky-600" />}
            <span className="text-sm font-normal text-muted-foreground">
              {t.from} → {t.to}
            </span>
          </p>
          <p className="text-xs text-muted-foreground">
            Sent {when(t.sentAt)}
            {t.sentByName ? ` by ${t.sentByName}` : ""}
            {t.receivedAt ? ` · received ${when(t.receivedAt)}${t.receivedByName ? ` by ${t.receivedByName}` : ""}` : ""}
          </p>
        </div>
        <Pill tone={t.status === "SENT" ? "warning" : t.status === "RECEIVED" ? (short.length ? "danger" : "success") : "neutral"}>
          {t.status === "SENT" ? "On the way" : t.status === "RECEIVED" ? (short.length ? "Received, short" : "Received") : "Cancelled"}
        </Pill>
      </div>
      <ul className="divide-y rounded-lg border text-sm">
        {t.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-2 px-3 py-1.5">
            <span className="truncate">
              {i.name}
              {i.sellPrice != null && <span className="text-muted-foreground"> · {formatINR(i.sellPrice)} each</span>}
            </span>
            <span className="tabular-nums">
              {i.received != null && i.received < i.sent ? (
                <>
                  <b className="text-red-600">{q3(i.received)}</b> of {q3(i.sent)} {i.unit}
                </>
              ) : (
                <>
                  {q3(i.sent)} {i.unit}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {(t.note || t.receiveNote) && (
        <p className="text-xs text-muted-foreground">
          {t.note && <>Note: {t.note}</>}
          {t.note && t.receiveNote && " · "}
          {t.receiveNote && <>On receiving: {t.receiveNote}</>}
        </p>
      )}
      {children && <div className="flex justify-end">{children}</div>}
    </Card>
  );
}

function SendDialog({
  others,
  items,
  from,
  onClose,
  onDone,
}: {
  others: { key: string; name: string }[];
  items: StockItem[];
  from: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [to, setTo] = useState(others.length === 1 ? others[0].key : "");
  const [kind, setKind] = useState<Kind>(items.some((i) => i.kind === "MENU") ? "MENU" : "RAW");
  const [lines, setLines] = useState<{ id: string; qty: string; price: string }[]>([]);
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const left = items.filter((i) => !lines.some((l) => l.id === i.id));
  const bad = lines.find((l) => {
    const n = Number(l.qty);
    return !(n > 0) || n > byId.get(l.id)!.quantity + 1e-9 || (kind === "MENU" && !(Number(l.price) > 0));
  });
  const priceOf = (i: StockItem) => (i.sellPrice ? String(i.sellPrice / 100) : "");

  async function send() {
    setBusy(true);
    try {
      const r = await api<{ number: number }>("/shop/stock/transfers", {
        body: {
          to,
          kind,
          items: lines.map((l) => ({ itemId: l.id, quantity: Number(l.qty), sellPrice: kind === "MENU" ? Math.round(Number(l.price) * 100) : null })),
          note: note.trim() || null,
        },
      });
      const name = others.find((o) => o.key === to)?.name;
      toast.success(kind === "MENU" ? `Transfer ${r.number}: on ${name}'s menu now` : `Transfer ${r.number} sent to ${name}`);
      onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send stock</DialogTitle>
          <DialogDescription>From {from}. It is taken off this branch&apos;s stock now.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Send to</Label>
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Choose a branch" />
              </SelectTrigger>
              <SelectContent>
                {others.map((o) => (
                  <SelectItem key={o.key} value={o.key}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Send as</Label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { k: "RAW", icon: Package, title: "Raw materials", hint: "Stock for the branch. They confirm what arrives." },
                  { k: "MENU", icon: UtensilsCrossed, title: "Menu items", hint: "Ready to sell. Added to their menu with the quantity." },
                ] as const
              ).map((o) => (
                <button
                  key={o.k}
                  type="button"
                  onClick={() => setKind(o.k)}
                  aria-pressed={kind === o.k}
                  className={cn("rounded-lg border p-2.5 text-left text-sm transition", kind === o.k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted")}
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    <o.icon className="size-4 text-primary" /> {o.title}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{o.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label>Items</Label>
            {lines.map((l) => {
              const i = byId.get(l.id)!;
              const over = Number(l.qty) > i.quantity + 1e-9;
              return (
                <div key={l.id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{i.name}</p>
                    <p className={over ? "text-xs text-red-600" : "text-xs text-muted-foreground"}>
                      {q3(i.quantity)} {i.unit} in stock
                    </p>
                  </div>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={l.qty}
                    onChange={(e) => setLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, qty: e.target.value } : x)))}
                    className="w-24"
                    aria-label={`${i.name} quantity`}
                  />
                  <span className="w-10 text-xs text-muted-foreground">{i.unit}</span>
                  {kind === "MENU" && (
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      value={l.price}
                      onChange={(e) => setLines((ls) => ls.map((x) => (x.id === l.id ? { ...x, price: e.target.value } : x)))}
                      className="w-24"
                      placeholder="₹ each"
                      aria-label={`${i.name} selling price`}
                    />
                  )}
                  <Button variant="ghost" size="icon" onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))} aria-label={`Remove ${i.name}`}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              );
            })}
            {left.length > 0 && (
              <Select
                value={pick}
                onValueChange={(v) => {
                  setLines((ls) => [...ls, { id: v, qty: "", price: priceOf(byId.get(v)!) }]);
                  setPick("");
                }}
              >
                <SelectTrigger className="w-full">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Plus className="size-4" /> Add an item
                  </span>
                </SelectTrigger>
                {/* Drop down under the field: nothing is selected, so the default alignment has no item to line up with. */}
                <SelectContent position="popper" className="max-h-72">
                  {left.map((i) => (
                    <SelectItem key={i.id} value={i.id}>
                      {i.name} · {q3(i.quantity)} {i.unit} <span className="text-muted-foreground">({i.category})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tnote">Note (optional)</Label>
            <Textarea id="tnote" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} placeholder="Vehicle, who is carrying it…" />
          </div>
          <Button className="w-full" onClick={send} disabled={busy || !to || !lines.length || !!bad}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send {lines.length || ""} item{lines.length === 1 ? "" : "s"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({ t, onClose, onDone }: { t: Transfer; onClose: () => void; onDone: () => void }) {
  const [got, setGot] = useState<Record<string, string>>(Object.fromEntries(t.items.map((i) => [i.id, String(q3(i.sent))])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const bad = t.items.some((i) => {
    const n = Number(got[i.id]);
    return got[i.id] === "" || !(n >= 0) || n > i.sent + 1e-9;
  });
  const short = t.items.filter((i) => Number(got[i.id]) < i.sent);

  async function receive() {
    setBusy(true);
    try {
      await api(`/shop/stock/transfers/${t.id}`, {
        body: { action: "receive", lines: t.items.map((i) => ({ id: i.id, received: Number(got[i.id]) })), note: note.trim() || null },
      });
      toast.success(`Transfer ${t.number} received. Stock added to ${t.to}.`);
      onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Receive transfer {t.number}</DialogTitle>
          <DialogDescription>
            From {t.from}. Check what arrived and change any quantity that is short or damaged.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            {t.items.map((i) => (
              <div key={i.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{i.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Sent {q3(i.sent)} {i.unit}
                  </p>
                </div>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={i.sent}
                  step="any"
                  value={got[i.id]}
                  onChange={(e) => setGot((g) => ({ ...g, [i.id]: e.target.value }))}
                  className="w-24"
                  aria-label={`${i.name} received`}
                />
                <span className="w-10 text-xs text-muted-foreground">{i.unit}</span>
              </div>
            ))}
          </div>
          {short.length > 0 && (
            <p className="rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              Short: {short.map((i) => `${i.name} ${q3(i.sent - Number(got[i.id]))} ${i.unit}`).join(", ")}. This is recorded on the transfer; it doesn&apos;t go back to {t.from}.
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="rnote">Note (optional)</Label>
            <Textarea id="rnote" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} placeholder="e.g. 2 packets torn" />
          </div>
          <Button className="w-full" onClick={receive} disabled={busy || bad}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowDownToLine className="size-4" />} Receive into {t.to}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
