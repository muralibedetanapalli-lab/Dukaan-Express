import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { sendSignupCode, verifySignupCode } from "@/server/services/auth";
import { signupPartner, zPartnerSignup } from "@/server/services/partner-signup";
import {
  addMissedRewards, approveReward, joinReferrals, payReferrer, payoutAmounts, referralFlags, referralOverview, rejectReward, reverseReward,
  savePan, saveReferralBank, setReferrerStatus, setShopReferrer, signupReferrer, syncCustomDeals, zPan, zReferrerSignup,
} from "@/server/services/referral";
import { applyForChannel, channelPdf, channelStatus, closeChannel, sendChannelAgreement, sendChannelCode, signChannel, withdrawChannel, zChannelApply } from "@/server/services/channel";
import type { ErpReceipt } from "@/server/services/erp-invoices";
import { updateSettingsGroup } from "@/server/services/settings";
import { markPlanPaid, startPlanPayment, verifyPlanPayment } from "@/server/services/subscription";
import { resetDb } from "./helpers";

const asUser = (a: object) => a as unknown as SessionUser;
const admin = asUser({ id: "admin", role: "SUPER_ADMIN" });
let n = 0;
const token = async (email: string) => (await verifySignupCode(email, (await sendSignupCode(email)).devCode!)).verificationToken;

async function referrer() {
  const i = ++n;
  const email = `ref${i}@t.in`;
  const u = await signupReferrer(zReferrerSignup.parse({ name: `Ref ${i}`, phone: `98450${String(10000 + i)}`, email, password: "Referrer@123", verificationToken: await token(email), acceptTerms: true }), "ip");
  const p = await db.referralPartner.findUniqueOrThrow({ where: { userId: u.id } });
  return { user: asUser(u), p };
}
async function shop(referralCode: string | null) {
  const i = ++n;
  const email = `shop${i}@t.in`;
  const { user, shop } = await signupPartner(
    zPartnerSignup.parse({ name: `Owner ${i}`, phone: `97450${String(10000 + i)}`, email, password: "Owner@1234", verificationToken: await token(email), referralCode, shop: { name: `Shop ${i}`, address: "12, 4th Cross", city: "Bengaluru", pincode: "560041" } }),
    "ip",
  );
  const owner = asUser({ ...user, shopOwnerId: user.shopOwner!.id });
  const pay = async (plan: "STANDARD" | "PRO") => {
    const o = await startPlanPayment(owner, plan);
    await verifyPlanPayment(owner, { gatewayOrderId: o.gatewayOrderId, sandboxOutcome: "success" });
    return db.planPurchase.findUniqueOrThrow({ where: { gatewayOrderId: o.gatewayOrderId }, include: { referralReward: true } });
  };
  return { shop, owner, pay };
}
const ready = () => db.referralReward.updateMany({ data: { eligibleAt: new Date(Date.now() - 1000) } });
const details = async (user: SessionUser, accountNumber = "123456789012", pan = "ABCDE1234F") => {
  await savePan(user, zPan.parse({ pan }).pan);
  await saveReferralBank(user, { accountHolderName: "Ref One", accountNumber, ifsc: "HDFC0001234", bankName: null, upiId: null });
};
const transfer = (netAmount: number, tdsBps = 500) => ({ netAmount, tdsBps, reference: "UTR12345", payoutMethod: "IMPS" as const });

