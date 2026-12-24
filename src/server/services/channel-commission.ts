import "server-only";
import { db } from "@/server/db";
import type { Prisma } from "@/generated/prisma/client";
import type { SessionUser } from "@/server/auth/session";
import { conflict, forbidden, notFound } from "@/server/errors";
import { zChannelDetails } from "@/lib/referral";
import { applyBps, formatINR } from "@/lib/money";
import { audit } from "./audit";
import { notifyUsers } from "./notification";

/**
 * Regional Channel Partner commission on Dukaan Express orders.
 * - A Channel Partner has a dealer login (Dealer.channelPartnerId) and, like a dealer, earns a flat share of our own
 *   commission on each customer order their shops deliver (Commission.dealerAmount, fixed on delivery).
 * - Unlike a dealer they earn nothing before the agreement starts, after it is ended, on their own shop, or on
 *   shop-to-shop bulk orders; refunds are taken back (ChannelReversal) from the next payout; and TDS is deducted.
 * - Category-wise rates are planned but on hold.
 */

type Tx = Prisma.TransactionClient;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** What the shop's dealer or Channel Partner earns on an order being delivered now. */
export async function dealerShare(tx: Tx, dealer: { commissionShareBps: number; channelPartnerId: string | null }, shopId: string, commissionAmount: number) {
  const share = applyBps(commissionAmount, dealer.commissionShareBps);
  if (!dealer.channelPartnerId) return share;
  const app = await tx.channelApplication.findFirst({ where: { partnerId: dealer.channelPartnerId, status: "ACTIVE" }, select: { details: true, partner: { select: { userId: true } } } });
  const details = app && zChannelDetails.safeParse(app.details);
  if (!details?.success || details.data.startDate > istToday()) return 0;
  const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { owner: { select: { userId: true } } } });
  return shop?.owner?.userId === app!.partner.userId ? 0 : share;
}

/** Ended partners keep their login to see and withdraw what they earned, but can't add shops or riders. */
export async function assertChannelActive(dealerId: string) {
  const d = await db.dealer.findUnique({ where: { id: dealerId }, select: { channelPartner: { select: { channelApplications: { where: { status: "ACTIVE" }, select: { id: true } } } } } });
  if (d?.channelPartner && !d.channelPartner.channelApplications.length) throw forbidden("Your Channel Partner appointment has ended");
}

/** Take back the refunded share of the commission. Runs when a refund completes, and from the cron for any it missed. */
export async function reverseRefunded(orderId?: string) {
  const refunds = await db.refund.findMany({
    where: { orderId, status: "PROCESSED", channelReversal: { is: null }, order: { commission: { is: { dealerAmount: { gt: 0 }, dealer: { is: { channelPartnerId: { not: null } } } } } } },
    select: { id: true, amount: true, createdAt: true, order: { select: { total: true, orderNumber: true, commission: { select: { id: true, createdAt: true } } } } },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  for (const r of refunds) {
    const c = r.order.commission!;
    // Refunds from before delivery (an item removed) are already out of the order's amounts.
    const before = r.createdAt < c.createdAt;
    await takeBack(c.id, (earned) => (before ? 0 : Math.round((earned * r.amount) / Math.max(1, r.order.total))), `Refund on order ${r.order.orderNumber}`, { refundId: r.id });
  }
  return refunds.length;
}

async function takeBack(commissionId: string, share: (earned: number) => number, reason: string, by: { refundId?: string; actorId?: string }) {
  const made = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Commission" WHERE id = ${commissionId} FOR UPDATE`;
    if (by.refundId && (await tx.channelReversal.findUnique({ where: { refundId: by.refundId }, select: { id: true } }))) return null;
    const c = await tx.commission.findUniqueOrThrow({ where: { id: commissionId }, select: { dealerAmount: true, dealer: { select: { userId: true } }, reversals: { select: { amount: true } } } });
    const left = c.dealerAmount - c.reversals.reduce((s, r) => s + r.amount, 0);
    const amount = Math.max(0, Math.min(left, share(c.dealerAmount)));
    // For a refund, a zero row marks it as handled.
    if (!amount && !by.refundId) return null;
    await tx.channelReversal.create({ data: { commissionId, refundId: by.refundId ?? null, amount, reason, createdById: by.actorId ?? null } });
    return amount ? { amount, userId: c.dealer?.userId } : null;
  });
  if (made?.userId) await notifyUsers([made.userId], { type: "PAYOUT", title: "Commission taken back", body: `${formatINR(made.amount)}: ${reason}`, link: "/dealer/earnings" }).catch(() => undefined);
  return made;
}

/** Admin: a delivered order that shouldn't earn (fraud, test, excluded). */
export async function excludeOrder(actor: SessionUser, commissionId: string, reason: string) {
  const c = await db.commission.findFirst({ where: { id: commissionId, dealer: { is: { channelPartnerId: { not: null } } } }, select: { id: true } });
  if (!c) throw notFound("Commission");
  const made = await takeBack(commissionId, (earned) => earned, reason, { actorId: actor.id });
  if (!made) throw conflict("Nothing is left to take back on this order");
  await audit({ id: actor.id, role: actor.role }, "channel.exclude_order", "Commission", commissionId, { after: { amount: made.amount, reason } });
  return { ok: true };
}
