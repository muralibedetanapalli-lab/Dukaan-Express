import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { listCashiers } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";
import { StaffClient } from "./staff-client";

export const metadata = { title: "Staff logins" };
export const dynamic = "force-dynamic";

export default async function StaffPage() {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const [cashiers, { shop, branch, branches }] = await Promise.all([listCashiers(user), billingScope(user)]);
  return (
    <StaffClient
      cashiers={cashiers.map((c) => ({ ...c, lastLoginAt: c.lastLoginAt?.toISOString() ?? null }))}
      branches={branches.length > 1 ? branches.map((b) => ({ key: b.key, name: b.name })) : []}
      current={branch.key}
      inventory={shop.moduleInventory}
      waiters={shop.moduleWaiters}
      kitchen={shop.moduleKitchen}
      maxStaff={shop.maxStaff}
    />
  );
}