describe("Refer & Earn", () => {
  beforeEach(async () => {
    await resetDb();
    await updateSettingsGroup("referral", { enabled: true, tdsBps: 500 }, null);
  });

  it("is closed by default: nobody can join and codes are ignored", async () => {
    const { p } = await referrer();
    await updateSettingsGroup("referral", { enabled: false }, null);
    await expect(referrer()).rejects.toMatchObject({ status: 403 });
    expect((await shop(p.code)).shop.referredById).toBeNull();
  });

  it("ties a shop to the code, and refuses a wrong code or a suspended referrer's", async () => {
    const { user, p } = await referrer();
    const s = await shop(p.code.toLowerCase());
    expect(s.shop.referredById).toBe(p.id);
    expect((await referralOverview(user.id))!.shops).toHaveLength(1);
    await expect(shop("DXNOPE22")).rejects.toMatchObject({ status: 400 });
    await setReferrerStatus(admin, p.id, { status: "SUSPENDED", reason: "Checking" });
    await expect(shop(p.code)).rejects.toMatchObject({ status: 400 });
  });

  it("rewards the first plan, renewals, and only the difference on an upgrade", async () => {
    const { p } = await referrer();
    const a = await shop(p.code);
    expect((await a.pay("STANDARD")).referralReward).toMatchObject({ kind: "NEW", amount: 800_00, status: "PENDING", partnerId: p.id });
    expect((await a.pay("STANDARD")).referralReward).toMatchObject({ kind: "RENEWAL", amount: 800_00 });
    const pro = await a.pay("PRO");
    expect(pro.referralReward).toMatchObject({ kind: "UPGRADE", amount: 600_00 });
    // Pro again next year, at the rate of that day.
    await updateSettingsGroup("referral", { proReward: 1200_00 }, null);
    expect((await a.pay("PRO")).referralReward).toMatchObject({ kind: "RENEWAL", amount: 1200_00 });
    // The payment being confirmed twice doesn't pay twice.
    await markPlanPaid(pro.id, "again");
    expect(await addMissedRewards()).toBe(0);
    expect(await db.referralReward.count()).toBe(4);

    expect((await (await shop(null)).pay("PRO")).referralReward).toBeNull();
  });

  it("a lapsed plan bought again is a full renewal, and closing the programme keeps old referrals earning", async () => {
    const { p } = await referrer();
    const a = await shop(p.code);
    const first = await a.pay("STANDARD");
    await db.planPurchase.update({ where: { id: first.id }, data: { validUntil: new Date(Date.now() - 86400_000) } });
    await updateSettingsGroup("referral", { enabled: false }, null);
    expect((await a.pay("PRO")).referralReward).toMatchObject({ kind: "RENEWAL", amount: 1400_00 });
  });

  it("adds a reward that was missed when the shop paid", async () => {
    const { p } = await referrer();
    await (await shop(p.code)).pay("PRO");
    await db.referralReward.deleteMany();
    expect(await addMissedRewards()).toBe(1);
  });

  it("approves only after the waiting period, and pays with PAN, bank and TDS", async () => {
    const { user, p } = await referrer();
    const r = (await (await shop(p.code)).pay("PRO")).referralReward!;
    await expect(approveReward(admin, r.id)).rejects.toMatchObject({ status: 409 });
    await ready();
    await approveReward(admin, r.id);
    await expect(approveReward(admin, r.id)).rejects.toMatchObject({ status: 409 });
    await expect(payReferrer(admin, p.id, transfer(1330_00))).rejects.toMatchObject({ status: 400 }); // no PAN or bank
    await details(user);
    const stored = await db.referralPartner.findUniqueOrThrow({ where: { id: p.id } });
    expect(JSON.stringify(stored)).not.toMatch(/ABCDE1234F|123456789012/);
    await updateSettingsGroup("referral", { tdsBps: null }, null);
    await expect(payReferrer(admin, p.id, transfer(1330_00))).rejects.toMatchObject({ message: expect.stringContaining("TDS") });
    await updateSettingsGroup("referral", { tdsBps: 500 }, null);
    await expect(payReferrer(admin, p.id, transfer(1400_00))).rejects.toMatchObject({ status: 409 }); // not what was shown
    // Two clicks at once pay once.
    const two = await Promise.allSettled([payReferrer(admin, p.id, transfer(1330_00)), payReferrer(admin, p.id, transfer(1330_00))]);
    expect(two.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await referralOverview(user.id))!.totals).toMatchObject({ pending: 0, approved: 0, paidNet: 1330_00, tds: 70_00 });
    await expect(rejectReward(admin, r.id, "late")).rejects.toMatchObject({ status: 409 });
  });

  it("takes a paid reward back from the next payout when the shop is refunded", async () => {
    const { user, p } = await referrer();
    await details(user);
    const first = (await (await shop(p.code)).pay("STANDARD")).referralReward!;
    await ready();
    await approveReward(admin, first.id);
    await payReferrer(admin, p.id, transfer(760_00));
    await reverseReward(admin, first.id, "Shop refunded");
    await expect(reverseReward(admin, first.id, "Shop refunded")).rejects.toMatchObject({ status: 409 });

    const small = (await (await shop(p.code)).pay("STANDARD")).referralReward!;
    await ready();
    await approveReward(admin, small.id);
    await expect(payReferrer(admin, p.id, transfer(1))).rejects.toMatchObject({ message: expect.stringContaining("taken back") });
    const big = (await (await shop(p.code)).pay("PRO")).referralReward!;
    await ready();
    await approveReward(admin, big.id);
    const pay = await payReferrer(admin, p.id, transfer(1330_00)); // 800 + 1400 - 800, less 5%
    expect(pay).toMatchObject({ grossAmount: 2200_00, recoveredAmount: 800_00, tdsAmount: 70_00, netAmount: 1330_00 });
    expect((await referralOverview(user.id))!.totals.toRecover).toBe(0);
  });

  it("nothing is approved or paid while a referrer is suspended", async () => {
    const { user, p } = await referrer();
    await details(user);
    const s = await shop(p.code);
    const a = (await s.pay("STANDARD")).referralReward!;
    const b = (await s.pay("STANDARD")).referralReward!;
    await ready();
    await approveReward(admin, a.id);
    await setReferrerStatus(admin, p.id, { status: "SUSPENDED", reason: "Checking" });
    await expect(approveReward(admin, b.id)).rejects.toMatchObject({ status: 409 });
    await expect(payReferrer(admin, p.id, transfer(760_00))).rejects.toMatchObject({ status: 409 });
  });

  it("shop owners join with their own login but can't earn from their own shop", async () => {
    const s = await shop(null);
    const { code } = await joinReferrals(s.owner);
    await expect(joinReferrals(s.owner)).rejects.toMatchObject({ status: 409 });
    await expect(setShopReferrer(admin, s.shop.id, code)).rejects.toMatchObject({ status: 400 });
    const p = await db.referralPartner.findUniqueOrThrow({ where: { code } });
    await db.shop.update({ where: { id: s.shop.id }, data: { referredById: p.id } });
    expect((await s.pay("PRO")).referralReward).toBeNull();
  });

  it("an admin can set the referrer; only later payments count", async () => {
    const { p } = await referrer();
    const s = await shop(null);
    await s.pay("STANDARD");
    await setShopReferrer(admin, s.shop.id, p.code);
    expect(await addMissedRewards()).toBe(0);
    expect((await s.pay("STANDARD")).referralReward).toMatchObject({ kind: "RENEWAL", partnerId: p.id });
    await expect(setShopReferrer(admin, s.shop.id, "DXNOPE22")).rejects.toMatchObject({ status: 400 });
  });

  it("flags a shared PAN or bank account and a shop on the referrer's own details", async () => {
    const a = await referrer();
    const b = await referrer();
    await details(a.user);
    expect(await referralFlags(a.p.id)).toEqual([]);
    await details(b.user);
    const s = await shop(a.p.code);
    await db.shop.update({ where: { id: s.shop.id }, data: { contactPhone: a.user.phone!, gstNumber: "29ABCDE1234F1Z5" } });
    expect(await referralFlags(a.p.id)).toHaveLength(4);
  });

  it("rounds TDS to whole rupees", () => {
    expect(payoutAmounts(1400_00, 0, 200)).toEqual({ tds: 28_00, net: 1372_00 });
    expect(payoutAmounts(1234_50, 0, 200)).toEqual({ tds: 25_00, net: 1209_50 });
    expect(payoutAmounts(800_00, 0, 0)).toEqual({ tds: 0, net: 800_00 });
  });
});

