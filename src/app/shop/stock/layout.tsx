import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { LOCKED_COPY, LockedModule } from "../locked-module";

export const dynamic = "force-dynamic";

/** Inventory (and stock transfers) is a paid module. */
export default async function StockLayout({ children }: { children: React.ReactNode }) {
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user).catch(() => null);
  if (shop && !shop.moduleInventory) return <LockedModule {...LOCKED_COPY.inventory} />;
  return children;
}
