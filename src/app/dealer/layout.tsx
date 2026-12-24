import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { DealerChrome } from "./dealer-chrome";

export const dynamic = "force-dynamic";

export default async function DealerLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user || user.role !== "DEALER" || !user.dealerId) redirect("/login/staff?next=/dealer");
  const [regions, pendingShops, pendingRiders, ridersToVerify, dealer, partner] = await Promise.all([
    db.serviceArea.findMany({ where: { dealerId: user.dealerId }, orderBy: { city: "asc" }, select: { city: true } }),
    db.shopSettlement.count({ where: { status: "DEALER_REVIEW", shop: { dealerId: user.dealerId } } }),
    db.riderWithdrawal.count({ where: { status: "DEALER_REVIEW", rider: { dealerId: user.dealerId } } }),
    db.rider.count({ where: { kycStatus: "PENDING", dealerId: user.dealerId } }),
    db.dealer.findUniqueOrThrow({ where: { id: user.dealerId }, select: { channelPartnerId: true } }),
    db.referralPartner.findUnique({ where: { userId: user.id }, select: { id: true } }),
  ]);
  return (
    <DealerChrome name={user.name ?? "Dealer"} regions={regions.map((r) => r.city)} pending={pendingShops + pendingRiders}
      ridersToVerify={ridersToVerify} channel={dealer.channelPartnerId !== null} refer={partner !== null}>
      {children}
    </DealerChrome>
  );
}
