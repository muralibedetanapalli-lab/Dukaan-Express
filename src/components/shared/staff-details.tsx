"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { hasAnyPermission, normalizePermissions, PERMISSIONS, permissionsLabel, ROLE_LABEL, ROLE_PERMISSIONS, roleOf, samePermissions, STAFF_ACCESS, type PermissionKey, type StaffPermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import type { StaffDetails } from "@/server/services/shop-staff";

const MODULE_LABEL = { inventory: "Inventory add-on", waiters: "Waiter management", kitchen: "Kitchen KOT" } as const;
const when = (d: string | null) => (d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "Never");

/** One staff member's details and permissions. `path`: where changes are sent (the owner's or the admin's API). */
export function StaffDetailsView({ staff, path, back }: { staff: StaffDetails; path: string; back: { href: string; label: string } }) {
  const router = useRouter();
  const [p, setP] = useState<StaffPermissions>(staff.permissions);
  const [busy, setBusy] = useState(false);
  const saved = staff.permissions;
  const changed = !samePermissions(p, saved);
  const role = roleOf(p);

  // What the shop's plan doesn't include can't be added (what a login already has stays).
  const missing = (key: PermissionKey) => {
    const m = PERMISSIONS.find((x) => x.key === key)!.module;
    return m && !staff.modules[m] && !saved[key] ? MODULE_LABEL[m] : null;
  };
  const roleMissing = (r: (typeof STAFF_ACCESS)[number]) => (r === "MANAGER" ? null : (PERMISSIONS.map((x) => (ROLE_PERMISSIONS[r][x.key] ? missing(x.key) : null)).find(Boolean) ?? null));

  async function save() {
    setBusy(true);
    try {
      await api(path, { body: { action: "permissions", permissions: p } });
      toast.success(`${staff.name}: ${permissionsLabel(p)}. They'll see it on the next page they open.`);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const facts: [string, React.ReactNode][] = [
    ["Email (login)", staff.email ?? "Not set"],
    ["Mobile", staff.phone ?? "Not set"],
    ["Outlet", staff.outlet],
    ["Added on", when(staff.addedAt)],
    ["Last signed in", when(staff.lastLoginAt)],
    ["Bills made", staff.bills.count ? `${staff.bills.count} · ${formatINR(staff.bills.total)}` : "None"],
    ...(staff.bills.lastAt ? ([["Last bill", when(staff.bills.lastAt)]] as [string, string][]) : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        back={back}
        title={staff.name ?? "Staff"}
        description={permissionsLabel(saved)}
        actions={<Pill tone={staff.status === "ACTIVE" ? "success" : "neutral"}>{staff.status === "ACTIVE" ? "Can sign in" : "Switched off"}</Pill>}
      />
      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card className="h-fit gap-3 p-4">
          <p className="font-semibold">Details</p>
          <dl className="space-y-2 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{k}</dt>
                <dd className="min-w-0 text-right font-medium break-words">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card className="gap-3 p-4">
          <p className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="size-4 text-primary" /> Role and permissions
          </p>
          <p className="text-xs text-muted-foreground">Start from a role, or tick exactly what {staff.name ?? "this person"} can do.</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ready-made roles">
            {STAFF_ACCESS.map((r) => (
              <button
                key={r}
                type="button"
                disabled={busy || !!roleMissing(r)}
                aria-pressed={role === r}
                title={roleMissing(r) ? `Needs ${roleMissing(r)}` : undefined}
                onClick={() => setP(ROLE_PERMISSIONS[r])}
                className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-50", role === r ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>
          <div className="divide-y rounded-lg border">
            {PERMISSIONS.map((x) => {
              const need = missing(x.key);
              const byManager = x.key === "bill" && p.manage;
              const off = busy || byManager || (!!need && !p[x.key]);
              return (
                <label key={x.key} className={cn("flex items-start gap-3 p-3 text-sm", off ? "opacity-60" : "cursor-pointer")}>
                  <Checkbox checked={p[x.key]} disabled={off} onCheckedChange={(v) => setP(normalizePermissions({ ...p, [x.key]: v === true }))} className="mt-0.5" />
                  <span>
                    <span className="block font-semibold">
                      {x.label}
                      {need && <span className="ml-2 text-xs font-normal text-muted-foreground">Needs {need}</span>}
                      {byManager && <span className="ml-2 text-xs font-normal text-muted-foreground">Included with Manager</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">{x.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!hasAnyPermission(p) && <p className="mr-auto text-xs text-destructive">Tick at least one.</p>}
            {changed && (
              <Button variant="ghost" size="sm" onClick={() => setP(saved)} disabled={busy}>
                Undo
              </Button>
            )}
            <Button size="sm" onClick={save} disabled={!changed || busy || !hasAnyPermission(p)}>
              {busy && <Loader2 className="size-4 animate-spin" />} Save permissions
            </Button>
          </div>
        </Card>
      </div>
      <Card className="gap-3 p-4">
        <p className="font-semibold">Changes to this login</p>
        {staff.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No changes yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {staff.history.map((h) => (
              <li key={h.id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
                <span>
                  <span className="font-medium">{h.what}</span>
                  {h.detail && <span className="text-muted-foreground">: {h.detail}</span>}
                </span>
                <span className="text-xs text-muted-foreground">
                  {h.by} · {when(h.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
