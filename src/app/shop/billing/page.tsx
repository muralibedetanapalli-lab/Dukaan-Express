import { getSessionUser } from "@/server/auth/session";
import { billingContext } from "@/server/services/billing";
import { orderForBill } from "@/server/services/restaurant";
import { AppError } from "@/server/errors";
import { Pos } from "./pos";

export const metadata = { title: "Billing" };
export const dynamic = "force-dynamic";

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const user = (await getSessionUser())!;
  const { order } = await searchParams;
  const ctx = await billingContext(user);
  // "Bill T4" from a table: start the bill with that table's order.
  let tableOrder = null;
  let tableError: string | null = null;
  if (order) {
    try {
      tableOrder = await orderForBill(user, order);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      tableError = e.message;
    }
  }
  return <Pos initial={ctx} tableOrder={tableOrder} tableError={tableError} />;
}
