import { getSessionUser } from "@/server/auth/session";
import { billingShopFor, daySummary, istDate } from "@/server/services/billing";
import { DayClient } from "./day-client";

export const metadata = { title: "Close day" };
export const dynamic = "force-dynamic";

export default async function DayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams;
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user);
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : istDate();
  const s = await daySummary(shop.id, date);
  return (
    <DayClient
      shopId={shop.id}
      today={istDate()}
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
