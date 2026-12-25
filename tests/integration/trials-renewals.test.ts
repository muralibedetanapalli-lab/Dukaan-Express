import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { eventsFeed } from "@/server/services/erp-feed";
import { handleCashfreeWebhook } from "@/server/services/payment";
import { planSettings } from "@/server/services/plan";
import { approvePlanRefund, rejectPlanRefund, requestPlanRefund } from "@/server/services/plan-refund";
import { addFollowUp, referralRecords, sendRenewalReminders, zFollowUp } from "@/server/services/referral-renewals";
import { approveReward } from "@/server/services/referral";
import { updateSettingsGroup } from "@/server/services/settings";
import { expirePlans, remindTrials, startPlanPayment, trialAvailable, tryPlan, verifyPlanPayment } from "@/server/services/subscription";
import { fixture, resetDb } from "./helpers";

const DAY = 86400_000;
const asUser = (a: object) => a as unknown as SessionUser;

async function setup() {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", ...planSettings("FREE") } });
  const u = await db.user.create({ data: { role: "REFERRER", name: "Asha", email: "asha@t.in", phone: "9845011111", passwordHash: "x" } });
  const p = await db.referralPartner.create({ data: { userId: u.id, code: "DXASHA22", termsVersion: "1.2", termsAcceptedAt: new Date() } });
  await db.shop.update({ where: { id: f.shop.id }, data: { referredById: p.id, referredAt: new Date(Date.now() - DAY) } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const pay = async (plan: "STANDARD" | "PRO") => {
    const o = await startPlanPayment(owner, plan);
    await verifyPlanPayment(owner, { gatewayOrderId: o.gatewayOrderId, sandboxOutcome: "success" });
    return db.planPurchase.findUniqueOrThrow({ where: { gatewayOrderId: o.gatewayOrderId } });
  };
  const shop = () => db.shop.findUniqueOrThrow({ where: { id: f.shop.id } });
  const reward = (purchaseId: string) => db.referralReward.findUniqueOrThrow({ where: { planPurchaseId: purchaseId } });
  /** Move the running plan's end, on the shop and its payment. */
  const endAt = async (d: Date) => {
    await db.shop.update({ where: { id: f.shop.id }, data: { planValidUntil: d } });
    const last = await db.planPurchase.findFirstOrThrow({ where: { shopId: f.shop.id, status: "PAID" }, orderBy: { paidAt: "desc" } });
    await db.planPurchase.update({ where: { id: last.id }, data: { validUntil: d, paidAt: new Date(d.getTime() - 365 * DAY) } });
  };
  return { f, admin: asUser(f.admin), owner, u, p, partner: asUser(u), pay, shop, reward, endAt };
}
const bells = (userId: string) => db.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

describe("free trial", () => {
  beforeEach(resetDb);

  it("runs three days, switches plans at once without moving the end, and keeps the history", async () => {
    const s = await setup();
    await tryPlan(s.owner, "STANDARD");
    const a = await s.shop();
    expect(a).toMatchObject({ plan: "STANDARD", moduleInventory: true, moduleTables: false, maxOutlets: 2 });
    expect(Math.round((a.trialEndsAt!.getTime() - a.trialStartedAt!.getTime()) / DAY)).toBe(3);
    await tryPlan(s.owner, "PRO");
    const b = await s.shop();
    expect(b).toMatchObject({ plan: "PRO", moduleTables: true, maxOutlets: 5, planValidUntil: a.planValidUntil, trialEndsAt: a.trialEndsAt });
    await tryPlan(s.owner, "STANDARD");
    expect(await s.shop()).toMatchObject({ plan: "STANDARD", moduleTables: false, planValidUntil: a.planValidUntil });
    expect(await db.referralReward.count()).toBe(0);

    expect(await remindTrials()).toBe(0);
    const later = new Date(a.trialEndsAt!.getTime() - 3600_000);
    expect(await remindTrials(later)).toBe(1);
    expect(await remindTrials(later)).toBe(0);
    expect(await expirePlans(new Date(a.trialEndsAt!.getTime() + 1000))).toBe(1);
    expect(await s.shop()).toMatchObject({ plan: "FREE", moduleInventory: false, planValidUntil: null });
    await expect(tryPlan(s.owner, "PRO")).rejects.toMatchObject({ status: 409 });
    const h = await db.planChange.findMany({ orderBy: { createdAt: "asc" } });
    expect(h.map((x) => `${x.kind}:${x.fromPlan}>${x.toPlan}`)).toEqual(["TRIAL_STARTED:FREE>STANDARD", "TRIAL_SWITCHED:STANDARD>PRO", "TRIAL_SWITCHED:PRO>STANDARD", "TRIAL_ENDED:STANDARD>FREE"]);
    expect((await bells(s.f.owner.id)).map((x) => x.title)).toEqual(expect.arrayContaining(["Your free trial ends soon", "Your free trial has ended"]));
  });

  it("paying during it allows a lower plan, and the paid year starts when the trial ends", async () => {
    const s = await setup();
    await tryPlan(s.owner, "PRO");
    const end = (await s.shop()).trialEndsAt!;
    const p = await s.pay("STANDARD");
    expect(p.validFrom).toEqual(end);
    expect(await s.shop()).toMatchObject({ plan: "STANDARD", moduleTables: false, planValidUntil: p.validUntil });
    // Paid now: no more switching, no trial end, and the normal rules apply.
    await expect(tryPlan(s.owner, "PRO")).rejects.toMatchObject({ status: 409 });
    expect(await expirePlans(new Date(end.getTime() + 1000))).toBe(0);
    expect(await remindTrials(new Date(end.getTime() - 1000))).toBe(0);
  });

  it("is once per owner, never after a paid plan, and can be switched off", async () => {
    const s = await setup();
    const second = await db.shop.create({ data: { name: "Second", slug: "second", contactPhone: "9845000009", ownerId: (await s.shop()).ownerId, ...planSettings("FREE") } });
    await updateSettingsGroup("plans", { trialEnabled: false }, null);
    await expect(tryPlan(s.owner, "PRO")).rejects.toMatchObject({ status: 409 });
    await updateSettingsGroup("plans", { trialEnabled: true }, null);
    const both = await Promise.allSettled([tryPlan(s.owner, "PRO"), tryPlan(s.owner, "STANDARD")]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await trialAvailable(second)).toBe(false);
    await expect(tryPlan(asUser({ id: "c", role: "CASHIER" }), "PRO")).rejects.toMatchObject({ status: 403 });
  });
});

describe("money-back guarantee", () => {
  beforeEach(async () => {
    await resetDb();
    await updateSettingsGroup("referral", { enabled: true, tdsBps: 500 }, null);
  });

  it("refunds the first plan in full: Free again, reward cancelled, and Veloft One is told", async () => {
    const s = await setup();
    const p = await s.pay("STANDARD");
    expect(Math.round((p.refundableUntil!.getTime() - p.paidAt!.getTime()) / DAY)).toBe(30);
    const r = await s.reward(p.id);
    expect(r.eligibleAt).toEqual(p.refundableUntil); // not before the money-back period is over
    const { id } = await requestPlanRefund(s.owner, p.id, "Not for us");
    await expect(requestPlanRefund(s.owner, p.id, "Again")).rejects.toMatchObject({ status: 409 });
    await db.referralReward.updateMany({ data: { eligibleAt: new Date(0) } });
    await expect(approveReward(s.admin, r.id)).rejects.toMatchObject({ status: 409 });
    expect((await s.shop()).plan).toBe("STANDARD"); // nothing changes until the money is back
    const two = await Promise.allSettled([approvePlanRefund(s.admin, id), approvePlanRefund(s.admin, id)]);
    expect(two.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.planRefund.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "PROCESSED", amount: 7080_00, reference: expect.stringContaining("cf_") });
    expect(await s.shop()).toMatchObject({ plan: "FREE", moduleInventory: false, planValidUntil: null });
    expect(await s.reward(p.id)).toMatchObject({ status: "REJECTED" });
    const feed = await eventsFeed(null, 100);
    expect(feed.items.filter((e) => e.type === "plan.refunded")).toMatchObject([{ data: { purchaseId: p.id, total: 7080_00, baseAmount: 6000_00, planAfter: "FREE" } }]);
    // Buying again isn't a "first plan" for the guarantee, but it is a new reward.
    const again = await s.pay("PRO");
    expect(again.refundableUntil).toBeNull();
    expect(await s.reward(again.id)).toMatchObject({ kind: "NEW", amount: 1400_00 });
    await expect(requestPlanRefund(s.owner, again.id, "Again")).rejects.toMatchObject({ status: 400 });
  });

  it("refuses late requests and other shops, and a refusal can be changed", async () => {
    const s = await setup();
    const p = await s.pay("PRO");
    await expect(requestPlanRefund(asUser({ id: "x", role: "CASHIER" }), p.id, "x")).rejects.toMatchObject({ status: 403 });
    await db.planPurchase.update({ where: { id: p.id }, data: { refundableUntil: new Date(Date.now() - 1000) } });
    await expect(requestPlanRefund(s.owner, p.id, "Late")).rejects.toMatchObject({ status: 400 });
    await db.planPurchase.update({ where: { id: p.id }, data: { refundableUntil: new Date(Date.now() + 1000_000) } });
    const { id } = await requestPlanRefund(s.owner, p.id, "Please");
    await rejectPlanRefund(s.admin, id, "Used it for a month");
    await expect(rejectPlanRefund(s.admin, id, "Again")).rejects.toMatchObject({ status: 409 });
    expect((await s.shop()).plan).toBe("PRO");
    expect(await approvePlanRefund(s.admin, id)).toEqual({ status: "PROCESSED" });
  });

  it("keeps an upgrade running, starts a renewal now, and takes back a paid reward", async () => {
    const s = await setup();
    const std = await s.pay("STANDARD");
    const pro = await s.pay("PRO");
    await approvePlanRefund(s.admin, (await requestPlanRefund(s.owner, std.id, "Moved to Pro")).id);
    expect(await s.shop()).toMatchObject({ plan: "PRO", planValidUntil: pro.validUntil });
    expect((await s.reward(std.id)).status).toBe("PENDING"); // 800 + 600 = the Pro reward

    await resetDb();
    await updateSettingsGroup("referral", { enabled: true }, null);
    const t = await setup();
    const one = await t.pay("STANDARD");
    const two = await t.pay("STANDARD");
    await db.referralReward.updateMany({ where: { planPurchaseId: one.id }, data: { status: "PAID" } });
    await approvePlanRefund(t.admin, (await requestPlanRefund(t.owner, one.id, "Paid twice")).id);
    expect(await t.reward(one.id)).toMatchObject({ status: "PAID", reversedAmount: 800_00 });
    expect((await t.reward(two.id)).status).toBe("PENDING");
    const left = ((await t.shop()).planValidUntil!.getTime() - Date.now()) / DAY;
    expect(left).toBeGreaterThan(364);
    expect(left).toBeLessThan(367);
  });

  it("follows Cashfree's webhook: failed can be tried again, success counts once", async () => {
    const s = await setup();
    const p = await s.pay("STANDARD");
    const { id } = await requestPlanRefund(s.owner, p.id, "Please");
    const hook = (refund_id: string, refund_status: string) => {
      const body = JSON.stringify({ type: "REFUND_STATUS_WEBHOOK", n: Math.random(), data: { refund: { cf_refund_id: 1, refund_id, order_id: "x", refund_status, status_description: "No balance" } } });
      return handleCashfreeWebhook(body, createHmac("sha256", "test-webhook-secret").update(`1${body}`).digest("base64"), "1", null);
    };
    await db.planRefund.update({ where: { id }, data: { status: "PROCESSING", providerRefundId: "PLNR_a" } });
    await hook("PLNR_a", "CANCELLED");
    expect(await db.planRefund.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "FAILED", providerRefundId: null, failureReason: "No balance" });
    expect((await s.shop()).plan).toBe("STANDARD");
    await db.planRefund.update({ where: { id }, data: { status: "PROCESSING", providerRefundId: "PLNR_b" } });
    await hook("PLNR_b", "SUCCESS");
    await hook("PLNR_b", "SUCCESS");
    expect((await s.shop()).plan).toBe("FREE");
    expect(await db.planChange.count({ where: { kind: "REFUNDED" } })).toBe(1);
  });
});

