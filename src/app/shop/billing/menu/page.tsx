import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { menuItems } from "@/server/services/stock";
import { MenuClient } from "./menu-client";

export const metadata = { title: "Menu" };
export const dynamic = "force-dynamic";

export default async function MenuPage() {
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user);
  // Only billing-only restaurants have their own menu; others bill from their product list.
  if (user.role !== "SHOP_OWNER" || shop.mode !== "BILLING" || shop.billingStyle !== "MENU") redirect("/shop/billing");
  const items = await menuItems(shop.id);
  return <MenuClient items={items.map((m) => ({ id: m.id, name: m.name, price: m.price, category: m.category, available: m.available }))} />;
}
