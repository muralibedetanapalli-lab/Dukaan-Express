import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { ReferChrome } from "./refer-chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Refer & Earn" };

export default async function ReferLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user || (user.role !== "REFERRER" && user.role !== "SHOP_OWNER")) redirect("/login/staff?next=/refer");
  return (
    <ReferChrome name={user.name ?? "Referrer"} shopOwner={user.role === "SHOP_OWNER"}>
      {children}
    </ReferChrome>
  );
}
