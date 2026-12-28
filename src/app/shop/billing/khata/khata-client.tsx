"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookUser, IndianRupee, Loader2, MessageCircle, Pencil, Plus, Search, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/misc";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";

type Customer = { id: string; name: string; phone: string | null; note: string | null; balance: number; creditLimit: number | null; updatedAt: string };
type Entry = {
  id: string;
  type: "CREDIT" | "PAYMENT" | "REFUND";
  amount: number;
  paymentMode: string | null;
  billId: string | null;
  billNumber: number | null;
  date: string;
  at: string;
  note: string | null;
  by: string | null;
  balanceAfter: number;
};

const toPaise = (s: string) => Math.round((Number(s) || 0) * 100);
const rupees = (s: string) => s.replace(/[^\d.]/g, "");
const MODES = [
  { key: "CASH", label: "Cash" },
  { key: "UPI", label: "UPI" },
  { key: "CARD", label: "Card" },
  { key: "OTHER", label: "Other" },
] as const;

function Owes({ balance, className }: { balance: number; className?: string }) {
  return (
    <span className={cn("font-bold tabular-nums", balance > 0 ? "text-red-600" : balance < 0 ? "text-emerald-700" : "text-muted-foreground", className)}>
      {balance < 0 ? `${formatINR(-balance)} advance` : formatINR(balance)}
    </span>
  );
}

// ───────────── List ─────────────

