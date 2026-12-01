import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { stockOverview, STOCK_UNITS } from "@/server/services/stock";
import { PageHeader } from "@/components/shared/misc";
import { StockClient } from "./stock-client";

export const metadata = { title: "Inventory" };
export const dynamic = "force-dynamic";

export default async function StockPage() {
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user).catch(() => null);
  // Shops that also sell online keep one shared product list (with stock) in the regular Inventory.
  if (!shop || shop.mode !== "BILLING") redirect("/shop/inventory");
  const { categories } = await stockOverview(user);
  return (
    <div>
      <PageHeader
        title="Inventory"
        description={
          shop.billingStyle === "MENU"
            ? "Your stock of ingredients and supplies, by category. Separate from the menu you sell."
            : "Your stock, by category. Items with a selling price can be billed, and billing takes them off stock."
        }
      />
      <StockClient
        owner={user.role === "SHOP_OWNER"}
        kirana={shop.billingStyle !== "MENU"}
        units={[...STOCK_UNITS]}
        categories={categories.map((c) => ({
          id: c.id,
          name: c.name,
          items: c.items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, quantity: i.quantity, lowStockAt: i.lowStockAt, lastCost: i.lastCost, sellPrice: i.sellPrice })),
        }))}
      />
    </div>
  );
}
