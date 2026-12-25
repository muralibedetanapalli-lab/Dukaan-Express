import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "@/server/db";
import { env, partnerUrl } from "@/server/env";
import { AppError, badRequest, conflict, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { cashfreeEnv, createCashfreeOrder, fetchCashfreeOrder, fetchCashfreePayments, isCashfreeLive, toPaise } from "@/server/integrations/cashfree";
import { formatINR } from "@/lib/money";
import { PLANS, planCharge, planRank, type PlanKey } from "@/lib/plans";
import { pushToErp } from "@/server/integrations/erp-push";
import { audit } from "./audit";
import { activeShopFor } from "./inventory";
import { notifyAdmins, notifyShop } from "./notification";
import { onTrial, oneYearFrom, planSettings } from "./plan";
import { rewardForPurchase } from "./referral";
import { getSettings } from "./settings";
import type { CheckoutOptions, PaymentOutcome } from "./payment";

/**
 * Shops buy a yearly plan (Standard / Pro) on the plan screen and pay through Cashfree.
 * Like bulk orders: the server creates the Cashfree order, the browser opens Checkout, and the result is
 * confirmed with Cashfree (verify call or webhook), never trusted from the browser. Without Cashfree
 * keys an in-app sandbox stands in (gateway ids start with MOCK_).
 * Buying the plan you're on renews it for another year from its end date; buying a higher plan starts a new year today.
 * Before paying, an owner can try Standard or Pro free for a few days, once, and switch between them; the end date stays.
 * Paying during the trial turns the plan on right away and the paid year starts when the trial would have ended.
 */

const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const at = (d: Date) => d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const isMock = (gatewayOrderId: string) => gatewayOrderId.startsWith("MOCK_");

async function ownerShop(user: SessionUser) {
  if (user.role !== "SHOP_OWNER") throw new AppError(403, "FORBIDDEN", "Only the shop owner can change the plan");
  return (await activeShopFor(user)).shop;
}

/** Create (or reuse) the Cashfree order for a plan. `plan` comes from the URL. */
export async function startPlanPayment(user: SessionUser, plan: string): Promise<CheckoutOptions> {
  if (plan !== "STANDARD" && plan !== "PRO") throw badRequest("Choose the Standard or Pro plan");
  const shop = await ownerShop(user);
  if (shop.plan === "PAID") throw conflict("Your shop is on a custom plan. Contact Dukaan Express to change it.");
  // On trial nothing is paid yet, so any plan can be bought.
  const current = shop.planValidUntil && shop.planValidUntil > new Date() && !onTrial(shop) ? shop.plan : "FREE";
  if (planRank(current) > planRank(plan)) throw conflict(`You're on ${PLANS[current as PlanKey].name}, which already includes everything in ${PLANS[plan].name}.`);

  const def = PLANS[plan];
  const charge = planCharge(plan); // price + 18% GST
  const live = isCashfreeLive();
  const settings = await getSettings();
  const options = (gatewayOrderId: string, paymentSessionId: string): CheckoutOptions => ({
    mode: live ? "live" : "sandbox",
    cashfreeMode: cashfreeEnv(),
    paymentSessionId,
    gatewayOrderId,
    amount: charge.total,
    currency: "INR",
    orderNumber: `${def.name} plan, 1 year`,
    name: settings.platform.name,
  });

  // Reuse an open attempt for the same plan (e.g. the owner closed Checkout and tried again).
  const open = await db.planPurchase.findFirst({
    where: { shopId: shop.id, plan, status: { in: ["PENDING", "FAILED"] }, amount: charge.total, createdAt: { gt: new Date(Date.now() - 6 * 3600_000) } },
    orderBy: { createdAt: "desc" },
  });
  if (open && live !== isMock(open.gatewayOrderId)) {
    if (!live) return options(open.gatewayOrderId, "session_MOCK");
    const cf = await fetchCashfreeOrder(open.gatewayOrderId).catch(() => null);
    if (cf?.order_status === "PAID") {
      await syncPlanPayment(open.id);
      throw conflict("This plan is already paid");
    }
    if (cf?.order_status === "ACTIVE") return options(open.gatewayOrderId, cf.payment_session_id);
  }

  const gatewayOrderId = `${live ? "" : "MOCK_"}PLAN_${randomBytes(9).toString("hex")}`;
  const appUrl = env().APP_URL.replace(/\/$/, "");
  const owner = await db.user.findUnique({ where: { id: user.id }, select: { email: true, phone: true, name: true } });
  const cf = await createCashfreeOrder({
    orderId: gatewayOrderId,
    amountPaise: charge.total,
    customer: { id: `shop_${shop.id}`, phone: owner?.phone ?? shop.contactPhone, name: owner?.name ?? shop.name, email: owner?.email ?? null },
    returnUrl: `${partnerUrl()}/shop/plan?payment=return&order=${gatewayOrderId}`,
    notifyUrl: appUrl.startsWith("https://") ? `${appUrl}/api/v1/webhooks/cashfree` : undefined,
    note: `${def.name} plan for ${shop.name} (incl. GST)`,
  });
  await db.planPurchase.create({ data: { shopId: shop.id, plan, amount: charge.total, baseAmount: charge.base, gstAmount: charge.gst, gatewayOrderId, createdById: user.id } });
  return options(gatewayOrderId, cf.payment_session_id);
}

/** Payment confirmed (verify call, webhook or sandbox): switch the plan on. Idempotent. */
export async function markPlanPaid(purchaseId: string, gatewayPaymentId: string) {
  const done = await db.planPurchase.updateMany({
    where: { id: purchaseId, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "PAID", gatewayPaymentId, paidAt: new Date() },
  });
  if (done.count === 0) return;
  const p = await db.planPurchase.findUniqueOrThrow({ where: { id: purchaseId }, include: { shop: { select: { id: true, name: true, plan: true, planValidUntil: true, trialEndsAt: true, ownerId: true } } } });
  const plan = p.plan as PlanKey;
  const now = new Date();
  // Renewing the same plan adds a year to its end date; anything else starts a new year today.
  // Paid during the trial: the year starts when the trial ends, whichever plan was being tried.
  const from = (p.shop.plan === plan || onTrial(p.shop)) && p.shop.planValidUntil && p.shop.planValidUntil > now ? p.shop.planValidUntil : now;
  const validUntil = oneYearFrom(from);
  const { moneyBackEnabled, moneyBackDays } = (await getSettings()).plans;
  const first = (await db.planPurchase.count({ where: { status: "PAID", id: { not: p.id }, shop: p.shop.ownerId ? { ownerId: p.shop.ownerId } : { id: p.shopId } } })) === 0;
  const refundableUntil = moneyBackEnabled && first ? new Date((p.paidAt ?? now).getTime() + moneyBackDays * 86400_000) : null;
  await db.$transaction([
    db.shop.update({ where: { id: p.shopId }, data: { ...planSettings(plan), planValidUntil: validUntil } }),
    db.planPurchase.update({ where: { id: p.id }, data: { validFrom: from, validUntil, refundableUntil } }),
    db.planChange.create({ data: { shopId: p.shopId, kind: "PAID", fromPlan: p.shop.plan, toPlan: plan, validUntil, byId: p.createdById } }),
  ]);
  // Refer & Earn must never get in the way of a paid plan; the maintenance job adds any reward missed here.
  await rewardForPurchase(p.id).catch((e) => console.error("[referral] reward failed", p.id, e));
  const until = day(validUntil);
  await notifyShop(p.shopId, {
    type: "PAYMENT_CONFIRMED",
    title: `${PLANS[plan].name} plan is on`,
    body: `We received ${formatINR(p.amount)}. ${p.shop.name} is on the ${PLANS[plan].name} plan until ${until}.${refundableUntil ? ` Not happy? You can ask for your money back until ${day(refundableUntil)}.` : ""}`,
    link: "/shop/plan",
  }).catch(() => undefined);
  await notifyAdmins({
    type: "SHOP",
    title: "Plan bought",
    body: `${p.shop.name} paid ${formatINR(p.amount)} for the ${PLANS[plan].name} plan (until ${until}).`,
    link: `/admin/shops/${p.shopId}`,
  }).catch(() => undefined);
  await audit({ id: null, role: "SYSTEM" }, "shop.plan_paid", "Shop", p.shopId, { after: { plan, amount: p.amount, validUntil, gatewayPaymentId } });
  // Veloft One books the invoice and the subscription; ask it to sync now rather than at its next scheduled run.
  pushToErp("plan paid");
}

/** Ask Cashfree how the latest attempt ended. */
export async function syncPlanPayment(purchaseId: string): Promise<PaymentOutcome> {
  const p = await db.planPurchase.findUniqueOrThrow({ where: { id: purchaseId } });
  if (p.status === "PAID") return "paid";
  if (isMock(p.gatewayOrderId)) return "pending";
  const cf = await fetchCashfreeOrder(p.gatewayOrderId);
  if (toPaise(cf.order_amount) !== p.amount) throw new AppError(400, "PAYMENT_MISMATCH", "Payment does not match this plan");
  if (cf.order_status === "PAID") {
    const ok = (await fetchCashfreePayments(p.gatewayOrderId)).find((a) => a.payment_status === "SUCCESS");
    await markPlanPaid(p.id, String(ok?.cf_payment_id ?? cf.cf_order_id));
    return "paid";
  }
  const attempts = await fetchCashfreePayments(p.gatewayOrderId);
  if (attempts.some((a) => a.payment_status === "PENDING")) return "pending";
  if (attempts.some((a) => a.payment_status === "FAILED")) {
    await db.planPurchase.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "FAILED" } });
    return "failed";
  }
  return "pending";
}

