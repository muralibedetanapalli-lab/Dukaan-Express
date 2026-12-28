import { getSessionUser } from "@/server/auth/session";
import { daySummary, istDate } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";
import { redirect } from "next/navigation";
import { listShifts, shiftsOfDay } from "@/server/services/shifts";
import { canManage } from "@/server/services/staff-access";
import { DayClient } from "./day-client";

export const metadata = { title: "Close day" };
export const dynamic = "force-dynamic";

export default async function DayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams;
  const user = (await getSessionUser())!;
  const { shop, branch, branches } = await billingScope(user);
  // With shifts on, a cashier counts their own drawer instead.
  if (shop.cashShifts && !canManage(user)) redirect("/shop/billing/shift");
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : istDate();
  const [s, shifts, drawers] = await Promise.all([daySummary(shop.id, date, branch.id), shop.cashShifts ? listShifts(user, { from: date, to: date, branchId: branch.id }) : null, shop.cashShifts ? shiftsOfDay(shop.id, branch.id, date) : null]);
  return (
    <DayClient
      shopId={shop.id}
      branchName={branches.length > 1 ? branch.name : null}
      today={istDate()}
      shifts={shifts}
      drawers={drawers}
      s={{
        ...s,
        closed: s.closed
          ? {
              countedCash: s.closed.countedCash,
              expectedCash: s.closed.expectedCash,
              sales: s.closed.sales,
              closedAt: s.closed.closedAt.toISOString(),
              note: s.closed.note,
            }
          : null,
      }}
    />
  );
}
