"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/shared/misc";
import { api, errorMessage } from "@/lib/api-client";

type C = { id: string; name: string | null; email: string | null; phone: string | null; status: "ACTIVE" | "INACTIVE"; lastLoginAt: string | null; branch: string; branchName: string };

/** `branches` is empty for a one-branch shop (no branch pickers then). */
export function StaffClient({ cashiers, branches, current }: { cashiers: C[]; branches: { key: string; name: string }[]; current: string }) {
  const router = useRouter();
  const [f, setF] = useState({ name: "", email: "", phone: "", password: "", branch: current });
  const [busy, setBusy] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy("add");
    try {
      const r = await api<{ temporaryPassword: string | null }>("/shop/billing/cashiers", {
        body: { name: f.name.trim(), email: f.email.trim(), phone: f.phone || null, password: f.password || null, branch: branches.length ? f.branch : null },
      });
      toast.success(r.temporaryPassword ? `Cashier added. Password: ${r.temporaryPassword} (also emailed)` : "Cashier added. Login details emailed.", {
        duration: 15000,
      });
      setF({ name: "", email: "", phone: "", password: "", branch: current });
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function move(c: C, branch: string) {
    setBusy(c.id + "move");
    try {
      await api(`/shop/billing/cashiers/${c.id}`, { body: { action: "move", branch } });
      toast.success(`${c.name} now bills at ${branches.find((b) => b.key === branch)?.name}. They need to sign in again.`);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function act(id: string, action: "activate" | "deactivate" | "reset_password") {
    setBusy(id + action);
    try {
      const r = await api<{ temporaryPassword?: string }>(`/shop/billing/cashiers/${id}`, { body: { action } });
      toast.success(
        r?.temporaryPassword ? `New password: ${r.temporaryPassword}` : action === "activate" ? "Cashier can sign in again" : "Cashier signed out and blocked",
        {
          duration: r?.temporaryPassword ? 20000 : 4000,
        },
      );
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-[320px_minmax(0,1fr)]">
      <Card className="h-fit gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <UserPlus className="size-4 text-primary" /> Add a cashier
        </p>
        <p className="text-xs text-muted-foreground">
          Cashiers can only bill, see today&apos;s bills, add expenses and close the day. They sign in with email and password.
        </p>
        <form onSubmit={add} className="space-y-2">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Name" required minLength={2} />
          <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="Email (login)" required />
          <Input
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
            placeholder="Mobile (optional)"
            inputMode="numeric"
          />
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Password (leave blank to generate one)</Label>
            <Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder="8+ characters, letters and numbers" />
          </div>
          {branches.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Bills at</Label>
              <Select value={f.branch} onValueChange={(v) => setF({ ...f, branch: v })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.key} value={b.key}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Button type="submit" className="w-full" disabled={busy === "add"}>
            {busy === "add" && <Loader2 className="size-4 animate-spin" />} Add cashier
          </Button>
        </form>
      </Card>
      <div className="space-y-2">
        {cashiers.length === 0 ? (
          <EmptyState icon={Users} title="No cashiers yet" description="Add the people who bill at your counter. Each gets their own login." />
        ) : (
          cashiers.map((c) => (
            <Card key={c.id} className="flex-row items-center gap-3 p-4">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold">{c.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {c.email}
                  {c.phone ? ` · ${c.phone}` : ""} ·{" "}
                  {c.lastLoginAt ? `last signed in ${new Date(c.lastLoginAt).toLocaleDateString("en-IN")}` : "never signed in"}
                </p>
              </div>
              {branches.length > 0 && (
                <Select value={c.branch} onValueChange={(v) => v !== c.branch && move(c, v)} disabled={!!busy}>
                  <SelectTrigger size="sm" className="w-36" aria-label={`${c.name}'s branch`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.key} value={b.key}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button size="sm" variant="ghost" onClick={() => act(c.id, "reset_password")} disabled={!!busy}>
                <KeyRound className="size-4" /> <span className="hidden sm:inline">Reset password</span>
              </Button>
              <Switch
                checked={c.status === "ACTIVE"}
                onCheckedChange={(v) => act(c.id, v ? "activate" : "deactivate")}
                disabled={!!busy}
                aria-label={`${c.name} can sign in`}
              />
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
