"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BellRing, ChefHat, Clock, Loader2, Pause, Pencil, Plus, ShoppingBag, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/shared/misc";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { TableFloor } from "@/server/services/restaurant";
import { TABLES_CHANGED } from "@/lib/pos/events";

type Table = TableFloor["tables"][number];
type Summary = NonNullable<Table["order"]>;

/** Minutes since a time, as "12 min" / "1 h 5 min". */
export function since(iso: string, now: number) {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/**
 * The floor: every table, free or with its running order. Refreshes on its own every few seconds so a waiter's phone,
 * the counter and the owner see the same tables (and when food is ready).
 */
export function TablesClient({ initial }: { initial: TableFloor }) {
  const router = useRouter();
  const [floor, setFloor] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const [opening, setOpening] = useState<Table | "takeaway" | null>(null);
  const [leaving, setLeaving] = useState<Summary | null>(null);
  const [setup, setSetup] = useState(false);
  const [mine, setMine] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setFloor(await api<TableFloor>("/shop/tables"));
      setNow(Date.now());
    } catch {
      /* offline for a moment: keep what we have */
    }
  }, []);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), 8000);
    const now = () => void refresh();
    const first = setTimeout(now, 0); // after going back, the page starts with what it showed before
    window.addEventListener(TABLES_CHANGED, now);
    return () => {
      clearInterval(t);
      clearTimeout(first);
      window.removeEventListener(TABLES_CHANGED, now);
    };
  }, [refresh]);

  const areas = useMemo(() => {
    const m = new Map<string, Table[]>();
    for (const t of floor.tables) {
      if (mine && t.order && !t.parties.some((p) => p.waiterId === floor.me.id)) continue;
      m.set(t.area, [...(m.get(t.area) ?? []), t]);
    }
    return [...m.entries()];
  }, [floor, mine]);
  const vacant = floor.tables.filter((t) => !t.order).length;
  const seats = floor.tables.reduce((s, t) => s + t.seats, 0);
  const freeSeats = floor.tables.reduce((s, t) => s + t.free, 0);
  const ready = new Set(floor.tables.flatMap((t) => t.parties.filter((p) => p.ready).map((p) => p.id))).size + floor.takeaway.filter((o) => o.ready).length;

  const openParty = (p: Summary) => (p.paid ? setLeaving(p) : router.push(`/shop/tables/${p.id}`));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h1 className="text-xl font-bold">Tables</h1>
          {!floor.tables.length && <p className="text-sm text-muted-foreground">Set up your tables to start</p>}
          {ready > 0 && <p className="text-sm font-semibold text-amber-700">{ready} with food ready</p>}
        </div>
        {floor.modules.waiters && !floor.me.counter && (
          <Button variant={mine ? "default" : "outline"} size="sm" onClick={() => setMine(!mine)}>
            <Users className="size-4" /> {mine ? "My tables" : "All tables"}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setOpening("takeaway")}>
          <ShoppingBag className="size-4" /> Takeaway
        </Button>
        {floor.me.owner && (
          <Button variant="outline" size="sm" onClick={() => setSetup(true)}>
            <Pencil className="size-4" /> Set up tables
          </Button>
        )}
      </div>

      {floor.tables.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:max-w-xl" role="status" aria-label="Tables and seats available">
          <Count label="Tables available" n={vacant} of={floor.tables.length} tone={vacant ? "text-primary" : "text-destructive"} />
          <Count label="Seats available" n={freeSeats} of={seats} tone={freeSeats ? "text-primary" : "text-destructive"} />
          <Count label="Tables occupied" n={floor.tables.length - vacant} of={floor.tables.length} />
        </div>
      )}

      {floor.tables.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No tables yet"
          description={floor.me.owner ? "Add your tables (e.g. T1 to T10) to see them here." : "Ask the owner to add the restaurant's tables."}
          action={floor.me.owner ? <Button onClick={() => setSetup(true)}><Plus className="size-4" /> Add tables</Button> : undefined}
        />
      ) : (
        areas.map(([area, tables]) => (
          <section key={area || "-"} className="space-y-2">
            {(areas.length > 1 || area) && <h2 className="text-sm font-semibold text-muted-foreground">{area || "Tables"}</h2>}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {tables.map((t) => (
                <TableCard key={t.id} t={t} now={now} onParty={openParty} onSeat={() => setOpening(t)} />
              ))}
            </div>
          </section>
        ))
      )}

      {floor.takeaway.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">Takeaway</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {floor.takeaway.map((o, i) => (
              <OrderCard key={o.id} title={o.hold && o.hold.name !== "Takeaway" ? o.hold.name : `Takeaway ${i + 1}`} o={o} now={now} onClick={() => router.push(`/shop/tables/${o.id}`)} />
            ))}
          </div>
        </section>
      )}

      {opening && <OpenDialog floor={floor} table={opening === "takeaway" ? null : opening} onClose={() => setOpening(null)} onOpened={(id) => router.push(`/shop/tables/${id}`)} />}
      {leaving && <LeftDialog p={leaving} onClose={() => setLeaving(null)} onDone={refresh} />}
      {setup && <SetupDialog floor={floor} onClose={() => setSetup(false)} onChanged={refresh} />}
    </div>
  );
}

