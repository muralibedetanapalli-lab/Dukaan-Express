"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/shared/misc";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";

type Row = { id: string; date: string; category: string; amount: number; paymentMode: string; note: string | null };

export function ExpensesClient({ today, owner, categories, rows }: { today: string; owner: boolean; categories: string[]; rows: Row[] }) {
  const router = useRouter();
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState(categories[0]);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("CASH");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const byDay = rows.reduce<Record<string, Row[]>>((m, r) => ((m[r.date] ??= []).push(r), m), {});

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/shop/billing/expenses", { body: { date, category, amount: Math.round(Number(amount) * 100), paymentMode: mode, note: note.trim() || null } });
      toast.success("Expense added");
      setAmount("");
      setNote("");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await api(`/shop/billing/expenses/${id}`, { method: "DELETE" });
      toast.success("Expense removed");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-[320px_minmax(0,1fr)]">
      <Card className="h-fit gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <Wallet className="size-4 text-primary" /> Add expense
        </p>
        <form onSubmit={add} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Date</Label>
              <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Amount (₹)</Label>
              <Input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Paid by</Label>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["CASH", "UPI", "CARD", "OTHER"].map((m) => (
                    <SelectItem key={m} value={m}>
                      {m === "CASH" ? "Cash (from drawer)" : m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" maxLength={200} />
          <Button type="submit" className="w-full" disabled={busy || !amount}>
            {busy && <Loader2 className="size-4 animate-spin" />} Add expense
          </Button>
        </form>
      </Card>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Last 30 days · <b className="text-foreground">{formatINR(total)}</b>
        </p>
        {rows.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No expenses in the last 30 days"
            description="Record rent, salaries, gas, stock purchases and more to see your real profit."
          />
        ) : (
          Object.entries(byDay).map(([d, list]) => (
            <Card key={d} className="gap-0 overflow-hidden p-0">
              <p className="flex justify-between border-b bg-muted/40 px-4 py-2 text-xs font-semibold">
                <span>
                  {new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}
                </span>
                <span>{formatINR(list.reduce((s, r) => s + r.amount, 0))}</span>
              </p>
              {list.map((r) => (
                <div key={r.id} className="flex items-center gap-3 border-b px-4 py-2 text-sm last:border-0">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{r.category}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {r.paymentMode}
                      {r.note ? ` · ${r.note}` : ""}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatINR(r.amount)}</span>
                  {owner && (
                    <Button size="icon" variant="ghost" className="size-8" onClick={() => remove(r.id)} aria-label="Remove expense">
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              ))}
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
