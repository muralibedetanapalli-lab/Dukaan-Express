import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { kitchenBoard } from "@/server/services/restaurant";
import { canKitchen, staffHome } from "@/server/services/staff-access";
import { LOCKED_COPY, LockedModule } from "../locked-module";
import { KitchenClient } from "./kitchen-client";

export const metadata = { title: "Kitchen" };
export const dynamic = "force-dynamic";

export default async function KitchenPage() {
  const user = (await getSessionUser())!;
  if (!canKitchen(user)) redirect(staffHome(user));
  const shop = await billingShopFor(user);
  if (!shop.moduleKitchen) return <LockedModule {...LOCKED_COPY.kitchen} />;
  return <KitchenClient initial={await kitchenBoard(user)} />;
}
