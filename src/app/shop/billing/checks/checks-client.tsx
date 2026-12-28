"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { BILL_EVENTS, type BillEventType } from "@/lib/bill-checks";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { BillChecks } from "@/server/services/bill-control";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const day = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const MODE: Record<string, string> = { CASH: "in cash", UPI: "by UPI", CARD: "by card", OTHER: "another way", CREDIT: "taken off khata" };
const label = (t: string) => BILL_EVENTS[t as BillEventType] ?? t;

type Pending = BillChecks["pending"][number];
type Event = BillChecks["events"][number];

const TITLE: Record<Pending["kind"], (r: Pending) => string> = {
  DISCOUNT: () => "Discount before billing",
  TABLE_LOWER: (r) => `${r.details.table ?? "Table"}: bill below its order`,
  REFUND: (r) => `Refund on bill no. ${r.billNumber}`,
  CANCEL: (r) => `Cancel bill no. ${r.billNumber}`,
};

export function ChecksClient({ data, all, filter }: { data: BillChecks; all: boolean; filter: { staff: string; type: string; flagged: boolean } }) {
  const router = useRouter();
  // Someone may be waiting at the counter: look for new requests while this is open.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), 15_000);
    return () => clearInterval(t);
  }, [router]);
  const go = (f: Partial<typeof filter>) => {
    const n = { ...filter, ...f };
    const q = new URLSearchParams({ from: data.from, to: data.to, ...(all ? { branch: "all" } : {}), ...(n.staff ? { staff: n.staff } : {}), ...(n.type ? { type: n.type } : {}), ...(n.flagged ? { show: "check" } : {}) });
    router.push(`/shop/billing/checks?${q}`, { scroll: false });
  };
  const t = data.totals;

  return (
    <>
      {data.pending.length > 0 && (
        <section className="space-y-2" aria-label="Waiting for you">
          <h2 className="font-semibold">Waiting for you ({data.pending.length})</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {data.pending.map((r) => (
              <PendingCard key={r.id} r={r} />
            ))}
          </div>
        </section>
      )}

      <Card className="gap-0 overflow-hidden p-0">
        <div className="grid grid-cols-2 divide-x divide-y md:grid-cols-4 md:divide-y-0">
          <Figure label={`Billed (${t.billCount} bill${t.billCount === 1 ? "" : "s"})`} value={t.billed} />
          <Figure label={`Cancelled (${t.cancelledCount})`} value={-t.cancelled} />
          <Figure label={`Refunded (${t.refundCount})`} value={-t.refunded} />
          <Figure label="Net billed" value={t.net} strong />
        </div>
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Billed is what the bills said when they were made, after {formatINR(t.discount)} of discounts.</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="min-w-0 gap-0 self-start overflow-hidden p-0">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <h2 className="mr-auto font-semibold">What happened</h2>
            <Button size="sm" variant={filter.flagged ? "default" : "outline"} aria-pressed={filter.flagged} onClick={() => go({ flagged: !filter.flagged })}>
              <TriangleAlert className="size-4" /> To check ({data.toCheck})
            </Button>
            <Select value={filter.type || "all"} onValueChange={(v) => go({ type: v === "all" ? "" : v })}>
              <SelectTrigger size="sm" className="max-w-52" aria-label="What">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everything</SelectItem>
                {(Object.keys(BILL_EVENTS) as BillEventType[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {BILL_EVENTS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filter.staff || "all"} onValueChange={(v) => go({ staff: v === "all" ? "" : v })}>
              <SelectTrigger size="sm" className="max-w-40" aria-label="Who">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everyone</SelectItem>
                {data.staff.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {data.events.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{filter.flagged ? "Nothing left to check." : "Nothing recorded in this period."}</p>
          ) : (
            <ul className="divide-y">
              {data.events.map((e) => (
                <EventRow key={e.id} e={e} />
              ))}
            </ul>
          )}
          {data.eventCount > data.events.length && <p className="border-t p-3 text-center text-xs text-muted-foreground">Showing the latest {data.events.length} of {data.eventCount}. Pick fewer days or one person to see the rest.</p>}
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">Marked items are worth a look. They don&apos;t mean someone did something wrong. Nothing here can be edited or deleted, by anyone.</p>
        </Card>

        <div className="space-y-4">
          <Rules key={`${data.controls.on}${data.controls.limitBps}`} controls={data.controls} />
          {data.types.length > 0 && (
            <Card className="gap-1 p-4">
              <h2 className="pb-1 font-semibold">By type</h2>
              {data.types.map((x) => (
                <button key={x.type} type="button" onClick={() => go({ type: x.type })} className="flex justify-between gap-2 rounded text-left text-sm hover:underline">
                  <span>
                    {label(x.type)} <span className="text-muted-foreground">({x.count})</span>
                  </span>
                  {x.amount > 0 && <span className="tabular-nums">{formatINR(x.amount)}</span>}
                </button>
              ))}
            </Card>
          )}
          <Card className="gap-2 p-4">
            <h2 className="font-semibold">Cash counted at day close</h2>
            {data.cash.length === 0 ? (
              <p className="text-sm text-muted-foreground">No day was closed in this period.</p>
            ) : (
              data.cash.map((c) => (
                <div key={`${c.date}${c.branch}`} className="flex justify-between gap-2 text-sm">
                  <Link href={`/shop/billing/day?date=${c.date}`} className="hover:underline">
                    {day(c.date)}
                    {c.branch && <span className="block text-xs text-muted-foreground">{c.branch}</span>}
                  </Link>
                  <span className="text-right tabular-nums">
                    <span className={cn("block font-semibold", c.difference != null && c.difference < 0 && "text-red-600")}>
                      {c.difference == null ? "Not counted" : c.difference === 0 ? "Matches" : c.difference < 0 ? `${formatINR(-c.difference)} short` : `${formatINR(c.difference)} extra`}
                    </span>
                    <span className="text-xs text-muted-foreground">should be {formatINR(c.expected)}</span>
                  </span>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>

      {data.staff.length > 0 && (
        <Table
          title="By person"
          head={["Person", "Billed", "Discounts", "Cancelled later", "Refunds asked", "Items or bills taken off", "Reprints"]}
          rows={data.staff.map((s) => [s.name, `${formatINR(s.billed)} (${s.bills})`, formatINR(s.discount), formatINR(s.cancelled), formatINR(s.refunds), String(s.removed), String(s.reprints)])}
        />
      )}
      {data.branches.length > 0 && (
        <Table title="By branch" head={["Branch", "Billed", "Cancelled", "Refunded"]} rows={data.branches.map((b) => [b.name, formatINR(b.billed), formatINR(b.cancelled), formatINR(b.refunded)])} />
      )}
    </>
  );
}

function Figure({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-xl font-bold tabular-nums", strong && "text-primary")}>
        {value < 0 ? "−" : ""}
        {formatINR(Math.abs(value))}
      </p>
    </div>
  );
}

function Table({ title, head, rows }: { title: string; head: string[]; rows: string[][] }) {
  return (
    <Card className="gap-0 overflow-hidden p-0">
      <h2 className="border-b px-4 py-3 font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm whitespace-nowrap">
          <thead className="text-xs text-muted-foreground">
            <tr>
              {head.map((h, i) => (
                <th key={h} className={cn("px-4 py-2 font-medium", i ? "text-right" : "text-left")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, n) => (
              <tr key={n}>
                {r.map((c, i) => (
                  <td key={i} className={cn("px-4 py-2 tabular-nums", i ? "text-right" : "font-medium")}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function PendingCard({ r }: { r: Pending }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const d = r.details;
  async function answer(action: "approve" | "reject") {
    setBusy(action);
    try {
      await api(`/shop/billing/approvals/${r.id}`, { method: "PATCH", body: { action, note: note.trim() || null } });
      toast.success(action === "approve" ? "Approved" : "Declined");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
      router.refresh();
    }
  }
  return (
    <Card className="gap-3 border-amber-300 p-4 dark:border-amber-800">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{TITLE[r.kind](r)}</p>
          <p className="text-xs text-muted-foreground">
            {r.by} · {when(r.at)}
            {r.branch ? ` · ${r.branch}` : ""}
            {r.cashier && r.cashier !== r.by ? ` · billed by ${r.cashier}` : ""}
          </p>
        </div>
        <p className="text-right text-lg font-bold tabular-nums">−{formatINR(r.amount)}</p>
      </div>
      <p className="text-sm">&ldquo;{r.reason}&rdquo;</p>
      <div className="rounded-xl bg-muted/60 p-3 text-sm">
        {d.items && <p className="pb-1 text-xs text-muted-foreground">On the bill: {d.items.map((i) => `${i.name} × ${i.quantity}`).join(", ")}</p>}
        {d.removed?.map((x) => (
          <Row key={x.name} left={`${x.name}: ordered ${x.ordered}, billed ${x.billed}`} right={`−${formatINR(x.amount)}`} />
        ))}
        {!!d.discount && <Row left="Discount" right={`−${formatINR(d.discount)}`} />}
        {d.lines?.map((l) => <Row key={l.billItemId} left={`${l.name} × ${l.quantity}`} right={`−${formatINR(l.amount)}`} />)}
        <Row left={r.billNumber ? "Bill now" : "Before"} right={formatINR(r.originalTotal)} />
        <Row left="After" right={formatINR(r.proposedTotal)} bold />
      </div>
      {d.paymentMode && (
        <p className="text-xs text-muted-foreground">
          Money goes back {MODE[d.paymentMode] ?? d.paymentMode}
          {d.restock ? ", and the items go back in stock" : ""}.
        </p>
      )}
      <Input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="Note (optional)" aria-label="Note" />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={!!busy} onClick={() => answer("reject")}>
          {busy === "reject" && <Loader2 className="size-4 animate-spin" />} Decline
        </Button>
        <Button disabled={!!busy} onClick={() => answer("approve")}>
          {busy === "approve" && <Loader2 className="size-4 animate-spin" />} Approve
        </Button>
      </div>
    </Card>
  );
}

const Row = ({ left, right, bold }: { left: string; right: string; bold?: boolean }) => (
  <p className={cn("flex justify-between gap-2", bold && "font-bold")}>
    <span className="min-w-0">{left}</span>
    <span className="tabular-nums">{right}</span>
  </p>
);

/** The extra facts of an event, in a few words. */
function facts(e: Event): string[] {
  const d = e.details as {
    table?: string;
    hold?: string;
    name?: string;
    item?: string;
    before?: number | { counted: number | null };
    after?: number | { counted: number | null };
    approvedBy?: string | null;
    byOwner?: boolean;
    over?: boolean;
    offline?: boolean | null;
    askedBy?: string | null;
    askedFor?: string;
    cashier?: string | null;
    mode?: string;
    billTotal?: number;
    revisedTotal?: number;
    date?: string;
    subtotal?: number;
    items?: { name: string; quantity: number }[];
    removed?: { name: string; ordered: number; billed: number }[];
    lines?: { name: string; quantity: number }[] | null;
  };
  const out: string[] = [];
  if (d.hold) out.push(`${d.hold} ${d.name ?? ""}`.trim());
  if (d.table) out.push(d.table);
  if (d.item) out.push(d.after === 0 ? `${d.item} × ${d.before}` : `${d.item}: ${d.before} → ${d.after}`);
  if (e.type === "DISCOUNT" && d.subtotal) out.push(`${Math.round(((e.amount ?? 0) / d.subtotal) * 1000) / 10}% of ${formatINR(d.subtotal)}`);
  if (d.removed) out.push(...d.removed.map((x) => `${x.name}: ${d.hold ? "on hold" : "ordered"} ${x.ordered}, ${d.hold && !e.billNumber ? "now" : "billed"} ${x.billed}`));
  if (e.type === "REFUND" && d.billTotal != null) out.push(`bill was ${formatINR(d.billTotal)}, now ${formatINR(d.revisedTotal ?? 0)}`, MODE[d.mode ?? ""] ?? "");
  if (d.lines && e.type === "REFUND") out.push(d.lines.map((l) => `${l.name} × ${l.quantity}`).join(", "));
  if (d.items) out.push(d.items.map((i) => `${i.name} × ${i.quantity}`).join(", "));
  if (e.type === "DAY_RECLOSED" && typeof d.before === "object" && typeof d.after === "object") {
    const c = (n: number | null) => (n == null ? "not counted" : formatINR(n));
    out.push(`${day(d.date!)}: ${c(d.before.counted)} → ${c(d.after.counted)}`);
  }
  if (e.type === "REQUEST_REJECTED" && d.askedFor) out.push(`${d.askedBy ?? "Staff"} asked: ${d.askedFor}`);
  if (["REFUND", "BILL_CANCELLED"].includes(e.type)) out.push(d.askedBy && d.askedBy !== e.by ? `asked by ${d.askedBy}, approved by ${e.by}` : "done by the owner, nobody else approved it");
  if (["DISCOUNT", "TABLE_LOWER"].includes(e.type)) {
    if (d.approvedBy) out.push(`approved by ${d.approvedBy}`);
    else if (d.byOwner) out.push("by the owner");
    else if (e.flagged) out.push(d.offline ? "made without internet, nobody approved it" : "nobody approved it");
  }
  return out.filter(Boolean);
}

function EventRow({ e }: { e: Event }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function checked() {
    setBusy(true);
    try {
      await api(`/shop/billing/events/${e.id}/review`, { body: {} });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
      router.refresh();
    }
  }
  return (
    <li className={cn("flex items-start gap-3 px-4 py-3 text-sm", e.flagged && !e.reviewedAt && "bg-amber-50 dark:bg-amber-950/30")}>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 font-semibold">
          {label(e.type)}
          {e.billNumber &&
            (e.billDate && e.billId ? (
              <Link href={`/shop/billing/bills?date=${e.billDate}&bill=${e.billId}`} className="text-primary underline">
                Bill no. {e.billNumber}
              </Link>
            ) : (
              <span>· Bill no. {e.billNumber}</span>
            ))}
          {e.flagged && (e.reviewedAt ? <Pill tone="success">Checked</Pill> : <Pill tone="warning">To check</Pill>)}
        </p>
        <p className="text-xs break-words text-muted-foreground">
          {[`${e.by}, ${when(e.at)}`, e.branch, ...facts(e)].filter(Boolean).join(" · ")}
        </p>
        {e.reason && <p className="break-words">&ldquo;{e.reason}&rdquo;</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {e.amount != null && <span className="font-semibold tabular-nums">{formatINR(e.amount)}</span>}
        {e.flagged && !e.reviewedAt && (
          <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={checked}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Checked
          </Button>
        )}
      </div>
    </li>
  );
}

function Rules({ controls }: { controls: BillChecks["controls"] }) {
  const router = useRouter();
  const [on, setOn] = useState(controls.on);
  const [limit, setLimit] = useState(String(controls.limitBps / 100));
  const [busy, setBusy] = useState(false);
  const bps = Math.round((Number(limit) || 0) * 100);
  const changed = on !== controls.on || bps !== controls.limitBps;
  async function save() {
    setBusy(true);
    try {
      await api("/shop/billing/settings", { method: "PATCH", body: { billControls: on, discountLimitBps: bps } });
      toast.success("Saved");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="gap-3 p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <ShieldCheck className="size-4 text-primary" /> Approval rules
      </h2>
      <label className="flex items-start justify-between gap-3 text-sm">
        <span>
          Staff must ask you first
          <span className="block text-xs text-muted-foreground">
            For discounts above the limit, and table bills below the table&apos;s order. Every discount also needs a reason. {on ? "" : "Off now: these are only recorded here."}
          </span>
        </span>
        <Switch checked={on} onCheckedChange={setOn} aria-label="Staff must ask you first" />
      </label>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="limit" className="font-normal">
          Discount staff can give on their own
        </Label>
        <span className="flex items-center gap-1 text-sm">
          <Input id="limit" value={limit} onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className="h-8 w-16 text-right" />%
        </span>
      </div>
      {bps > 10_000 && <p className="text-xs text-red-600">Enter a number from 0 to 100.</p>}
      {changed && (
        <Button size="sm" disabled={busy || bps > 10_000} onClick={save}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save
        </Button>
      )}
      <p className="text-xs text-muted-foreground">Without internet the bill goes through and is marked here for you to check.</p>
    </Card>
  );
}
