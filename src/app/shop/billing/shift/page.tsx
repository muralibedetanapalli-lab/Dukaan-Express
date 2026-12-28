import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingScope } from "@/server/services/branches";
import { myShift } from "@/server/services/shifts";
import { ShiftClient } from "./shift-client";

export const metadata = { title: "Shift" };
export const dynamic = "force-dynamic";

export default async function ShiftPage() {
  const user = (await getSessionUser())!;
  const [data, { shop }] = await Promise.all([myShift(user), billingScope(user)]);
  if (!data.on) redirect("/shop/billing");
  return <ShiftClient data={data} shopId={shop.id} />;
}
