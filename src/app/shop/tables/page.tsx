import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { tableFloor } from "@/server/services/restaurant";
import { canWait, staffHome } from "@/server/services/staff-access";
import { LOCKED_COPY, LockedModule } from "../locked-module";
import { TablesClient } from "./tables-client";

export const metadata = { title: "Tables" };
export const dynamic = "force-dynamic";

export default async function TablesPage() {
  const user = (await getSessionUser())!;
  if (!canWait(user)) redirect(staffHome(user));
  const shop = await billingShopFor(user);
  if (!shop.moduleTables) return <LockedModule {...LOCKED_COPY.tables} />;
  return <TablesClient initial={await tableFloor(user)} />;
}
