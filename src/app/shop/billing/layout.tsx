import { redirect } from "next/navigation";
import { Receipt } from "lucide-react";
import { canBill, staffHome } from "@/server/services/staff-access";
import { getSessionUser } from "@/server/auth/session";
import { billingShopFor } from "@/server/services/billing";
import { branchesOf } from "@/server/services/branches";
import { AppError } from "@/server/errors";
import { EmptyState } from "@/components/shared/misc";
import { BillingTabs } from "./billing-tabs";

export const dynamic = "force-dynamic";

export default async function BillingLayout({ children }: { children: React.ReactNode }) {
  const user = (await getSessionUser())!;
  // Store, waiter and kitchen logins without billing start on their own screen.
  if (!canBill(user)) redirect(staffHome(user));
  let shop;
  try {
    shop = await billingShopFor(user);
  } catch (e) {
    if (e instanceof AppError && (e.status === 403 || e.status === 404)) {
      return (
        <EmptyState
          icon={Receipt}
          title="Billing isn't switched on"
          description="This shop is set up for online orders only. Ask your dealer or the Dukaan Express team to switch it to 'Online + billing' to bill customers at the counter."
        />
      );
    }
    throw e;
  }
  return (
    <div className="space-y-3">
      <BillingTabs
        owner={user.role === "SHOP_OWNER"}
        ownMenu={shop.mode === "BILLING" && shop.billingStyle === "MENU"}
        transfers={(await branchesOf(shop)).length > 1 && shop.moduleInventory && !(user.role === "CASHIER" && user.staffCanStock)}
        accounts={shop.moduleAccounts}
        manager={user.role === "CASHIER" && user.staffCanManage}
        shifts={shop.cashShifts}
      />
      {children}
    </div>
  );
}