export async function verifyPlanPayment(user: SessionUser, input: { gatewayOrderId: string; sandboxOutcome?: "success" | "failure" }) {
  const shop = await ownerShop(user);
  const p = await db.planPurchase.findUnique({ where: { gatewayOrderId: input.gatewayOrderId } });
  if (!p || p.shopId !== shop.id) throw notFound("Payment");
  let outcome: PaymentOutcome;
  if (p.status === "PAID") outcome = "paid";
  else if (!isMock(p.gatewayOrderId)) outcome = await syncPlanPayment(p.id);
  else if (!input.sandboxOutcome) outcome = "pending";
  else {
    if (isCashfreeLive()) throw badRequest("Sandbox payments are disabled");
    if (input.sandboxOutcome === "failure") {
      await db.planPurchase.update({ where: { id: p.id }, data: { status: "FAILED" } });
      outcome = "failed";
    } else {
      await markPlanPaid(p.id, `cf_MOCK${randomBytes(6).toString("hex")}`);
      outcome = "paid";
    }
  }
  return { outcome, plan: p.plan };
}

// ───────────────────────────── Free trial ─────────────────────────────

/** Can this shop start a trial? Once per owner, only from Free, and only before their first paid plan. */
export async function trialAvailable(shop: { id: string; plan: string; ownerId: string | null }) {
  if (!(await getSettings()).plans.trialEnabled || shop.plan !== "FREE") return false;
  const mine = shop.ownerId ? { ownerId: shop.ownerId } : { id: shop.id };
  return (await db.shop.count({ where: { ...mine, OR: [{ trialStartedAt: { not: null } }, { planPurchases: { some: { status: "PAID" } } }] } })) === 0;
}