function Count({ label, n, of, tone }: { label: string; n: number; of: number; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p>
        <span className={cn("text-2xl font-bold", tone)}>{n}</span> <span className="text-sm text-muted-foreground">of {of}</span>
      </p>
    </div>
  );
}

const seatsText = (n: number) => `${n} seat${n === 1 ? "" : "s"}`;

/** Free; one party (tap to open it, with a button for more guests while seats are left); or several parties sharing. */
function TableCard({ t, now, onParty, onSeat }: { t: Table; now: number; onParty: (p: Summary) => void; onSeat: () => void }) {
  const more = t.free > 0 && t.parties.length > 0 && (
    <button type="button" onClick={onSeat} className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed py-1.5 text-xs font-semibold text-primary hover:bg-primary/5" aria-label={`Seat another party at ${t.name}, ${seatsText(t.free)} free`}>
      <Plus className="size-3" /> Party · {t.free} free
    </button>
  );
  if (t.parties.length === 1)
    return (
      <div className="flex flex-col gap-1">
        <OrderCard title={t.parties[0].tables.length > 1 ? t.name : t.parties[0].tableName} o={t.parties[0]} now={now} onClick={() => onParty(t.parties[0])} />
        {more}
      </div>
    );
  if (t.parties.length > 1)
    return (
      <div className="flex min-h-28 flex-col gap-1.5 rounded-xl border-2 border-primary bg-primary/10 p-2">
        <span className="flex items-baseline justify-between px-1">
          <span className="text-lg font-bold">{t.name}</span>
          <span className="text-xs text-muted-foreground">{t.parties.length} parties</span>
        </span>
        {t.parties.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onParty(p)}
            aria-label={`${p.tableName}, ${p.paid ? "paid" : "occupied"}${p.ready ? ", food ready" : ""}`}
            className={cn("rounded-lg border bg-card px-2 py-1.5 text-left text-xs transition hover:border-primary", p.ready && "animate-pulse border-amber-500 bg-amber-50 dark:bg-amber-950/40")}
          >
            <span className="flex items-center justify-between gap-1 text-sm font-semibold">
              {p.tableName}
              <span>{p.paid ? "Paid" : formatINR(p.total)}</span>
            </span>
            <span className="block truncate text-muted-foreground">
              {[p.hold ? `${p.hold.code} ${p.hold.name}` : null, p.guests ? `${p.guests} guests` : null, since(p.openedAt, now), p.waiterName].filter(Boolean).join(" · ")}
            </span>
            {p.ready ? <span className="font-semibold text-amber-800 dark:text-amber-300">Food ready</span> : !p.paid && p.unsent > 0 ? <span className="font-semibold text-primary">{p.unsent} not sent</span> : null}
          </button>
        ))}
        {more}
      </div>
    );
  return (
    <button
      type="button"
      onClick={onSeat}
      aria-label={`${t.name}, vacant, ${t.seats} seats`}
      className="flex min-h-28 flex-col items-start justify-between rounded-xl border-2 border-dashed bg-card p-3 text-left transition hover:border-primary hover:bg-primary/5"
    >
      <span className="text-lg font-bold">{t.name}</span>
      <span className="text-xs text-muted-foreground">
        Vacant · {seatsText(t.seats)}
      </span>
    </button>
  );
}

