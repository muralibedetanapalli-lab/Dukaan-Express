import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { listBranches } from "@/server/services/branches";
import { PageHeader } from "@/components/shared/misc";
import { BranchesClient } from "./branches-client";

export const metadata = { title: "Branches" };
export const dynamic = "force-dynamic";

export default async function BranchesPage() {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const shop = await billingShopFor(user).catch(() => null);
  if (!shop || shop.mode !== "BILLING") redirect("/shop");
  const data = await listBranches(user);
  return (
    <div>
      <PageHeader
        title="Branches"
        description="Each branch has its own stock, counter, bills, cashiers and day close. Your menu and stock categories are shared. Move stock between branches with transfers."
      />
      <BranchesClient {...data} maxOutlets={shop.maxOutlets} />
    </div>
  );
}
