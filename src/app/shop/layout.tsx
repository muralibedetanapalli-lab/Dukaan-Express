import { redirect } from "next/navigation";
import { Store } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { activeShopFor } from "@/server/services/inventory";
import { AppError } from "@/server/errors";
import { EmptyState } from "@/components/shared/misc";
import { ShopChrome } from "./shop-chrome";
import { AgreementPending } from "./agreement-pending";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user || (user.role !== "SHOP_OWNER" && user.role !== "CASHIER")) redirect("/login/staff?next=/shop");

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
  const needsAgreement = !shop.agreementAcceptedAt && (shop.mode !== "BILLING" || !!open);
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
    >
      {needsAgreement ? <AgreementPending shopId={shop.id} shopName={shop.name} sentTo={sent?.sentTo ?? null} /> : children}
    </ShopChrome>
  );
}
