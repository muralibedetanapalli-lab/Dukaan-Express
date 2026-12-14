import { getSessionUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { EXPENSE_CATEGORIES, istDate, istDaysAgo } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";
import { LOCKED_COPY, LockedModule } from "../../locked-module";
import { ExpensesClient } from "./expenses-client";

export const metadata = { title: "Expenses" };
export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  const user = (await getSessionUser())!;
  const { shop, branchId } = await billingScope(user);
  if (!shop.moduleAccounts) return <LockedModule {...LOCKED_COPY.accounts} />;
  const since = istDaysAgo(30);
  const rows = await db.shopExpense.findMany({
    where: { shopId: shop.id, branchId, deletedAt: null, date: { gte: since } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 300,
  });
  return (
    <ExpensesClient
      today={istDate()}
      owner={user.role === "SHOP_OWNER"}
      categories={[...EXPENSE_CATEGORIES]}
      rows={rows.map((r) => ({ id: r.id, date: r.date, category: r.category, amount: r.amount, paymentMode: r.paymentMode, note: r.note }))}
    />
  );
}
