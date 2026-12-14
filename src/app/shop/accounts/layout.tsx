import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { PageHeader } from "@/components/shared/misc";
import { AccountsTabs } from "./accounts-tabs";
import { LOCKED_COPY, LockedModule } from "../locked-module";

export const dynamic = "force-dynamic";

/** Accounts: profit & loss (counter sales − expenses) and the expenses themselves. Shop owners of billing shops. */
export default async function AccountsLayout({ children }: { children: React.ReactNode }) {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const shop = await billingShopFor(user).catch(() => null);
  if (!shop) redirect("/shop");
  if (!shop.moduleAccounts) return <LockedModule {...LOCKED_COPY.accounts} />;
  return (
    <div className="space-y-3">
      <PageHeader title="Accounts" description="Sales from billing, expenses (including stock purchases) and your profit." />
      <AccountsTabs />
      {children}
    </div>
  );
}
