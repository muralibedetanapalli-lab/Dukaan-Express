"use client";

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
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

type Access = "BILLING" | "STOCK" | "BOTH" | "WAITER" | "KITCHEN" | "MANAGER";
type C = { id: string; name: string | null; email: string | null; phone: string | null; status: "ACTIVE" | "INACTIVE"; lastLoginAt: string | null; branch: string; branchName: string; access: Access };

const ACCESS: { value: Access; label: string; hint: string }[] = [
  { value: "MANAGER", label: "Manager", hint: "Runs the outlet: billing and inventory, approves refunds and discounts up to your limit (never their own), checks shifts, and sees this outlet's bill checks and reports." },
  { value: "BILLING", label: "Billing only", hint: "Bills from the menu, today's bills, khata, close day." },
  { value: "STOCK", label: "Inventory & transfers", hint: "For a central kitchen or store: stock in, use, and send to outlets. No billing." },
  { value: "BOTH", label: "Billing + inventory", hint: "Both of the above at their outlet." },
  { value: "WAITER", label: "Waiter", hint: "Takes table orders on their phone and sends them to the kitchen. No billing." },
  { value: "KITCHEN", label: "Kitchen", hint: "The kitchen screen: sees new orders (KOT) and marks them preparing and ready." },
];

/** `branches` is empty for a one-branch shop (no branch pickers then). `inventory`: the shop has the Inventory add-on. */
export function StaffClient({
  cashiers,
  branches,
  current,
  inventory,
  waiters = false,
  kitchen = false,
  maxStaff = null,
}: {
  cashiers: C[];
  branches: { key: string; name: string }[];
  current: string;
  inventory: boolean;
  /** Waiter management / Kitchen KOT modules (waiter and kitchen logins). */
  waiters?: boolean;
  kitchen?: boolean;
  maxStaff?: number | null; // staff logins the plan allows (null = no limit)
}) {
  // Which access choices this shop's plan includes, and what to say when it doesn't.
  const locked = (a: Access) =>
    a === "STOCK" || a === "BOTH" ? (inventory ? null : "Inventory add-on") : a === "WAITER" ? (waiters ? null : "Waiter management") : a === "KITCHEN" ? (kitchen ? null : "Kitchen KOT") : null;
  const activeCount = cashiers.filter((c) => c.status === "ACTIVE").length;
  const router = useRouter();
  const [f, setF] = useState({ name: "", email: "", phone: "", password: "", branch: current, access: "BILLING" as Access });
  const [busy, setBusy] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy("add");
    try {
      const r = await api<{ temporaryPassword: string | null }>("/shop/billing/cashiers", {
        body: { name: f.name.trim(), email: f.email.trim(), phone: f.phone || null, password: f.password || null, branch: branches.length ? f.branch : null, access: f.access },
      });
      toast.success(r.temporaryPassword ? `Login added. Password: ${r.temporaryPassword} (also emailed)` : "Login added. Login details emailed.", {
        duration: 15000,
      });
      setF({ name: "", email: "", phone: "", password: "", branch: current, access: "BILLING" });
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
      toast.success(`${c.name} now works at ${branches.find((b) => b.key === branch)?.name}. They need to sign in again.`);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function setAccess(c: C, access: Access) {
    setBusy(c.id + "access");
    try {
      await api(`/shop/billing/cashiers/${c.id}`, { body: { action: "access", access } });
      toast.success(`${c.name}: ${ACCESS.find((a) => a.value === access)?.label}`);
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
          <UserPlus className="size-4 text-primary" /> Add a staff login
        </p>
        <p className="text-xs text-muted-foreground">
          Each login works at one outlet and sees only what you allow. They sign in with email and password at the staff login.
        </p>
        {maxStaff != null && (
          <p className={cn("rounded-lg px-3 py-2 text-xs", activeCount >= maxStaff ? "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" : "bg-muted")}>
            {activeCount} of {maxStaff} staff login{maxStaff === 1 ? "" : "s"} in use.{" "}
            <Link href="/shop/plan" className="font-semibold text-primary hover:underline">
              {activeCount >= maxStaff ? "Upgrade for more" : "See plans"}
            </Link>
          </p>
        )}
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
              <Label className="text-xs text-muted-foreground">Outlet</Label>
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
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Access</Label>
            <Select value={f.access} onValueChange={(v) => setF({ ...f, access: v as Access })}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCESS.map((a) => (
                  <SelectItem key={a.value} value={a.value} disabled={!!locked(a.value)}>
                    {a.label}
                    {locked(a.value) ? ` (${locked(a.value)})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{ACCESS.find((a) => a.value === f.access)?.hint}</p>
          </div>
          <Button type="submit" className="w-full" disabled={busy === "add"}>
            {busy === "add" && <Loader2 className="size-4 animate-spin" />} Add login
          </Button>
        </form>
      </Card>
      <div className="space-y-2">
        {cashiers.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No staff logins yet"
            description="Add a login for each counter (billing only) and, if you have one, your central kitchen (inventory & transfers)."
          />
        ) : (
          cashiers.map((c) => (
            <Card key={c.id} className="flex-row flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1 basis-48 text-sm">
                <p className="font-semibold">{c.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {c.email}
                  {c.phone ? ` · ${c.phone}` : ""} ·{" "}
                  {c.lastLoginAt ? `last signed in ${new Date(c.lastLoginAt).toLocaleDateString("en-IN")}` : "never signed in"}
                </p>
              </div>
              <Select value={c.access} onValueChange={(v) => v !== c.access && setAccess(c, v as Access)} disabled={!!busy}>
                <SelectTrigger size="sm" className="w-44" aria-label={`${c.name}'s access`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACCESS.map((a) => (
                    <SelectItem key={a.value} value={a.value} disabled={!!locked(a.value) && a.value !== c.access}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
