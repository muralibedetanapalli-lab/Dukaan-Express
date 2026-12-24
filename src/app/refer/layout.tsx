import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { ReferChrome } from "./refer-chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Refer & Earn" };

export default async function ReferLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user || !["REFERRER", "SHOP_OWNER", "DEALER"].includes(user.role)) redirect("/login/staff?next=/refer");
  return (
    <ReferChrome name={user.name ?? "Referrer"} back={user.role === "SHOP_OWNER" ? { href: "/shop", label: "Back to my shop" } : user.role === "DEALER" ? { href: "/dealer", label: "Back to Channel Partner home" } : null}>
      {children}
    </ReferChrome>
  );
}
