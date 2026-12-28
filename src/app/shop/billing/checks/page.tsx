import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { BILL_EVENTS } from "@/lib/bill-checks";
import { canManage } from "@/server/services/staff-access";
import { billChecks } from "@/server/services/bill-control";
import { istDate, istDaysAgo } from "@/server/services/billing";
import { ReportRange } from "../reports/report-range";
import { ChecksClient } from "./checks-client";

export const metadata = { title: "Bill checks" };
export const dynamic = "force-dynamic";

const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export default async function ChecksPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; branch?: string; staff?: string; type?: string; show?: string }> }) {
  const sp = await searchParams;
  const user = (await getSessionUser())!;
  if (!canManage(user)) redirect("/shop/billing");
  const to = isDay(sp.to) ? sp.to! : istDate();
  const from = isDay(sp.from) && sp.from! <= to ? sp.from! : isDay(sp.from) ? to : istDaysAgo(6);
  const all = sp.branch === "all";
  const filter = { staff: sp.staff?.slice(0, 40) || "", type: sp.type && sp.type in BILL_EVENTS ? sp.type : "", flagged: sp.show === "check" };
  const data = await billChecks(user, { from, to, allBranches: all, staffId: filter.staff || undefined, type: filter.type || undefined, onlyFlagged: filter.flagged });
  return (
    <div className="space-y-4">
      <ReportRange
        from={from}
        to={to}
        today={istDate()}
        presets={{ week: istDaysAgo(6), month: `${istDate().slice(0, 8)}01`, d30: istDaysAgo(29) }}
        branches={data.multi ? { current: data.branch, all } : null}
      />
      <ChecksClient data={data} all={all} filter={filter} />
    </div>
  );
}
