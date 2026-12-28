import { redirect } from "next/navigation";
import { planLabel } from "@/lib/plans";
import { Store } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { activeShopFor } from "@/server/services/inventory";
import { AppError } from "@/server/errors";
import { EmptyState } from "@/components/shared/misc";
import { ShopChrome } from "./shop-chrome";
import { agreementBlocks } from "@/lib/agreement-gate";
import { AgreementPending } from "./agreement-pending";
import { db } from "@/server/db";
import { currentBranch } from "@/server/services/branches";
import Link from "next/link";
import { TimeLeft } from "@/components/shared/time-left";
import { onTrial } from "@/server/services/plan";
import { partnerOf, referralOpen } from "@/server/services/referral";

export const dynamic = "force-dynamic";

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user || (user.role !== "SHOP_OWNER" && user.role !== "CASHIER")) redirect("/login/staff?next=/shop");

  // Billing-only shops can have branches: the one being worked at, and the list to switch between.
  const branchFor = async (shop: { id: string; mode: string; mainBranchName: string }) => {
    if (shop.mode !== "BILLING") return null;
    const { branch, branches } = await currentBranch(user, shop);
    return { current: branch.key, name: branch.name, list: branches.map((b) => ({ key: b.key, name: b.name })) };
  };

  // Cashiers only bill, for the one shop they belong to.
  if (user.role === "CASHIER") {
    const shop = user.cashierShopId ? await db.shop.findFirst({ where: { id: user.cashierShopId, deletedAt: null } }) : null;
    if (!shop) {
      return (
        <div className="p-6">
          <EmptyState icon={Store} title="Shop not found" description="Your cashier account isn't linked to a shop any more. Ask the shop owner." />
        </div>
      );
    }
    return (
      <ShopChrome
        cashier
        staff={{ bill: user.staffCanBill, stock: user.staffCanStock, wait: user.staffCanWait, kitchen: user.staffCanKitchen, manage: user.staffCanManage }}
        shop={{
          id: shop.id,
          name: shop.name,
          acceptingOrders: shop.acceptingOrders,
          isActive: shop.isActive,
          approvalStatus: shop.approvalStatus,
          agreementSigned: true,
          mode: shop.mode,
          ownMenu: shop.mode === "BILLING" && shop.billingStyle === "MENU",
        }}
        shops={[]}
        ownerName={user.name ?? "Cashier"}
        plan={{ free: shop.plan === "FREE", inventory: shop.moduleInventory, accounts: shop.moduleAccounts, tables: shop.moduleTables, kitchen: shop.moduleKitchen, waiters: shop.moduleWaiters, shifts: shop.cashShifts }}
        branch={await branchFor(shop)}
      >
        {children}
      </ShopChrome>
    );
  }

  let ctx;
  try {
    ctx = await activeShopFor(user);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) {
      return (
        <div className="p-6">
          <EmptyState
            icon={Store}
            title="No shop assigned yet"
            description="Your account is active, but the administrator hasn't assigned a shop to you. Please contact support."
          />
        </div>
      );
    }
    throw e;
  }
  const { shop, shops } = ctx;
  // The owner signs their agreement first. Billing-only shops set up before agreements existed for them have none, and carry on.
  const open = shop.agreementAcceptedAt
    ? null
    : await db.shopAgreement.findFirst({ where: { shopId: shop.id, status: { in: ["DRAFT", "PENDING"] } }, orderBy: { createdAt: "desc" }, select: { sentTo: true, status: true } });
  const sent = open ? await db.shopAgreement.findFirst({ where: { shopId: shop.id, status: "PENDING" }, select: { sentTo: true } }) : null;
  const needsAgreement = agreementBlocks(shop, !!open);
  return (
    <ShopChrome
      shop={{
        id: shop.id,
        name: shop.name,
        acceptingOrders: shop.acceptingOrders,
        isActive: shop.isActive,
        approvalStatus: shop.approvalStatus,
        agreementSigned: !!shop.agreementAcceptedAt,
        mode: shop.mode,
        ownMenu: shop.mode === "BILLING" && shop.billingStyle === "MENU",
      }}
      shops={shops.map((s) => ({ id: s.id, name: s.name }))}
      ownerName={user.name ?? "Owner"}
      plan={{
        free: shop.plan === "FREE",
        inventory: shop.moduleInventory,
        accounts: shop.moduleAccounts,
        tables: shop.moduleTables,
        kitchen: shop.moduleKitchen,
        waiters: shop.moduleWaiters,
        shifts: shop.cashShifts,
        name: shop.plan === "PAID" ? undefined : planLabel(shop.plan),
      }}
      branch={await branchFor(shop)}
      refer={(await referralOpen()) || !!(await partnerOf(user.id))}
    >
      {onTrial(shop) && shop.trialEndsAt! > new Date() && (
        <Link href="/shop/plan" className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-primary/30 bg-secondary px-4 py-2.5 text-sm print:hidden">
          <span>
            <b>{planLabel(shop.plan)} free trial</b> · <TimeLeft until={shop.trialEndsAt!.toISOString()} now={new Date().toISOString()} />
          </span>
          <span className="font-semibold text-primary">Switch or buy a plan</span>
        </Link>
      )}
      {needsAgreement ? <AgreementPending shopId={shop.id} shopName={shop.name} sentTo={sent?.sentTo ?? null} /> : children}
    </ShopChrome>
  );
}
