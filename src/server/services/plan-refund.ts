import "server-only";
import { db } from "@/server/db";
import { AppError, badRequest, conflict, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { ShopPlan } from "@/generated/prisma/client";
import { createCashfreeRefund, fetchCashfreeRefund, isCashfreeLive } from "@/server/integrations/cashfree";
import { pushToErp } from "@/server/integrations/erp-push";
import { formatINR } from "@/lib/money";
import { planLabel } from "@/lib/plans";
import { audit } from "./audit";
import { activeShopFor } from "./inventory";
import { notifyAdmins, notifyShop } from "./notification";
import { oneYearFrom, planSettings } from "./plan";
import { cancelRewardForRefund } from "./referral";

/**
 * Money-back guarantee on an owner's first paid plan (the window is fixed on the purchase when it's paid).
 * The owner asks, the admin approves or refuses, Cashfree returns the full amount including GST. Only when the money
 * has gone back does the plan end, the referrer lose the reward for it, and Veloft One get the credit note.
 */

const isMock = (gatewayOrderId: string) => gatewayOrderId.startsWith("MOCK_");

export async function requestPlanRefund(user: SessionUser, purchaseId: string, reason: string) {
  if (user.role !== "SHOP_OWNER") throw new AppError(403, "FORBIDDEN", "Only the shop owner can ask for a refund");
  const { shop } = await activeShopFor(user);
  const p = await db.planPurchase.findFirst({ where: { id: purchaseId, shopId: shop.id, status: "PAID" }, include: { refund: { select: { id: true } } } });
  if (!p) throw notFound("Payment");
  if (p.refund || p.refundedAt) throw conflict("You already asked for a refund of this payment");
  if (!p.refundableUntil) throw badRequest("The money-back guarantee covers your first paid plan only");
  if (p.refundableUntil < new Date()) throw badRequest("The money-back period for this payment is over");
  const r = await db.planRefund
    .create({ data: { purchaseId: p.id, shopId: shop.id, amount: p.amount, baseAmount: p.baseAmount || p.amount, gstAmount: p.gstAmount, reason, requestedById: user.id } })
    .catch((e: unknown) => {
      if (e && typeof e === "object" && "code" in e && e.code === "P2002") throw conflict("You already asked for a refund of this payment");
      throw e;
    });
  await audit({ id: user.id, role: user.role }, "plan_refund.request", "PlanRefund", r.id, { after: { shop: shop.name, amount: r.amount, reason } });
  await notifyAdmins({ type: "REFUND", title: "Plan refund requested", body: `${shop.name} asks for ${formatINR(r.amount)} back for the ${planLabel(p.plan)} plan: ${reason}`, link: "/admin/plans" }).catch(() => undefined);
  return { id: r.id };
}

/** Send the money back through Cashfree. Also retries a failed refund, or approves one that was refused before. */
export async function approvePlanRefund(actor: SessionUser, id: string) {
  const r = await db.planRefund.findUnique({ where: { id }, include: { purchase: { select: { gatewayOrderId: true } }, shop: { select: { name: true } } } });
  if (!r) throw notFound("Refund request");
  // The same refund id is reused after an unclear error, so Cashfree can't pay it twice.
  const refundId = r.providerRefundId ?? `PLNR_${r.id.slice(-12)}${Date.now().toString(36)}`;
  const taken = await db.planRefund.updateMany({
    where: { id, status: { in: ["REQUESTED", "REJECTED", "FAILED"] }, providerRefundId: r.providerRefundId },
    data: { status: "PROCESSING", providerRefundId: refundId, decidedById: actor.id, decidedAt: new Date(), decisionNote: null, failureReason: null },
  });
  if (taken.count !== 1) throw conflict("This refund is already approved");
  await audit({ id: actor.id, role: actor.role }, "plan_refund.approve", "PlanRefund", id, { after: { shop: r.shop.name, amount: r.amount, refundId } });
  const mock = isMock(r.purchase.gatewayOrderId);
  let sent;
  try {
    if (isCashfreeLive() && mock) throw badRequest("This was a sandbox payment, so there is no money to return");
    sent = await createCashfreeRefund(r.purchase.gatewayOrderId, refundId, r.amount, "Plan money-back guarantee", mock);
  } catch (e) {
    await db.planRefund.updateMany({ where: { id, status: "PROCESSING" }, data: { status: "FAILED", failureReason: (e as Error).message.slice(0, 300) } });
    throw e;
  }
  await db.planRefund.update({ where: { id }, data: { reference: String(sent.cf_refund_id) } });
  if (sent.refund_status === "SUCCESS") await markPlanRefunded(refundId);
  else if (sent.refund_status === "CANCELLED" || sent.refund_status === "REJECTED") {
    await markPlanRefundFailed(refundId, sent.status_description);
    throw new AppError(502, "REFUND_FAILED", sent.status_description ?? "Cashfree refused the refund");
  } else {
    await notifyShop(r.shopId, { type: "REFUND", title: "Refund approved", body: `${formatINR(r.amount)} is on its way to the account you paid from. It usually takes 5 to 7 working days.`, link: "/shop/plan" }).catch(() => undefined);
  }
  return db.planRefund.findUniqueOrThrow({ where: { id }, select: { status: true } });
}

export async function rejectPlanRefund(actor: SessionUser, id: string, reason: string) {
  const done = await db.planRefund.updateMany({ where: { id, status: "REQUESTED" }, data: { status: "REJECTED", decidedById: actor.id, decidedAt: new Date(), decisionNote: reason } });
  if (done.count !== 1) throw conflict("This request is already decided");
  const r = await db.planRefund.findUniqueOrThrow({ where: { id }, select: { shopId: true, status: true } });
  await audit({ id: actor.id, role: actor.role }, "plan_refund.reject", "PlanRefund", id, { after: { reason } });
  await notifyShop(r.shopId, { type: "REFUND", title: "Refund not approved", body: reason, link: "/shop/plan" }).catch(() => undefined);
  return { status: r.status };
}

/** Cashfree confirmed the money went back (reply, webhook or cron). Idempotent. */
export async function markPlanRefunded(refundId: string) {
  const now = new Date();
  const out = await db.$transaction(async (tx) => {
    const done = await tx.planRefund.updateMany({ where: { providerRefundId: refundId, status: { in: ["PROCESSING", "FAILED"] } }, data: { status: "PROCESSED", processedAt: now, failureReason: null } });
    if (done.count !== 1) return null;
    const r = await tx.planRefund.findUniqueOrThrow({ where: { providerRefundId: refundId }, include: { purchase: true, shop: { select: { name: true, plan: true, planValidUntil: true } } } });
    await tx.planPurchase.update({ where: { id: r.purchaseId }, data: { refundedAt: now } });
    let plan: ShopPlan = r.shop.plan;
    let until: Date | null = r.shop.planValidUntil;
    if (plan !== "PAID") {
      // Something else they paid for still counts: an upgrade keeps running, and a renewal starts now instead of next year.
      const other = await tx.planPurchase.findFirst({ where: { shopId: r.shopId, status: "PAID", refundedAt: null, validUntil: { gt: now } }, orderBy: { paidAt: "desc" } });
      if (!other) {
        plan = "FREE";
        until = null;
        await tx.shop.update({ where: { id: r.shopId }, data: { ...planSettings("FREE"), planValidUntil: null } });
      } else if (other.validFrom && other.validFrom > now) {
        until = oneYearFrom(now);
        await tx.planPurchase.update({ where: { id: other.id }, data: { validFrom: now, validUntil: until } });
        await tx.shop.update({ where: { id: r.shopId }, data: { planValidUntil: until } });
      }
    }
    await tx.planRefund.update({ where: { id: r.id }, data: { planAfter: plan, planAfterUntil: until } });
    await tx.planChange.create({ data: { shopId: r.shopId, kind: "REFUNDED", fromPlan: r.shop.plan, toPlan: plan, validUntil: until, byId: r.decidedById } });
    return { r, plan, reward: await cancelRewardForRefund(tx, r.purchaseId) };
  });
  if (!out) return;
  const { r, plan, reward } = out;
  await audit({ id: null, role: "SYSTEM" }, "plan_refund.processed", "PlanRefund", r.id, { after: { amount: r.amount, refundId, plan } });
  await notifyShop(r.shopId, {
    type: "REFUND",
    title: `${formatINR(r.amount)} refunded`,
    body: `We returned your payment for the ${planLabel(r.purchase.plan)} plan to the account you paid from.${plan === "FREE" ? ` ${r.shop.name} is on the Free plan now, and nothing was deleted.` : ""}`,
    link: "/shop/plan",
  }).catch(() => undefined);
  await reward?.notify();
  pushToErp("plan refunded");
}

/** Cashfree refused the refund for good: the admin can try again, with a new refund id. */
export async function markPlanRefundFailed(refundId: string, why?: string | null) {
  const r = await db.planRefund.findUnique({ where: { providerRefundId: refundId }, include: { shop: { select: { name: true } } } });
  if (!r) return;
  const reason = why ?? "Cashfree refused the refund";
  const done = await db.planRefund.updateMany({ where: { id: r.id, status: { in: ["PROCESSING", "FAILED"] }, providerRefundId: refundId }, data: { status: "FAILED", providerRefundId: null, failureReason: reason.slice(0, 300) } });
  if (done.count !== 1) return;
  await notifyAdmins({ type: "REFUND", title: "Plan refund failed", body: `${formatINR(r.amount)} for ${r.shop.name}: ${reason}`, link: "/admin/plans" }).catch(() => undefined);
}

/** Cron: refunds whose webhook was missed. */
export async function reconcilePlanRefunds() {
  if (!isCashfreeLive()) return 0;
  const rows = await db.planRefund.findMany({
    where: { status: { in: ["PROCESSING", "FAILED"] }, providerRefundId: { not: null }, decidedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    include: { purchase: { select: { gatewayOrderId: true } } },
    take: 50,
  });
  let settled = 0;
  for (const r of rows) {
    if (isMock(r.purchase.gatewayOrderId)) continue;
    try {
      const cf = await fetchCashfreeRefund(r.purchase.gatewayOrderId, r.providerRefundId!);
      if (cf.refund_status === "SUCCESS") await markPlanRefunded(r.providerRefundId!);
      else if (cf.refund_status === "CANCELLED" || cf.refund_status === "REJECTED") await markPlanRefundFailed(r.providerRefundId!, cf.status_description);
      else continue;
      settled++;
    } catch (e) {
      console.warn("[plan] refund check failed", r.id, e);
    }
  }
  return settled;
}

/** Admin screen: refund requests, recent plan changes and shops on trial. */
export async function plansAdmin() {
  const [refunds, changes, trials] = await Promise.all([
    db.planRefund.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { shop: { select: { id: true, name: true, contactPhone: true } }, purchase: { select: { plan: true, paidAt: true, refundableUntil: true, referralReward: { select: { amount: true, status: true } } } } },
    }),
    db.planChange.findMany({ orderBy: { createdAt: "desc" }, take: 100, include: { shop: { select: { id: true, name: true } } } }),
    db.shop.findMany({ where: { plan: { in: ["STANDARD", "PRO"] }, trialEndsAt: { gt: new Date() }, deletedAt: null }, orderBy: { trialEndsAt: "asc" }, take: 200, select: { id: true, name: true, contactPhone: true, plan: true, planValidUntil: true, trialStartedAt: true, trialEndsAt: true } }),
  ]);
  return { refunds, changes, trials };
}
