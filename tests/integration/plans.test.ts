import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { createCashier, setCashierActive } from "@/server/services/billing";
import { addBranch } from "@/server/services/branches";
import { handleCashfreeWebhook } from "@/server/services/payment";
import { planSettings, requireModule } from "@/server/services/plan";
import { expirePlans, startPlanPayment, verifyPlanPayment } from "@/server/services/subscription";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
const sign = (ts: string, body: string) => createHmac("sha256", "test-webhook-secret").update(ts + body).digest("base64");

/** A billing-only restaurant on the Free plan, as self signup creates it. */
async function freeShop() {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", isActive: false, ...planSettings("FREE") } });
  return { f, owner: asUser({ ...f.owner, name: "Owner" }) };
}

let n = 0;
const staff = (owner: SessionUser) => createCashier(owner, { name: `Staff ${++n}`, email: `staff${n}-${Date.now()}@t.in`, password: "Counter@123" });

describe("yearly plans", () => {
  beforeEach(resetDb);

  it("Free allows one staff login and one outlet; buying Standard (sandbox) unlocks modules and limits", async () => {
    const { f, owner } = await freeShop();
    const first = await staff(owner);
    await expect(staff(owner)).rejects.toMatchObject({ status: 403 });
    await expect(addBranch(owner, { name: "Second" })).rejects.toMatchObject({ status: 403 });

    const opts = await startPlanPayment(owner, "STANDARD");
    expect(opts).toMatchObject({ mode: "sandbox", amount: 7080_00 }); // ₹6,000 + 18% GST
    // Starting again reuses the open attempt.
    expect((await startPlanPayment(owner, "STANDARD")).gatewayOrderId).toBe(opts.gatewayOrderId);
    expect(await verifyPlanPayment(owner, { gatewayOrderId: opts.gatewayOrderId, sandboxOutcome: "failure" })).toMatchObject({ outcome: "failed" });
    expect(await verifyPlanPayment(owner, { gatewayOrderId: opts.gatewayOrderId, sandboxOutcome: "success" })).toMatchObject({ outcome: "paid" });

    const shop = await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } });
    expect(shop).toMatchObject({ plan: "STANDARD", moduleInventory: true, moduleAccounts: true, maxOutlets: 2, maxStaff: 5 });
    const days = (shop.planValidUntil!.getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(364);
    expect(days).toBeLessThan(367);
    expect(() => requireModule(shop, "inventory")).not.toThrow();
    await addBranch(owner, { name: "Second" });
    await staff(owner);

    // A switched-off login doesn't count, but switching it back on does.
    await setCashierActive(owner, first.id, false);
    for (let i = 0; i < 4; i++) await staff(owner);
    await expect(setCashierActive(owner, first.id, true)).rejects.toMatchObject({ status: 403 });
  });

  it("renewing adds a year to the end date; Pro can't be swapped for Standard; expiry drops back to Free", async () => {
    const { f, owner } = await freeShop();
    const pay = async (plan: "STANDARD" | "PRO") => {
      const o = await startPlanPayment(owner, plan);
      await verifyPlanPayment(owner, { gatewayOrderId: o.gatewayOrderId, sandboxOutcome: "success" });
      return db.shop.findUniqueOrThrow({ where: { id: f.shop.id } });
    };
    const first = await pay("STANDARD");
    const renewed = await pay("STANDARD");
    const added = (renewed.planValidUntil!.getTime() - first.planValidUntil!.getTime()) / 86400_000;
    expect(added).toBeGreaterThan(364);
    expect(added).toBeLessThan(367);

    const pro = await pay("PRO");
    expect(pro).toMatchObject({ plan: "PRO", maxOutlets: 5, maxStaff: 20 });
    await expect(startPlanPayment(owner, "STANDARD")).rejects.toMatchObject({ status: 409 });
    await expect(startPlanPayment(owner, "FREE")).rejects.toMatchObject({ status: 400 });

    expect(await expirePlans(new Date(Date.now() + 400 * 86400_000))).toBe(1);
    const after = await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } });
    expect(after).toMatchObject({ plan: "FREE", moduleInventory: false, moduleAccounts: false, maxOutlets: 1, maxStaff: 1, planValidUntil: null });
    expect(await db.planPurchase.count({ where: { shopId: f.shop.id, status: "PAID" } })).toBe(3);
  });

  it("a signed Cashfree webhook switches the plan on; custom shops can't buy", async () => {
    const { f, owner } = await freeShop();
    const o = await startPlanPayment(owner, "PRO");
    const body = JSON.stringify({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: { order: { order_id: o.gatewayOrderId, order_amount: 14160 }, payment: { cf_payment_id: 777, payment_status: "SUCCESS", payment_amount: 14160 } },
    });
    await handleCashfreeWebhook(body, sign("1731300000", body), "1731300000", "plan-evt-1");
    expect(await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } })).toMatchObject({ plan: "PRO" });
    expect(await db.planPurchase.findFirstOrThrow({ where: { gatewayOrderId: o.gatewayOrderId } })).toMatchObject({ status: "PAID", gatewayPaymentId: "777" });

    await db.shop.update({ where: { id: f.shop.id }, data: { plan: "PAID" } });
    await expect(startPlanPayment(owner, "PRO")).rejects.toMatchObject({ status: 409 });
  });
});

describe("plans in the Veloft One feed", () => {
  beforeEach(resetDb);

  it("sends a Free start for self-signup organizations and a purchase with base, GST and term", async () => {
    const { eventsFeed } = await import("@/server/services/erp-feed");
    const { f, owner } = await freeShop();
    await db.shop.update({ where: { id: f.shop.id }, data: { selfSignup: true } });
    const o = await startPlanPayment(owner, "STANDARD");
    await verifyPlanPayment(owner, { gatewayOrderId: o.gatewayOrderId, sandboxOutcome: "success" });

    const { items } = await eventsFeed(null, 100);
    const plan = items.filter((i) => String(i.type).startsWith("plan."));
    expect(plan.map((i) => i.type)).toEqual(["plan.free_started", "plan.purchased"]);
    const bought = plan[1] as { data: Record<string, unknown> };
    expect(bought.data).toMatchObject({ shopId: f.shop.id, plan: "STANDARD", baseAmount: 6000_00, gstAmount: 1080_00, gstRateBps: 1800, total: 7080_00 });
    const days = (new Date(bought.data.periodTo as string).getTime() - new Date(bought.data.periodFrom as string).getTime()) / 86400_000;
    expect(days).toBeGreaterThan(364);
    expect(days).toBeLessThan(367);
  });
});