export function KhataListClient({ owner, customers }: { owner: boolean; customers: Customer[] }) {
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const term = q.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const shown = term ? customers.filter((c) => c.name.toLowerCase().includes(term) || (digits.length >= 3 && (c.phone ?? "").includes(digits))) : customers;
  const owed = customers.filter((c) => c.balance > 0);
  const total = owed.reduce((s, c) => s + c.balance, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Card className="gap-1 p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">To collect</p>
          <p className="text-lg font-extrabold sm:text-2xl text-red-600 tabular-nums">{formatINR(total)}</p>
        </Card>
        <Card className="gap-1 p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">Customers who owe</p>
          <p className="text-lg font-extrabold sm:text-2xl tabular-nums">{owed.length}</p>
        </Card>
        <Card className="gap-1 p-3 sm:p-4">
          <p className="text-xs text-muted-foreground">On khata</p>
          <p className="text-lg font-extrabold sm:text-2xl tabular-nums">{customers.length}</p>
        </Card>
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or mobile" className="pl-9" aria-label="Search customers" />
        </div>
        <Button onClick={() => setAdding(true)}>
          <UserPlus className="size-4" /> Add customer
        </Button>
      </div>

      {customers.length === 0 ? (
        <EmptyState
          icon={BookUser}
          title="No khata customers yet"
          description="Regulars who buy now and pay later. Add them here, or choose Khata when you complete a bill."
        />
      ) : (
        <Card className="gap-0 divide-y p-0">
          {shown.map((c) => (
            <Link key={c.id} href={`/shop/billing/khata/${c.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{c.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {c.phone ?? "No mobile"}
                  {c.creditLimit != null && c.balance > c.creditLimit && <span className="ml-2 font-semibold text-amber-700">Over limit</span>}
                </span>
              </span>
              <Owes balance={c.balance} />
            </Link>
          ))}
          {shown.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">No one matches.</p>}
        </Card>
      )}

      <CustomerDialog open={adding} onOpenChange={setAdding} owner={owner} />
    </div>
  );
}

function CustomerDialog({ open, onOpenChange, owner, customer }: { open: boolean; onOpenChange: (o: boolean) => void; owner: boolean; customer?: Customer }) {
  const router = useRouter();
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [limit, setLimit] = useState(customer?.creditLimit != null ? String(customer.creditLimit / 100) : "");
  const [note, setNote] = useState(customer?.note ?? "");
  const [opening, setOpening] = useState("");
  const [busy, setBusy] = useState(false);
  const phoneOk = phone === "" || /^[6-9]\d{9}$/.test(phone);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { name: name.trim(), phone: phone || null, note: note.trim() || null, ...(owner ? { creditLimit: limit === "" ? null : toPaise(limit) } : {}) };
      if (customer) {
        await api(`/shop/billing/khata/${customer.id}`, { method: "PATCH", body });
        toast.success("Saved");
      } else {
        const c = await api<Customer>("/shop/billing/khata", { body });
        // An old khata from the paper book.
        if (owner && toPaise(opening) > 0) await api(`/shop/billing/khata/${c.id}/entries`, { body: { type: "CREDIT", amount: toPaise(opening), note: "Opening balance" } });
        toast.success(`${c.name} added to khata`);
        router.push(`/shop/billing/khata/${c.id}`);
      }
      onOpenChange(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{customer ? "Edit customer" : "Add khata customer"}</DialogTitle>
          <DialogDescription>A mobile number lets you send balance reminders on WhatsApp.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="kname">Name</Label>
            <Input id="kname" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus />
          </div>
          <div className="space-y-1">
            <Label htmlFor="kphone">Mobile (optional)</Label>
            <Input id="kphone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} inputMode="numeric" />
            {!phoneOk && <p className="text-xs text-red-600">Enter a 10-digit mobile number</p>}
          </div>
          {owner && (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="klimit">Credit limit (₹, optional)</Label>
                <Input id="klimit" value={limit} onChange={(e) => setLimit(rupees(e.target.value))} inputMode="decimal" placeholder="No limit" />
              </div>
              {!customer && (
                <div className="space-y-1">
                  <Label htmlFor="kopen">Already owes (₹)</Label>
                  <Input id="kopen" value={opening} onChange={(e) => setOpening(rupees(e.target.value))} inputMode="decimal" placeholder="0" />
                </div>
              )}
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="knote">Note (optional)</Label>
            <Input id="knote" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. House 12, pays on the 1st" />
          </div>
          <Button type="submit" className="w-full" disabled={busy || name.trim().length < 2 || !phoneOk}>
            {busy && <Loader2 className="size-4 animate-spin" />} {customer ? "Save" : "Add customer"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── One customer ─────────────

export function KhataCustomerClient({ owner, shop, customer, entries }: { owner: boolean; shop: { name: string; upiId: string | null }; customer: Customer; entries: Entry[] }) {
  const router = useRouter();
  const [entry, setEntry] = useState<"PAYMENT" | "CREDIT" | null>(null);
  const [editing, setEditing] = useState(false);

  function remind() {
    const lines = [
      `Namaste ${customer.name},`,
      `Your khata balance at ${shop.name} is ${formatINR(customer.balance)}.`,
      shop.upiId ? `You can pay by UPI to ${shop.upiId}.` : "",
      "Thank you!",
    ].filter(Boolean);
    window.open(`https://wa.me/91${customer.phone}?text=${encodeURIComponent(lines.join("\n"))}`, "_blank");
  }

  async function removeEntry(e: Entry) {
    if (!confirm(`Remove this ${e.type === "PAYMENT" ? "payment" : "entry"} of ${formatINR(e.amount)}?`)) return;
    try {
      await api(`/shop/billing/khata/entries/${e.id}`, { method: "DELETE" });
      toast.success("Removed");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function archive() {
    if (!confirm(`Remove ${customer.name} from your khata list?`)) return;
    try {
      await api(`/shop/billing/khata/${customer.id}`, { method: "PATCH", body: { archived: true } });
      toast.success("Removed from khata");
      router.push("/shop/billing/khata");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <Link href="/shop/billing/khata" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> All khata customers
      </Link>
      <Card className="gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xl font-extrabold">{customer.name}</p>
            <p className="text-sm text-muted-foreground">
              {customer.phone ?? "No mobile"}
              {customer.creditLimit != null && ` · limit ${formatINR(customer.creditLimit)}`}
            </p>
            {customer.note && <p className="mt-1 text-sm text-muted-foreground">{customer.note}</p>}
          </div>
          <div className="text-right">
            <p className="text-xs text-muted-foreground">{customer.balance < 0 ? "Paid in advance" : "Owes you"}</p>
            <Owes balance={customer.balance} className="text-3xl" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEntry("PAYMENT")}>
            <IndianRupee className="size-4" /> Receive payment
          </Button>
          {customer.phone && customer.balance > 0 && (
            <Button variant="outline" onClick={remind}>
              <MessageCircle className="size-4" /> WhatsApp reminder
            </Button>
          )}
          {owner && (
            <>
              <Button variant="outline" onClick={() => setEntry("CREDIT")}>
                <Plus className="size-4" /> Add amount owed
              </Button>
              <Button variant="ghost" onClick={() => setEditing(true)}>
                <Pencil className="size-4" /> Edit
              </Button>
              {customer.balance === 0 && (
                <Button variant="ghost" className="text-red-600" onClick={archive}>
                  <Trash2 className="size-4" /> Remove
                </Button>
              )}
            </>
          )}
        </div>
      </Card>

      <Card className="gap-0 p-0">
        <p className="border-b px-4 py-3 font-semibold">Statement</p>
        {entries.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing yet.</p>}
        <div className="divide-y">
          {entries.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {e.type === "PAYMENT"
                    ? `Paid · ${MODES.find((m) => m.key === e.paymentMode)?.label ?? e.paymentMode}`
                    : e.type === "REFUND"
                      ? `Bill no. ${e.billNumber} corrected`
                      : e.billNumber
                      ? `Bill no. ${e.billNumber}`
                      : (e.note ?? "Amount owed")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(e.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                  {e.by && ` · ${e.by}`}
                  {e.note && (e.type === "PAYMENT" || e.billNumber) && ` · ${e.note}`}
                </p>
              </div>
              <div className="flex items-center gap-2 text-right">
                <div>
                  <p className={cn("text-sm font-bold tabular-nums", e.type === "CREDIT" ? "text-red-600" : "text-emerald-700")}>
                    {e.type === "CREDIT" ? "+" : "−"}
                    {formatINR(e.amount)}
                  </p>
                  <p className="text-[11px] text-muted-foreground tabular-nums">Balance {formatINR(e.balanceAfter)}</p>
                </div>
                {owner && e.type !== "REFUND" && !(e.type === "CREDIT" && e.billId) && (
                  <Button size="icon" variant="ghost" className="size-8 text-muted-foreground" onClick={() => removeEntry(e)} aria-label="Remove entry">
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {entry && <EntryDialog key={entry} type={entry} customer={customer} onClose={() => setEntry(null)} />}
      {editing && <CustomerDialog open onOpenChange={setEditing} owner={owner} customer={customer} />}
    </div>
  );
}

function EntryDialog({ type, customer, onClose }: { type: "PAYMENT" | "CREDIT"; customer: Customer; onClose: () => void }) {
  const router = useRouter();
  const [amount, setAmount] = useState(type === "PAYMENT" && customer.balance > 0 ? String(customer.balance / 100) : "");
  const [mode, setMode] = useState<(typeof MODES)[number]["key"]>("CASH");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const paise = toPaise(amount);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/shop/billing/khata/${customer.id}/entries`, { body: { type, amount: paise, paymentMode: mode, note: note.trim() || null } });
      toast.success(type === "PAYMENT" ? `${formatINR(paise)} received` : "Added to khata");
      onClose();
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{type === "PAYMENT" ? `Payment from ${customer.name}` : `Add to ${customer.name}'s khata`}</DialogTitle>
          <DialogDescription>
            {type === "PAYMENT" ? `Owes ${formatINR(customer.balance)} now.` : "For goods given without a bill, or an old balance from your khata book."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="kamt">Amount (₹)</Label>
            <Input id="kamt" value={amount} onChange={(e) => setAmount(rupees(e.target.value))} inputMode="decimal" className="text-lg" required autoFocus />
          </div>
          {type === "PAYMENT" && (
            <div className="grid grid-cols-4 gap-1.5">
              {MODES.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setMode(m.key)}
                  className={cn("rounded-lg border py-2 text-sm font-bold", mode === m.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Note (optional)" aria-label="Note" />
          {type === "PAYMENT" && paise > 0 && (
            <p className="text-sm text-muted-foreground">
              Balance after: <b className="text-foreground">{formatINR(customer.balance - paise)}</b>
              {paise > customer.balance && customer.balance >= 0 && " (extra is kept as advance)"}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy || paise <= 0}>
            {busy && <Loader2 className="size-4 animate-spin" />} {type === "PAYMENT" ? "Save payment" : "Add to khata"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
