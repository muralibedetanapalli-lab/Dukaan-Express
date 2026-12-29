import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { BillingSettingsClient } from "./settings-client";

export const metadata = { title: "Printer & settings" };
export const dynamic = "force-dynamic";

export default async function BillingSettingsPage() {
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user);
  return (
    <BillingSettingsClient
      owner={user.role === "SHOP_OWNER"}
      settings={{
        billingStyle: shop.billingStyle,
        tokensEnabled: shop.tokensEnabled,
        kitchen: shop.moduleKitchen,
        kotOnBill: shop.kotOnBill,
        receiptFooter: shop.receiptFooter ?? "",
        nonGst: shop.nonGst,
        billUpiId: shop.billUpiId ?? "",
        logoUrl: shop.logoUrl,
        shopName: shop.name,
        // Billing from a stock list needs the Inventory module (billing-only shops).
        productsLocked: shop.mode === "BILLING" && !shop.moduleInventory,
      }}
    />
  );
}