/** Start the free trial on a plan, or switch plans during it. The end date never moves. */
export async function tryPlan(user: SessionUser, plan: string) {
  if (plan !== "STANDARD" && plan !== "PRO") throw badRequest("Choose the Standard or Pro plan");
  const shop = await ownerShop(user);
  const now = new Date();
  const changed = () => conflict("Your plan just changed. Refresh and try again.");
  if (onTrial(shop)) {
    const endsAt = shop.trialEndsAt!;
    if (endsAt <= now) throw conflict("Your free trial has ended");
    if (shop.plan === plan) return { plan, endsAt, switched: false };
    await db.$transaction(async (tx) => {
      const done = await tx.shop.updateMany({ where: { id: shop.id, plan: shop.plan, planValidUntil: endsAt }, data: planSettings(plan) });
      if (done.count !== 1) throw changed();
      await tx.planChange.create({ data: { shopId: shop.id, kind: "TRIAL_SWITCHED", fromPlan: shop.plan, toPlan: plan, validUntil: endsAt, byId: user.id } });
    });
    await audit({ id: user.id, role: user.role }, "shop.trial_switch", "Shop", shop.id, { before: { plan: shop.plan }, after: { plan, trialEndsAt: endsAt } });
    return { plan, endsAt, switched: true };
  }
  if (!(await trialAvailable(shop))) throw conflict(shop.plan === "FREE" ? "The free trial isn't available any more. You can still buy a plan." : "Your shop already has a plan");
  const endsAt = new Date(now.getTime() + (await getSettings()).plans.trialDays * 86400_000);
  await db.$transaction(async (tx) => {
    // One trial per owner, even when two of their shops try at the same moment.
    if (shop.ownerId) {
      await tx.$queryRaw`SELECT id FROM "ShopOwner" WHERE id = ${shop.ownerId} FOR UPDATE`;
      if (await tx.shop.count({ where: { ownerId: shop.ownerId, trialStartedAt: { not: null } } })) throw changed();
    }
    const done = await tx.shop.updateMany({ where: { id: shop.id, plan: "FREE", trialStartedAt: null }, data: { ...planSettings(plan), planValidUntil: endsAt, trialStartedAt: now, trialEndsAt: endsAt } });
    if (done.count !== 1) throw changed();
    await tx.planChange.create({ data: { shopId: shop.id, kind: "TRIAL_STARTED", fromPlan: "FREE", toPlan: plan, validUntil: endsAt, byId: user.id } });
  });
  await audit({ id: user.id, role: user.role }, "shop.trial_start", "Shop", shop.id, { after: { plan, trialEndsAt: endsAt } });
  await notifyShop(shop.id, {
    type: "SHOP",
    title: `Your ${PLANS[plan].name} trial has started`,
    body: `It runs until ${at(endsAt)}. You can switch between Standard and Pro any time before that.`,
    link: "/shop/plan",
  }).catch(() => undefined);
  return { plan, endsAt, switched: false };
}

