import { redirect } from "next/navigation";
import { ChevronDown, Download, FileDown, FileSpreadsheet, FileText } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { billingReport, istDate, istDaysAgo } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";
import { canManage, isOwner } from "@/server/services/staff-access";
import { LOCKED_COPY, LockedModule } from "../../locked-module";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { ReportRange } from "./report-range";

export const metadata = { title: "Billing reports" };
export const dynamic = "force-dynamic";

const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; branch?: string }> }) {
  const sp = await searchParams;
  const user = (await getSessionUser())!;
  if (!canManage(user)) redirect("/shop/billing");
  const { shop, branch, branches } = await billingScope(user);
  if (!shop.moduleAccounts) return <LockedModule {...LOCKED_COPY.accounts} />;
  const multi = branches.length > 1 && isOwner(user); // a manager sees their own outlet
  const all = multi && sp.branch === "all";
  const to = isDay(sp.to) ? sp.to! : istDate();
  const from = isDay(sp.from) ? sp.from! : istDaysAgo(6);
  const r = await billingReport(shop.id, from <= to ? from : to, to, all ? undefined : branch.id);
  const byBranch = all
    ? await Promise.all(branches.map(async (b) => ({ name: b.name, r: await billingReport(shop.id, from <= to ? from : to, to, b.id) })))
    : [];
  const maxDay = Math.max(1, ...r.days.map((d) => d.sales));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ReportRange
          from={r.from}
          to={r.to}
          today={istDate()}
          presets={{ week: istDaysAgo(6), month: `${istDate().slice(0, 8)}01`, d30: istDaysAgo(29) }}
          branches={multi ? { current: branch.name, all } : null}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Download className="size-4" /> Download <ChevronDown className="size-3.5 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(
              [
                ["xlsx", FileSpreadsheet, "Excel (.xlsx)"],
                ["pdf", FileText, "PDF"],
                ["csv", FileDown, "CSV (day by day)"],
              ] as const
            ).map(([format, Icon, label]) => (
              <DropdownMenuItem key={format} asChild>
                <a href={`/api/v1/shop/billing/report?from=${r.from}&to=${r.to}${all ? "&branch=all" : ""}&format=${format}`} download>
                  <Icon className="size-4" /> {label}
                </a>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {(
          [
            ["Sales", formatINR(r.sales), "primary"],
            ["Bills", String(r.billCount), ""],
            ["Average bill", formatINR(r.avgBill), ""],
            ["Expenses", formatINR(r.expenses), ""],
            ["Profit", formatINR(r.profit), r.profit >= 0 ? "success" : "danger"],
          ] as const
        ).map(([label, v, tone]) => (
          <Card key={label} className={cn("gap-1 p-4", tone === "primary" && "bg-primary text-primary-foreground")}>
            <p className={cn("text-xs", tone === "primary" ? "opacity-80" : "text-muted-foreground")}>{label}</p>
            <p className={cn("text-xl font-bold tabular-nums", tone === "success" && "text-emerald-600", tone === "danger" && "text-red-600")}>{v}</p>
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Profit = billing sales minus {r.refunds > 0 ? `refunds (${formatINR(r.refunds)}) and ` : ""}expenses. Stock bought through Inventory is added to expenses automatically; record rent, salaries and other costs in Expenses.</p>

      {byBranch.length > 0 && (
        <Card className="gap-0 overflow-hidden p-0">
          <p className="border-b px-4 py-3 font-semibold">By branch</p>
          <div className="divide-y text-sm">
            <div className="grid grid-cols-[minmax(0,1fr)_repeat(4,6rem)] gap-2 px-4 py-2 text-xs text-muted-foreground">
              <span>Branch</span>
              <span className="text-right">Bills</span>
              <span className="text-right">Sales</span>
              <span className="text-right">Expenses</span>
              <span className="text-right">Profit</span>
            </div>
            {byBranch.map(({ name, r: b }) => (
              <div key={name} className="grid grid-cols-[minmax(0,1fr)_repeat(4,6rem)] gap-2 px-4 py-2 tabular-nums">
                <span className="truncate font-medium">{name}</span>
                <span className="text-right">{b.billCount}</span>
                <span className="text-right">{formatINR(b.sales)}</span>
                <span className="text-right">{formatINR(b.expenses)}</span>
                <span className={cn("text-right font-semibold", b.profit < 0 && "text-red-600")}>{formatINR(b.profit)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="gap-0 overflow-hidden p-0">
          <p className="border-b px-4 py-3 font-semibold">Day by day</p>
          {r.days.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No sales or expenses in this period.</p>
          ) : (
            <div className="divide-y">
              {r.days.map((d) => (
                <div key={d.date} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-sm">
                  <span className="text-xs font-medium">
                    {new Date(`${d.date}T00:00:00+05:30`).toLocaleDateString("en-IN", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                      timeZone: "Asia/Kolkata",
                    })}
                  </span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${(d.sales / maxDay) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums">
                    <b>{formatINR(d.sales)}</b>
                    <span className="block text-[11px] text-muted-foreground">
                      {d.bills} bills{d.refunds ? ` · refunds ${formatINR(d.refunds)}` : ""}{d.expenses ? ` · exp ${formatINR(d.expenses)}` : ""}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <div className="space-y-4">
          <Card className="gap-2 p-4">
            <p className="font-semibold">Payments</p>
            {r.byMode.map((m) => (
              <p key={m.mode} className="flex justify-between text-sm">
                <span>
                  {m.mode} <span className="text-muted-foreground">({m.count})</span>
                </span>
                <span className="font-semibold tabular-nums">{formatINR(m.amount)}</span>
              </p>
            ))}
            {r.khataCollected > 0 && (
              <p className="flex justify-between border-t pt-2 text-sm">
                <span>Khata payments received</span>
                <span className="font-semibold tabular-nums">{formatINR(r.khataCollected)}</span>
              </p>
            )}
          </Card>
          <Card className="gap-2 p-4">
            <p className="font-semibold">Best sellers</p>
            {r.topItems.length === 0 && <p className="text-sm text-muted-foreground">No sales yet.</p>}
            {r.topItems.slice(0, 10).map((i) => (
              <p key={i.name} className="flex justify-between gap-2 text-sm">
                <span className="truncate">
                  {i.name} <span className="text-muted-foreground">× {Number(i.quantity.toFixed(3))}</span>
                </span>
                <span className="font-semibold tabular-nums">{formatINR(i.amount)}</span>
              </p>
            ))}
          </Card>
          {r.expenseCategories.length > 0 && (
            <Card className="gap-2 p-4">
              <p className="font-semibold">Expenses by type</p>
              {r.expenseCategories.map((e) => (
                <p key={e.category} className="flex justify-between text-sm">
                  <span>{e.category}</span>
                  <span className="font-semibold tabular-nums">{formatINR(e.amount)}</span>
                </p>
              ))}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
