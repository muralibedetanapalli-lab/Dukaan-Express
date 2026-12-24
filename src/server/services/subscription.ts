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
import { oneYearFrom, planSettings } from "./plan";
import { rewardForPurchase } from "./referral";
import { getSettings } from "./settings";
import type { CheckoutOptions, PaymentOutcome } from "./payment";

/**
 * Shops buy a yearly plan (Standard / Pro) on the plan screen and pay through Cashfree.
 * Like bulk orders: the server creates the Cashfree order, the browser opens Checkout, and the result is
 * confirmed with Cashfree (verify call or webhook), never trusted from the browser. Without Cashfree
 * keys an in-app sandbox stands in (gateway ids start with MOCK_).
 * Buying the plan you're on renews it for another year from its end date; buying a higher plan starts a new year today.
 */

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
  const current = shop.planValidUntil && shop.planValidUntil > new Date() ? shop.plan : "FREE";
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
  const p = await db.planPurchase.findUniqueOrThrow({ where: { id: purchaseId }, include: { shop: { select: { id: true, name: true, plan: true, planValidUntil: true } } } });
  const plan = p.plan as PlanKey;
  const now = new Date();
  // Renewing the same plan adds a year to its end date; anything else starts a new year today.
  const from = p.shop.plan === plan && p.shop.planValidUntil && p.shop.planValidUntil > now ? p.shop.planValidUntil : now;
  const validUntil = oneYearFrom(from);
  await db.$transaction([
    db.shop.update({ where: { id: p.shopId }, data: { ...planSettings(plan), planValidUntil: validUntil } }),
    db.planPurchase.update({ where: { id: p.id }, data: { validFrom: from, validUntil } }),
  ]);
  // Refer & Earn must never get in the way of a paid plan; the maintenance job adds any reward missed here.
  await rewardForPurchase(p.id).catch((e) => console.error("[referral] reward failed", p.id, e));
  const until = validUntil.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  await notifyShop(p.shopId, {
    type: "PAYMENT_CONFIRMED",
    title: `${PLANS[plan].name} plan is on`,
    body: `We received ${formatINR(p.amount)}. ${p.shop.name} is on the ${PLANS[plan].name} plan until ${until}.`,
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

/** Cron: yearly plans that ran out drop back to Free. Bills, stock and staff are kept; extra outlets and logins stay but no new ones can be added. */
export async function expirePlans(now = new Date()) {
  const ended = await db.shop.findMany({ where: { plan: { in: ["STANDARD", "PRO"] }, planValidUntil: { lt: now }, deletedAt: null }, select: { id: true, name: true, plan: true } });
  for (const s of ended) {
    await db.shop.update({ where: { id: s.id }, data: { ...planSettings("FREE"), planValidUntil: null } });
    await notifyShop(s.id, {
      type: "SHOP",
      title: `${PLANS[s.plan as PlanKey].name} plan has ended`,
      body: `${s.name} is back on the Free plan. Renew to get Inventory, Accounts and your extra outlets and logins back.`,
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
    select: { id: true, plan: true, amount: true, gstAmount: true, paidAt: true, validUntil: true },
  });
}