function OrderCard({ title, o, now, onClick }: { title: string; o: Summary; now: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${title}, occupied${o.ready ? ", food ready" : ""}`}
      className={cn(
        "flex min-h-28 w-full flex-1 flex-col items-start gap-1 rounded-xl border-2 p-3 text-left transition",
        o.paid ? "border-slate-400 bg-muted" : o.ready ? "animate-pulse border-amber-500 bg-amber-50 dark:bg-amber-950/40" : "border-primary bg-primary/10 hover:bg-primary/15",
      )}
    >
      <span className="flex w-full items-center justify-between gap-1">
        <span className="text-lg font-bold">{title}</span>
        {o.ready ? <BellRing className="size-4 text-amber-700" /> : o.cooking ? <ChefHat className="size-4 text-primary" /> : null}
      </span>
      <span className="text-sm font-semibold">{o.paid ? `Paid · ${formatINR(o.total)}` : formatINR(o.total)}</span>
      {o.tables.length > 1 && <span className="text-xs font-semibold text-primary">Joined: {o.tables.map((t) => t.name).join(" + ")}</span>}
      {o.hold && (
        <span className="flex max-w-full items-center gap-1 truncate text-xs font-semibold text-amber-800 dark:text-amber-300">
          <Pause className="size-3 shrink-0" /> {o.hold.code} {o.hold.name}
        </span>
      )}
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Clock className="size-3" /> {since(o.openedAt, now)}
        {o.guests ? ` · ${o.guests} guests` : ""}
      </span>
      {o.waiterName && <span className="truncate text-xs text-muted-foreground">{o.waiterName}</span>}
      {o.paid ? (
        <span className="text-xs font-semibold">Tap when the guests leave</span>
      ) : o.ready ? (
        <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">Food ready</span>
      ) : o.unsent > 0 ? (
        <span className="text-xs font-semibold text-primary">{o.unsent} not sent</span>
      ) : null}
    </button>
  );
}

function OpenDialog({ floor, table, onClose, onOpened }: { floor: TableFloor; table: Table | null; onClose: () => void; onOpened: (id: string) => void }) {
  const [guests, setGuests] = useState("");
  const [join, setJoin] = useState<string[]>([]);
  const [waiter, setWaiter] = useState<string>(floor.me.counter ? "none" : floor.me.id);
  const [busy, setBusy] = useState(false);
  const sharing = !!table && table.parties.length > 0;
  const freeTables = sharing ? [] : floor.tables.filter((t) => t.id !== table?.id && !t.parties.length);
  const seats = table ? (sharing ? table.free : table.seats + freeTables.filter((t) => join.includes(t.id)).reduce((s, t) => s + t.seats, 0)) : 0;
  const short = !!table && Number(guests) > seats;
  const pickWaiter = floor.modules.waiters && floor.me.counter && floor.waiters.length > 0;

  async function open() {
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/shop/tables/orders", {
        body: { tableId: table?.id ?? null, ...(sharing ? { share: true } : {}), ...(join.length ? { joinIds: join } : {}), ...(short && floor.me.counter ? { extra: true } : {}), guests: guests ? Number(guests) : null, waiterId: pickWaiter && waiter !== "none" ? waiter : null },
      });
      onOpened(r.id);
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{table ? (sharing ? `Another party at ${table.name}` : `Open ${table.name}`) : "New takeaway order"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {table && (
            <div className="space-y-1">
              <Label htmlFor="guests">Guests</Label>
              <div className="flex flex-wrap gap-1.5">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <Button key={n} type="button" size="sm" variant={guests === String(n) ? "default" : "outline"} onClick={() => setGuests(String(n))} className="w-10">
                    {n}
                  </Button>
                ))}
                <Input id="guests" value={guests} onChange={(e) => setGuests(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" placeholder="More" className="h-8 w-16" />
              </div>
              <p className="text-xs text-muted-foreground">
                {sharing ? `${seatsText(table.free)} free. This party gets its own order, kitchen tickets and bill.` : `${seatsText(seats)}. Leave it empty to give them the whole table.`}
              </p>
            </div>
          )}
          {table && !sharing && freeTables.length > 0 && (short || join.length > 0) && (
            <div className="space-y-1">
              <Label>Join more tables</Label>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {freeTables.map((t) => (
                  <Button key={t.id} type="button" size="sm" aria-pressed={join.includes(t.id)} variant={join.includes(t.id) ? "default" : "outline"} onClick={() => setJoin((j) => (j.includes(t.id) ? j.filter((x) => x !== t.id) : [...j, t.id]))}>
                    {t.name} · {t.seats}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {short && (
            <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="status">
              {guests} guests, {seatsText(seats)}. {floor.me.counter ? "You can still open it with extra chairs." : sharing ? "Choose fewer guests or another table." : "Join another table, or ask the counter to add chairs."}
            </p>
          )}
          {pickWaiter && (
            <div className="space-y-1">
              <Label>Waiter</Label>
              <Select value={waiter} onValueChange={setWaiter}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No waiter</SelectItem>
                  {floor.waiters.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button onClick={open} disabled={busy || (short && !floor.me.counter)} className="w-full sm:w-auto">
            {busy && <Loader2 className="size-4 animate-spin" />} {short && floor.me.counter ? "Open with extra chairs" : "Open and take order"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Billed guests who are still at the table (shops that don't free it with the bill). */
function LeftDialog({ p, onClose, onDone }: { p: Summary; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  async function left() {
    setBusy(true);
    try {
      await api(`/shop/tables/orders/${p.id}`, { method: "PATCH", body: { action: "left" } });
      toast.success(`${p.tableName} is free`);
      await onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{p.tableName} has paid</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">Have the guests left? Their seats become free for the next ones.</p>
        <DialogFooter>
          <Button onClick={left} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} Guests left
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Owner: add tables in a batch, rename, change seats or area, remove. */
function SetupDialog({ floor, onClose, onChanged }: { floor: TableFloor; onClose: () => void; onChanged: () => Promise<void> }) {
  const [prefix, setPrefix] = useState("T");
  const [from, setFrom] = useState(String(floor.tables.length + 1));
  const [count, setCount] = useState("10");
  const [area, setArea] = useState("");
  const [seats, setSeats] = useState("4");
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<Table | null>(null);

  async function addBatch(e: React.FormEvent) {
    e.preventDefault();
    setBusy("add");
    try {
      const r = await api<{ added: number }>("/shop/tables", {
        body: { batch: { prefix: prefix.trim() || "T", from: Number(from) || 1, count: Number(count) || 1, area: area.trim(), seats: Number(seats) || 4 } },
      });
      toast.success(r.added ? `${r.added} table${r.added === 1 ? "" : "s"} added` : "Those tables are already there");
      setFrom(String((Number(from) || 1) + (Number(count) || 1)));
      await onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function setFreeOnBill(freeOnBill: boolean) {
    setBusy("rules");
    try {
      await api("/shop/tables/rules", { method: "PATCH", body: { freeOnBill } });
      await onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove(t: Table) {
    setBusy(t.id);
    try {
      await api(`/shop/tables/${t.id}`, { method: "DELETE" });
      toast.success(`${t.name} removed`);
      await onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Set up tables{floor.branch.name ? ` · ${floor.branch.name}` : ""}</DialogTitle>
        </DialogHeader>
        <form onSubmit={addBatch} className="grid grid-cols-2 gap-2 rounded-lg border p-3 sm:grid-cols-5">
          <div className="space-y-1">
            <Label htmlFor="prefix" className="text-xs">Name starts with</Label>
            <Input id="prefix" value={prefix} onChange={(e) => setPrefix(e.target.value.slice(0, 20))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="from" className="text-xs">From number</Label>
            <Input id="from" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="count" className="text-xs">How many</Label>
            <Input id="count" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="seats" className="text-xs">Seats each</Label>
            <Input id="seats" value={seats} onChange={(e) => setSeats(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="area" className="text-xs">Area (optional)</Label>
            <Input id="area" value={area} onChange={(e) => setArea(e.target.value.slice(0, 40))} placeholder="AC hall" />
          </div>
          <Button type="submit" className="col-span-2 sm:col-span-5" disabled={busy === "add"}>
            {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add {prefix || "T"}
            {from || 1}
            {Number(count) > 1 ? ` to ${prefix || "T"}${(Number(from) || 1) + Number(count) - 1}` : ""}
          </Button>
        </form>
        <label className="flex items-start gap-3 rounded-lg border p-3 text-sm">
          <span className="flex-1">
            <span className="block font-semibold">Free the table when it&apos;s billed</span>
            <span className="text-xs text-muted-foreground">Turn off if guests often stay after paying: the table then stays taken until someone taps “Guests left”.</span>
          </span>
          <Switch checked={floor.freeOnBill} disabled={busy === "rules"} onCheckedChange={(v) => void setFreeOnBill(v)} aria-label="Free the table when it's billed" />
        </label>
        <div className="divide-y rounded-lg border">
          {floor.tables.length === 0 && <p className="p-3 text-sm text-muted-foreground">No tables yet.</p>}
          {floor.tables.map((t) => (
            <div key={t.id} className="flex items-center gap-2 p-2 text-sm">
              <span className="w-16 font-semibold">{t.name}</span>
              <span className="flex-1 text-muted-foreground">
                {t.seats} seats{t.area ? ` · ${t.area}` : ""}
                {t.order ? " · occupied" : ""}
              </span>
              <Button variant="ghost" size="icon" aria-label={`Edit ${t.name}`} onClick={() => setEdit(t)}>
                <Pencil className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Remove ${t.name}`} disabled={!!t.order || busy === t.id} onClick={() => remove(t)}>
                {busy === t.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              </Button>
            </div>
          ))}
        </div>
        {edit && <EditTable t={edit} onClose={() => setEdit(null)} onSaved={onChanged} />}
      </DialogContent>
    </Dialog>
  );
}

function EditTable({ t, onClose, onSaved }: { t: Table; onClose: () => void; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(t.name);
  const [area, setArea] = useState(t.area);
  const [seats, setSeats] = useState(String(t.seats));
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/shop/tables/${t.id}`, { method: "PATCH", body: { name: name.trim(), area: area.trim(), seats: Number(seats) || 1 } });
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/40 p-3">
      <div className="space-y-1">
        <Label htmlFor="tname" className="text-xs">Name</Label>
        <Input id="tname" value={name} onChange={(e) => setName(e.target.value.slice(0, 30))} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="tseats" className="text-xs">Seats</Label>
        <Input id="tseats" value={seats} onChange={(e) => setSeats(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="tarea" className="text-xs">Area</Label>
        <Input id="tarea" value={area} onChange={(e) => setArea(e.target.value.slice(0, 40))} />
      </div>
      <div className="col-span-3 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save {t.name}
        </Button>
      </div>
    </form>
  );
}
