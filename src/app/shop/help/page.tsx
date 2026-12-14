import { getSessionUser } from "@/server/auth/session";
import { KbIndex } from "@/components/kb/kb-pages";

export const metadata = { title: "Knowledge base" };

export default async function ShopHelpPage() {
  const user = (await getSessionUser())!;
  return <KbIndex who={user.role === "SHOP_OWNER" ? "owner" : "staff"} base="/shop/help" />;
}
