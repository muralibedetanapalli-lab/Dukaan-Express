import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeftRight, MapPin } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { stockOverview, STOCK_UNITS } from "@/server/services/stock";
import { canStock } from "@/server/services/staff-access";
import { PageHeader } from "@/components/shared/misc";
import { Button } from "@/components/ui/button";
import { StockClient } from "./stock-client";

export const metadata = { title: "Inventory" };
export const dynamic = "force-dynamic";

export default async function StockPage() {
  const user = (await getSessionUser())!;
  // Counter logins only receive transfers; the rest of Inventory is for the owner and kitchen / store logins.
  if (!canStock(user)) redirect("/shop/stock/transfers");
  const shop = await billingShopFor(user).catch(() => null);
  // Shops that also sell online keep one shared product list (with stock) in the regular Inventory.
  if (!shop || shop.mode !== "BILLING") redirect("/shop/inventory");
  const { categories, branch, branches, incoming } = await stockOverview(user);
  const multi = branches.length > 1;
  return (
    <div>
      <PageHeader
        title="Inventory"
        description={
          shop.billingStyle === "MENU"
            ? "Your stock of ingredients and supplies, by category. Separate from the menu you sell."
            : "Your stock, by category. Items with a selling price can be billed, and billing takes them off stock."
        }
        actions={
          multi ? (
            <Button asChild variant={incoming ? "default" : "outline"}>
              <Link href="/shop/stock/transfers">
                <ArrowLeftRight className="size-4" /> Transfers{incoming ? ` · ${incoming} to receive` : ""}
              </Link>
            </Button>
          ) : undefined
        }
      />
      {multi && (
        <p className="mb-3 flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            Stock at <b className="text-foreground">{branch.name}</b>.{user.role === "SHOP_OWNER" ? " Switch branch in the menu to see another branch." : ""}
          </span>
        </p>
      )}
      <StockClient
        owner={user.role === "SHOP_OWNER"}
        manage={canStock(user)}
        kirana={shop.billingStyle !== "MENU"}
        units={[...STOCK_UNITS]}
        categories={categories.map((c) => ({
          id: c.id,
          name: c.name,
          items: c.items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, quantity: i.quantity, lowStockAt: i.lowStockAt, lastCost: i.lastCost, sellPrice: i.sellPrice, kind: i.kind })),
        }))}
      />
    </div>
  );
}
