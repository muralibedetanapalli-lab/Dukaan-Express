import { notFound } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingScope } from "@/server/services/branches";
import { khataStatement } from "@/server/services/khata";
import { KhataCustomerClient } from "../khata-client";

export const metadata = { title: "Khata statement" };
export const dynamic = "force-dynamic";

export default async function KhataCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = (await getSessionUser())!;
  const { shop } = await billingScope(user);
  const s = await khataStatement(user, id).catch(() => null);
  if (!s) notFound();
  return <KhataCustomerClient owner={user.role === "SHOP_OWNER"} shop={{ name: shop.name, upiId: shop.billUpiId }} {...s} />;
}
