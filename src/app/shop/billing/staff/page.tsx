import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { listCashiers } from "@/server/services/billing";
import { StaffClient } from "./staff-client";

export const metadata = { title: "Cashiers" };
export const dynamic = "force-dynamic";

export default async function StaffPage() {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const cashiers = await listCashiers(user);
  return <StaffClient cashiers={cashiers.map((c) => ({ ...c, lastLoginAt: c.lastLoginAt?.toISOString() ?? null }))} />;
}