describe("custom deals: a share of the money received", () => {
  const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const receipt = (id: string, net: number, extra: Partial<ErpReceipt> = {}): ErpReceipt => ({ id: `${id}:inv1`, number: `RV-${id}`, date: today(), invoiceNumber: "INV-1", description: "Custom setup", amount: Math.round(net * 1.18), net, ...extra });
  const sync = (items: ErpReceipt[], voidedPaymentIds: string[] = [], error: string | null = null) => syncCustomDeals({ force: true, receipts: async () => ({ items, voidedPaymentIds, error }) });
  const reward = (id: string) => db.referralReward.findUniqueOrThrow({ where: { sourceKey: `${id}:inv1` } });

  beforeEach(async () => {
    await resetDb();
    await updateSettingsGroup("referral", { enabled: true, tdsBps: 500 }, null);
  });
  async function deal() {
    const { user, p } = await referrer();
    await details(user);
    const s = await shop(p.code);
    await db.shop.update({ where: { id: s.shop.id }, data: { plan: "PAID" } });
    return { user, p, s };
  }

  it("rewards 10% of each instalment before GST, once", async () => {
    const { p } = await deal();
    expect(await sync([receipt("p1", 20000_00)])).toMatchObject({ added: 1 });
    expect(await sync([receipt("p1", 20000_00), receipt("p2", 30000_00)])).toMatchObject({ added: 1, changed: 0 });
    expect(await reward("p1")).toMatchObject({ kind: "CUSTOM", amount: 2000_00, status: "PENDING", partnerId: p.id });
    expect(await reward("p2")).toMatchObject({ amount: 3000_00 });
  });

  it("ignores other plans, earlier payments, shops nobody referred, and an ERP that is down", async () => {
    const { s } = await deal();
    expect(await sync([receipt("old", 1000_00, { date: "2020-01-01" })])).toMatchObject({ added: 0 });
    expect(await sync([], [], "down")).toMatchObject({ added: 0, error: "down" });
    await db.shop.update({ where: { id: s.shop.id }, data: { plan: "PRO" } });
    expect(await sync([receipt("p1", 1000_00)])).toMatchObject({ added: 0 });
    await db.shop.update({ where: { id: s.shop.id }, data: { plan: "PAID", referredById: null } });
    expect(await sync([receipt("p1", 1000_00)])).toMatchObject({ added: 0 });
  });

  it("leaves out passed-on costs, and follows refunds before the payout", async () => {
    await deal();
    await sync([receipt("p1", 20000_00), receipt("p2", 10000_00)]);
    await ready();
    const one = await reward("p1");
    await approveReward(admin, one.id, 5000_00);
    expect(await reward("p1")).toMatchObject({ amount: 1500_00, status: "APPROVED" });
    // Part refund of an approved reward: back for approval. A cancelled payment: refused.
    expect(await sync([receipt("p1", 15000_00)], ["p2"])).toMatchObject({ changed: 2 });
    expect(await reward("p1")).toMatchObject({ amount: 1000_00, status: "PENDING", excludedAmount: 5000_00 });
    expect(await reward("p2")).toMatchObject({ status: "REJECTED" });
    await expect(approveReward(admin, one.id, 15000_00)).rejects.toMatchObject({ status: 400 });
  });

  it("takes back only the refunded part of a paid reward, once, from the next payout", async () => {
    const { p, user } = await deal();
    await sync([receipt("p1", 20000_00)]);
    await ready();
    await approveReward(admin, (await reward("p1")).id);
    await payReferrer(admin, p.id, transfer(1900_00));
    expect(await sync([receipt("p1", 15000_00)])).toMatchObject({ changed: 1 });
    expect(await sync([receipt("p1", 15000_00)])).toMatchObject({ changed: 0 });
    expect((await referralOverview(user.id))!.totals.toRecover).toBe(500_00);
    await sync([receipt("p1", 15000_00), receipt("p2", 10000_00)]);
    await ready();
    await approveReward(admin, (await reward("p2")).id);
    expect(await payReferrer(admin, p.id, transfer(475_00))).toMatchObject({ grossAmount: 1000_00, recoveredAmount: 500_00, netAmount: 475_00 });
    expect((await channelStatus(p.id)).paid).toBe(1);
  });
});

