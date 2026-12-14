import { getSessionUser } from "@/server/auth/session";
import { billingScope } from "@/server/services/branches";
import { khataCustomers } from "@/server/services/khata";
import { KhataListClient } from "./khata-client";

export const metadata = { title: "Khata" };
export const dynamic = "force-dynamic";

export default async function KhataPage() {
  const user = (await getSessionUser())!;
  const { shop } = await billingScope(user);
  return <KhataListClient owner={user.role === "SHOP_OWNER"} customers={await khataCustomers(shop.id)} />;
}
