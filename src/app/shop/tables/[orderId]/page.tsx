import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { getOrder } from "@/server/services/restaurant";
import { canWait, staffHome } from "@/server/services/staff-access";
import { AppError } from "@/server/errors";
import { LOCKED_COPY, LockedModule } from "../../locked-module";
import { OrderClient } from "./order-client";

export const metadata = { title: "Table order" };
export const dynamic = "force-dynamic";

export default async function TableOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const user = (await getSessionUser())!;
  if (!canWait(user)) redirect(staffHome(user));
  const shop = await billingShopFor(user);
  if (!shop.moduleTables) return <LockedModule {...LOCKED_COPY.tables} />;
  let data;
  try {
    data = await getOrder(user, orderId);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
  // A billed or cancelled order has nothing left to do here.
  if (data.order.status !== "OPEN") redirect("/shop/tables");
  return <OrderClient initial={data} />;
}