describe("Regional Channel Partner", () => {
  const form = zChannelApply.parse({ territory: "South Bengaluru", address: "12, 4th Cross, Jayanagar, Bengaluru 560041", experience: "Five people in sales across the area for six years" });
  const terms = { territory: "South Bengaluru", startDate: "2027-01-01", termMonths: 12, noticeDays: 30, shareBps: 2000, commercialTerms: "As per the commission schedule.", extraTerms: "" };
  const meta = { ip: "ip", userAgent: null };

  beforeEach(async () => {
    await resetDb();
    await updateSettingsGroup("referral", { enabled: true, tdsBps: 500, channelMinShops: 2 }, null);
  });
  async function qualified() {
    const { user, p } = await referrer();
    for (let i = 0; i < 2; i++) await (await shop(p.code)).pay("STANDARD");
    await ready();
    for (const r of await db.referralReward.findMany()) await approveReward(admin, r.id);
    return { user, p };
  }

  it("needs enough approved paid shops, PAN and bank", async () => {
    const { user, p } = await referrer();
    const s = await shop(p.code);
    await s.pay("STANDARD");
    expect(await channelStatus(p.id)).toMatchObject({ paid: 0, needed: 2 }); // not approved yet
    await ready();
    await approveReward(admin, (await db.referralReward.findFirstOrThrow()).id);
    await s.pay("STANDARD"); // a renewal is the same shop
    await ready();
    await approveReward(admin, (await db.referralReward.findFirstOrThrow({ where: { status: "PENDING" } })).id);
    expect((await channelStatus(p.id)).paid).toBe(1);
    await expect(applyForChannel(user, form)).rejects.toMatchObject({ status: 400 });
  });

  it("applies once, and is appointed by signing the agreement on screen", async () => {
    const { user, p } = await qualified();
    await expect(applyForChannel(user, form)).rejects.toMatchObject({ message: expect.stringContaining("PAN") });
    await details(user);
    const two = await Promise.allSettled([applyForChannel(user, form), applyForChannel(user, form)]);
    expect(two.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const app = (await channelStatus(p.id)).application!;
    await expect(sendChannelCode(user)).rejects.toMatchObject({ status: 400 });
    await sendChannelAgreement(admin, app.id, terms);
    const first = (await channelStatus(p.id)).application!.agreementNumber!;
    await sendChannelAgreement(admin, app.id, { ...terms, noticeDays: 60 });
    const code = (await sendChannelCode(user)).devCode!;
    const sign = (number: string, c = code) => signChannel(user, { number, name: "Ref One", code: c, agree: true }, meta);
    await expect(sign(first)).rejects.toMatchObject({ status: 409 });
    const number = (await channelStatus(p.id)).application!.agreementNumber!;
    await expect(sign(number, "000000" === code ? "111111" : "000000")).rejects.toMatchObject({ status: 400 });
    await sign(number);
    expect((await channelStatus(p.id)).application).toMatchObject({ status: "ACTIVE", acceptedName: "Ref One" });
    expect((await channelPdf(user, app.id)).pdf.subarray(0, 4).toString()).toBe("%PDF");
    const other = await referrer();
    await expect(channelPdf(other.user, app.id)).rejects.toMatchObject({ status: 404 });
    await expect(withdrawChannel(user)).rejects.toMatchObject({ status: 409 });
    await closeChannel(admin, app.id, "Moved away");
    expect((await channelStatus(p.id)).application).toMatchObject({ status: "ENDED" });
  });

  it("can be declined and applied for again", async () => {
    const { user, p } = await qualified();
    await details(user);
    await applyForChannel(user, form);
    await closeChannel(admin, (await channelStatus(p.id)).application!.id, "Region already covered");
    await applyForChannel(user, form);
    await withdrawChannel(user);
    expect((await channelStatus(p.id)).application).toMatchObject({ status: "WITHDRAWN" });
  });
});
