import Link from "next/link";
import { redirect } from "next/navigation";
import { UserPlus, UserRound } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor, istDate } from "@/server/services/billing";
import { waiterSummary } from "@/server/services/restaurant";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/misc";
import { formatINR } from "@/lib/money";
import { LOCKED_COPY, LockedModule } from "../../locked-module";

export const metadata = { title: "Waiters" };
export const dynamic = "force-dynamic";

/** Owner: each waiter's tables, guests and billed sales for a day at this outlet. */
export default async function WaitersPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/tables");
  const shop = await billingShopFor(user);
  if (!shop.moduleTables) return <LockedModule {...LOCKED_COPY.tables} />;
  if (!shop.moduleWaiters) return <LockedModule {...LOCKED_COPY.waiters} />;
  const { date: asked } = await searchParams;
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : istDate();
  const s = await waiterSummary(user, date);
  const total = s.rows.reduce((a, r) => a + r.sales, 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="mr-auto">
          <h1 className="text-xl font-bold">Waiters</h1>
          <p className="text-sm text-muted-foreground">
            Tables and billed sales by waiter{s.branch ? ` · ${s.branch}` : ""}
          </p>
        </div>
        <form className="flex items-center gap-2">
          <input type="date" name="date" defaultValue={date} max={istDate()} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Day" />
          <Button type="submit" variant="outline" size="sm">
            Show
          </Button>
        </form>
        <Button asChild size="sm">
          <Link href="/shop/billing/staff">
            <UserPlus className="size-4" /> Add a waiter login
          </Link>
        </Button>
      </div>
      {s.rows.length === 0 ? (
        <EmptyState icon={UserRound} title="No waiters yet" description="Add a staff login with Waiter access. Waiters open tables and take orders on their phone." />
      ) : (
        <Card className="gap-0 overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-3 font-semibold">Waiter</th>
                <th className="p-3 text-right font-semibold">Tables</th>
                <th className="p-3 text-right font-semibold">Open now</th>
                <th className="p-3 text-right font-semibold">Guests</th>
                <th className="p-3 text-right font-semibold">Billed</th>
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => (
                <tr key={r.id ?? "none"} className="border-b last:border-0">
                  <td className="p-3 font-medium">
                    {r.name}
                    {!r.active && <span className="ml-2 text-xs text-muted-foreground">(switched off)</span>}
                  </td>
                  <td className="p-3 text-right">{r.tables}</td>
                  <td className="p-3 text-right">{r.open}</td>
                  <td className="p-3 text-right">{r.guests}</td>
                  <td className="p-3 text-right font-semibold">{formatINR(r.sales)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-muted/40 font-semibold">
                <td className="p-3" colSpan={4}>
                  Total
                </td>
                <td className="p-3 text-right">{formatINR(total)}</td>
              </tr>
            </tfoot>
          </table>
        </Card>
      )}
    </div>
  );
}