/** Cron: tell the owner once, a day before the trial ends. */
export async function remindTrials(now = new Date()) {
  const rows = await db.shop.findMany({
    where: { plan: { in: ["STANDARD", "PRO"] }, trialRemindedAt: null, trialEndsAt: { gt: now, lte: new Date(now.getTime() + 86400_000) }, deletedAt: null },
    select: { id: true, plan: true, planValidUntil: true, trialEndsAt: true },
  });
  let sent = 0;
  for (const s of rows) {
    if (!onTrial(s)) continue;
    if ((await db.shop.updateMany({ where: { id: s.id, trialRemindedAt: null }, data: { trialRemindedAt: now } })).count !== 1) continue;
    await notifyShop(s.id, {
      type: "SHOP",
      title: "Your free trial ends soon",
      body: `The ${PLANS[s.plan as PlanKey].name} trial ends on ${at(s.trialEndsAt!)}. Buy a plan to keep these features. Otherwise the shop goes back to Free, and nothing is deleted.`,
      link: "/shop/plan",
    }).catch(() => undefined);
    sent++;
  }
  return sent;
}

/** Cron: yearly plans that ran out drop back to Free. Bills, stock and staff are kept; extra outlets and logins stay but no new ones can be added. */
export async function expirePlans(now = new Date()) {
  const ended = await db.shop.findMany({ where: { plan: { in: ["STANDARD", "PRO"] }, planValidUntil: { lt: now }, deletedAt: null }, select: { id: true, name: true, plan: true, planValidUntil: true, trialEndsAt: true } });
  for (const s of ended) {
    const trial = onTrial(s);
    // Paid at this very moment? Then the end date has moved and this does nothing.
    const done = await db.shop.updateMany({ where: { id: s.id, plan: s.plan, planValidUntil: s.planValidUntil }, data: { ...planSettings("FREE"), planValidUntil: null } });
    if (done.count !== 1) continue;
    await db.planChange.create({ data: { shopId: s.id, kind: trial ? "TRIAL_ENDED" : "EXPIRED", fromPlan: s.plan, toPlan: "FREE" } });
    await notifyShop(s.id, {
      type: "SHOP",
      title: trial ? "Your free trial has ended" : `${PLANS[s.plan as PlanKey].name} plan has ended`,
      body: `${s.name} is back on the Free plan. Nothing was deleted. ${trial ? "Choose a plan" : "Renew"} to get Inventory, Accounts and your extra outlets and logins back.`,
      link: "/shop/plan",
    }).catch(() => undefined);
    await audit({ id: null, role: "SYSTEM" }, "shop.plan_expired", "Shop", s.id, { before: { plan: s.plan }, after: { plan: "FREE" } });
  }
  return ended.length;
}

/** For the plan screen. */
export async function planPurchases(shopId: string) {
  return db.planPurchase.findMany({
    where: { shopId, status: "PAID" },
    orderBy: { paidAt: "desc" },
    take: 10,
    select: { id: true, plan: true, amount: true, gstAmount: true, paidAt: true, validUntil: true, refundableUntil: true, refundedAt: true, refund: { select: { status: true, amount: true, reference: true, decisionNote: true, createdAt: true, processedAt: true } } },
  });
}