describe("renewals for referrers", () => {
  beforeEach(async () => {
    await resetDb();
    await updateSettingsGroup("referral", { enabled: true, tdsBps: 500 }, null);
  });

  it("moves a referral through the sections, showing names but nothing private", async () => {
    const s = await setup();
    expect((await referralRecords(s.p.id)).other).toMatchObject([{ status: "Not subscribed yet" }]);
    await tryPlan(s.owner, "PRO");
    expect((await referralRecords(s.p.id)).other).toMatchObject([{ status: "On free trial", plan: null }]);
    await s.pay("STANDARD");
    let r = await referralRecords(s.p.id);
    expect(r.active).toMatchObject([{ business: s.f.shop.name, plan: "STANDARD", year: 1, status: "Active", years: [{ kind: "NEW", reward: { amount: 800_00, status: "PENDING" } }] }]);
    const ref = r.active[0].ref;
    expect(ref).toMatch(/^REF-[2-9A-Z]{8}$/);
    const shop = await s.shop();
    const seen = JSON.stringify(r);
    expect(Object.keys(r.active[0]).sort()).toEqual(["business", "daysLeft", "followUps", "followedUp", "joined", "nextReminder", "owner", "plan", "ref", "renewal", "section", "shopId", "status", "until", "year", "years"].sort());
    expect(seen).not.toContain(shop.contactPhone);

    await s.endAt(new Date(Date.now() + 10 * DAY));
    expect((await referralRecords(s.p.id)).followUps).toMatchObject([{ ref, renewal: "Due for renewal", daysLeft: 10 }]);
    await s.endAt(new Date(Date.now() - DAY));
    await expirePlans();
    expect((await referralRecords(s.p.id)).followUps).toMatchObject([{ ref, status: "Expired", renewal: "Renewal pending", plan: "STANDARD" }]);

    const again = await s.pay("PRO");
    expect(await s.reward(again.id)).toMatchObject({ kind: "RENEWAL", partnerId: s.p.id, amount: 1400_00 });
    r = await referralRecords(s.p.id);
    expect(r.followUps).toHaveLength(0);
    expect(r.renewed).toMatchObject([{ ref, plan: "PRO", year: 2, renewal: "Renewed", years: [{ year: 2, kind: "RENEWAL" }, { year: 1, kind: "NEW" }] }]);
    // Closing the shop keeps the record.
    await db.shop.update({ where: { id: s.f.shop.id }, data: { deletedAt: new Date() } });
    expect((await referralRecords(s.p.id)).other).toMatchObject([{ ref, status: "Shop closed" }]);
  });

  it("reminds on the set days, on the end day and weekly after, once each, until done or renewed", async () => {
    const s = await setup();
    await s.pay("STANDARD");
    const end = new Date(Date.now() + 40 * DAY);
    await s.endAt(end);
    const on = (d: number) => new Date(end.getTime() + d * DAY + 1000);
    const send = (d: number) => sendRenewalReminders(on(d));
    expect(await send(-20)).toBe(0);
    expect(await send(-15)).toBe(1);
    expect(await send(-14)).toBe(0);
    // The job was off for a while: one reminder, not two.
    expect(await send(-3)).toBe(1);
    expect(await send(-1)).toBe(0);
    await expirePlans(on(0));
    expect(await send(0)).toBe(1);
    expect(await send(0)).toBe(0);
    expect(await send(7)).toBe(1);
    await addFollowUp(s.partner, zFollowUp.parse({ shopId: s.f.shop.id, note: "Will renew Monday", done: true }), on(8));
    expect(await send(14)).toBe(0);
    const keys = (await db.renewalReminder.findMany({ orderBy: { createdAt: "asc" } })).map((x) => x.key);
    expect(keys).toEqual(["D15", "D3", "D0", "P1"]);
    expect((await bells(s.u.id)).filter((b) => b.title.includes("plan ends in 15 days"))).toHaveLength(1);
  });

  it("keeps follow-ups to the original referrer, sends their own reminder, and drops it after a renewal", async () => {
    const s = await setup();
    const add = (o: object, by = s.partner) => addFollowUp(by, zFollowUp.parse({ shopId: s.f.shop.id, ...o }));
    await s.pay("STANDARD");
    await expect(add({ note: "Too early" })).rejects.toMatchObject({ status: 409 });
    await s.endAt(new Date(Date.now() + 5 * DAY));
    expect(() => zFollowUp.parse({ shopId: "x" })).toThrow();
    await expect(add({ remindOn: "2020-01-01" })).rejects.toMatchObject({ status: 400 });
    await expect(add({ note: "x" }, s.owner)).rejects.toMatchObject({ status: 403 });
    const o = await db.user.create({ data: { role: "REFERRER", name: "Other", email: "o@t.in", phone: "9845022222", passwordHash: "x" } });
    await db.referralPartner.create({ data: { userId: o.id, code: "DXOTHER2", termsVersion: "1.2", termsAcceptedAt: new Date() } });
    await expect(add({ note: "x" }, asUser(o))).rejects.toMatchObject({ status: 404 });

    const day = (n: number) => new Date(Date.now() + n * DAY + 5.5 * 3600_000).toISOString().slice(0, 10);
    await add({ note: "Call again", remindOn: day(1) });
    await sendRenewalReminders();
    await sendRenewalReminders(new Date(Date.now() + 2 * DAY));
    await sendRenewalReminders(new Date(Date.now() + 2 * DAY));
    expect((await bells(s.u.id)).filter((b) => b.title.startsWith("Follow up with"))).toMatchObject([{ body: "Your note: Call again" }]);
    await add({ remindOn: day(3) });
    await s.pay("STANDARD");
    await sendRenewalReminders(new Date(Date.now() + 4 * DAY));
    expect((await bells(s.u.id)).filter((b) => b.title.startsWith("Follow up with"))).toHaveLength(1);
    expect((await referralRecords(s.p.id)).renewed[0].followUps).toHaveLength(2);
  });
});
