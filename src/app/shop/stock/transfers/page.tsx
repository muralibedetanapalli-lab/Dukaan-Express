import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { billingShopFor } from "@/server/services/billing";
import { listTransfers } from "@/server/services/branches";
import { PageHeader } from "@/components/shared/misc";
import { canStock } from "@/server/services/staff-access";
import { TransfersClient } from "./transfers-client";

export const metadata = { title: "Stock transfers" };
export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user).catch(() => null);
  if (!shop || shop.mode !== "BILLING") redirect("/shop");
  const { branch, branches, transfers } = await listTransfers(user);
  const owner = user.role === "SHOP_OWNER";
  const canSend = canStock(user);
  // What this branch can send: its items that have stock.
  const items = canSend
    ? await db.stockItem.findMany({
        where: { shopId: shop.id, branchId: branch.id, deletedAt: null, quantity: { gt: 0 } },
        include: { category: { select: { name: true } } },
        orderBy: { name: "asc" },
      })
    : [];
  return (
    <div>
      <PageHeader
        title="Stock transfers"
        description={`Stock sent between branches. Stock leaves the sending branch when it's sent and is added at ${branch.name} when you receive it.`}
        back={canSend ? { href: "/shop/stock", label: "Inventory" } : undefined}
      />
      <TransfersClient
        owner={owner}
        canSend={canSend}
        branch={{ key: branch.key, name: branch.name }}
        others={branches.filter((b) => b.key !== branch.key).map((b) => ({ key: b.key, name: b.name }))}
        items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, quantity: i.quantity, category: i.category.name, kind: i.kind, sellPrice: i.sellPrice }))}
        transfers={transfers}
      />
    </div>
  );
}
