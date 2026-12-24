import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { addToCart } from "@/server/services/cart";
import { closeChannel, openChannelLogin, zChannelLogin } from "@/server/services/channel";
import { excludeOrder, reverseRefunded } from "@/server/services/channel-commission";
import { cancelDealerPayout, dealerBalance, dealerOnboardShop, markDealerPayoutPaid, requestDealerPayout, saveDealerBank } from "@/server/services/dealer";
import { placeOrder, transitionOrder } from "@/server/services/order";
import { createRider, zRiderInput } from "@/server/services/rider";
import { updateSettingsGroup } from "@/server/services/settings";
import { deliverWithRider, fixture, resetDb } from "./helpers";

const asUser = (a: object) => a as unknown as SessionUser;
type F = Awaited<ReturnType<typeof fixture>>;
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

async function deliver(f: F) {
  await addToCart(f.customer.customerId, f.inv1.id, 2, false);
  const order = await placeOrder(f.customer, { addressId: f.customer.addressId, paymentMethod: "COD" });
  for (const to of ["SHOP_ACCEPTED", "PREPARING", "READY_FOR_PACKING", "PACKED"] as const) await transitionOrder(order.id, to, f.owner);
  await deliverWithRider(order.id, f.owner);
  const c = await db.commission.findUniqueOrThrow({ where: { orderId: order.id } });
  return { order: await db.order.findUniqueOrThrow({ where: { id: order.id } }), c };
}

/** A referrer who signed a Channel Partner agreement for 20% of our commission. */
async function partner(o: { role?: "REFERRER" | "SHOP_OWNER"; userId?: string; startDate?: string } = {}) {
  const user = o.userId
    ? await db.user.findUniqueOrThrow({ where: { id: o.userId } })
    : await db.user.create({ data: { role: o.role ?? "REFERRER", name: "Asha", email: "asha@t.in", phone: "9845011111", passwordHash: "x" } });
  const p = await db.referralPartner.create({
    data: { userId: user.id, code: "DXASHA22", termsVersion: "1.1", termsAcceptedAt: new Date(), panLast4: "234F", accountHolderName: "Asha", accountNumberEnc: "enc", accountLast4: "9012", ifsc: "HDFC0001234" },
  });
  const details = { territory: "South Bengaluru", startDate: o.startDate ?? today(), termMonths: 12, noticeDays: 30, shareBps: 2000, commercialTerms: "Paid on request.", extraTerms: "" };
  const app = await db.channelApplication.create({ data: { partnerId: p.id, territory: "South Bengaluru", address: "12, 4th Cross, Jayanagar", experience: "x", outletCount: 21, status: "ACTIVE", details, acceptedAt: new Date() } });
  return { user, p, app };
}
const login = (f: F, id: string, o: object = {}) => openChannelLogin(asUser(f.admin), id, zChannelLogin.parse(o));
const dealerOf = async (partnerId: string) => {
  const d = await db.dealer.findUniqueOrThrow({ where: { channelPartnerId: partnerId }, include: { user: true } });
  return { d, actor: asUser({ id: d.userId, role: "DEALER", name: "Asha", dealerId: d.id }) };
};
const refund = (orderId: string, amount: number, createdAt = new Date()) => db.refund.create({ data: { orderId, amount, reason: "Damaged", status: "PROCESSED", processedAt: new Date(), createdAt } });

describe("Regional Channel Partner commission", () => {
  beforeEach(async () => {
    await resetDb();
    await updateSettingsGroup("referral", { enabled: true, tdsBps: 500 }, null);
  });

  it("opens a referrer's login with their bank, region and free shops, but not another dealer's", async () => {
    const f = await fixture();
    const { user, p, app } = await partner();
    const area = await db.serviceArea.create({ data: { city: "Bengaluru", state: "Karnataka", pincodes: ["560034"] } });
    const other = await db.user.create({ data: { role: "DEALER", name: "D", email: "d@t.in", phone: "9845022222", dealer: { create: {} } }, include: { dealer: true } });
    const taken = await db.shop.create({ data: { name: "Taken", slug: "taken", contactPhone: "9845000009", referredById: p.id, dealerId: other.dealer!.id } });
    const mine = await db.shop.create({ data: { name: "Far", slug: "far", contactPhone: "9845000008", referredById: p.id } });
    expect(await login(f, app.id, { regionIds: [area.id] })).toEqual({ shops: 2, temporaryPassword: null });
    const { d } = await dealerOf(p.id);
    expect(d).toMatchObject({ userId: user.id, commissionShareBps: 2000, user: { role: "DEALER", sessionVersion: user.sessionVersion + 1 } });
    expect(await db.dealerBankAccount.findUnique({ where: { dealerId: d.id } })).toMatchObject({ accountLast4: "9012" });
    const shops = await db.shop.findMany({ where: { dealerId: d.id }, select: { id: true } });
    expect(shops.map((s) => s.id).sort()).toEqual([f.shop.id, mine.id].sort());
    expect((await db.shop.findUniqueOrThrow({ where: { id: taken.id } })).dealerId).toBe(other.dealer!.id);
    // Saving again keeps the login.
    expect(await login(f, app.id, { regionIds: [], takeShops: false })).toEqual({ shops: 0, temporaryPassword: null });
    expect(await db.dealer.count({ where: { channelPartnerId: p.id } })).toBe(1);
  });

  it("gives a shop owner a second login, and nothing for their own shop", async () => {
    const f = await fixture();
    const { p, app } = await partner({ userId: f.owner.id });
    await expect(login(f, app.id)).rejects.toMatchObject({ status: 400 });
    await expect(login(f, app.id, { email: "new@t.in", phone: "9845000001" })).rejects.toMatchObject({ status: 409 });
    expect((await login(f, app.id, { email: "new@t.in", phone: "9845033333" })).temporaryPassword).toBeTruthy();
    const { d } = await dealerOf(p.id);
    expect(d.user).toMatchObject({ role: "DEALER", email: "new@t.in" });
    expect((await db.user.findUniqueOrThrow({ where: { id: f.owner.id } })).role).toBe("SHOP_OWNER");
    expect((await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } })).dealerId).toBeNull();
    // Even when an admin assigns it by hand.
    await db.shop.update({ where: { id: f.shop.id }, data: { dealerId: d.id } });
    expect((await deliver(f)).c.dealerAmount).toBe(0);
  });

  it("needs a signed agreement, and earns nothing before it starts", async () => {
    const f = await fixture();
    const { p, app } = await partner({ startDate: "2099-01-01" });
    await db.channelApplication.update({ where: { id: app.id }, data: { status: "AGREEMENT_SENT" } });
    await expect(login(f, app.id)).rejects.toMatchObject({ status: 409 });
    await db.channelApplication.update({ where: { id: app.id }, data: { status: "ACTIVE" } });
    await login(f, app.id, { takeShops: false });
    await db.shop.update({ where: { id: f.shop.id }, data: { dealerId: (await dealerOf(p.id)).d.id } });
    expect((await deliver(f)).c.dealerAmount).toBe(0);
  });

  it("earns the flat share, loses refunds, and pays out less take-backs and TDS", async () => {
    const f = await fixture();
    const { p, app } = await partner();
    await db.shop.update({ where: { id: f.shop.id }, data: { referredById: p.id } });
    await login(f, app.id);
    const { d, actor } = await dealerOf(p.id);
    await saveDealerBank(actor, { accountHolderName: "Asha", accountNumber: "50100123456789", ifsc: "HDFC0001234", bankName: "HDFC", upiId: null });
    const a = await deliver(f);
    expect(a.c.amount).toBe(5400); // 10% of 540
    expect(a.c.dealerAmount).toBe(1080); // 20% of it
    // A refund from before delivery doesn't count; half back afterwards does, once.
    await refund(a.order.id, 1000, new Date(a.c.createdAt.getTime() - 60_000));
    await refund(a.order.id, a.order.total / 2);
    await Promise.all([reverseRefunded(a.order.id), reverseRefunded()]);
    await reverseRefunded();
    expect(await dealerBalance(d.id)).toEqual({ orders: 1, gross: 1080, toRecover: 540, amount: 540 });

    await updateSettingsGroup("referral", { tdsBps: null }, null);
    await expect(requestDealerPayout(actor)).rejects.toMatchObject({ status: 400 });
    await updateSettingsGroup("referral", { tdsBps: 500 }, null);
    const first = await requestDealerPayout(actor);
    expect(first).toMatchObject({ grossAmount: 1080, recoveredAmount: 540, tdsBps: 500, tdsAmount: 27, amount: 513 });
    await cancelDealerPayout(actor, first.id);
    expect((await dealerBalance(d.id)).amount).toBe(540);
    const paid = await requestDealerPayout(actor);
    await markDealerPayoutPaid(asUser(f.admin), paid.id, { reference: "UTR123", payoutMethod: "IMPS" });

    // The rest of the order is refunded after payment: it comes off the next payout, never more than was earned.
    await refund(a.order.id, a.order.total);
    await reverseRefunded();
    expect(await dealerBalance(d.id)).toMatchObject({ gross: 0, toRecover: 540, amount: -540 });
    const b = await deliver(f);
    await excludeOrder(asUser(f.admin), b.c.id, "Test order");
    await expect(excludeOrder(asUser(f.admin), b.c.id, "Again")).rejects.toMatchObject({ status: 409 });
    await expect(requestDealerPayout(actor)).rejects.toMatchObject({ status: 400 });
    await deliver(f);
    await deliver(f);
    expect(await requestDealerPayout(actor)).toMatchObject({ grossAmount: 3240, recoveredAmount: 1620, tdsAmount: 81, amount: 1539 });
  });

  it("ending hands back shops, riders, regions and waiting requests, and keeps earned money", async () => {
    const f = await fixture();
    const { p, app } = await partner();
    const area = await db.serviceArea.create({ data: { city: "Bengaluru", state: "Karnataka", pincodes: ["560034"] } });
    await login(f, app.id, { regionIds: [area.id] });
    const { d, actor } = await dealerOf(p.id);
    const rider = zRiderInput.parse({ name: "Ravi", email: "ravi@t.in", phone: "9845044444", password: "Rider@1234" });
    await createRider(actor, rider);
    await deliver(f);
    const s = await db.shopSettlement.create({ data: { shopId: f.shop.id, dealerId: d.id, status: "DEALER_REVIEW", periodStart: new Date(), periodEnd: new Date(), orderCount: 1, grossSales: 1, commissionAmount: 0, netPayable: 1 } });
    await closeChannel(asUser(f.admin), app.id, "Moved away");
    expect((await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } })).dealerId).toBeNull();
    expect((await db.serviceArea.findUniqueOrThrow({ where: { id: area.id } })).dealerId).toBeNull();
    expect(await db.rider.count({ where: { dealerId: d.id } })).toBe(0);
    expect(await db.shopSettlement.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "PENDING", dealerId: null });
    await expect(createRider(actor, { ...rider, email: "r2@t.in", phone: "9845055555" })).rejects.toMatchObject({ status: 403 });
    await expect(dealerOnboardShop(actor, {} as never)).rejects.toMatchObject({ status: 403 });
    expect((await dealerBalance(d.id)).amount).toBe(1080);
    expect((await deliver(f)).c).toMatchObject({ dealerId: null, dealerAmount: 0 });
  });

  it("leaves ordinary dealers as they were: refunds don't reduce their share and no TDS", async () => {
    const f = await fixture();
    const u = await db.user.create({ data: { role: "DEALER", name: "D", email: "d@t.in", phone: "9845022222", dealer: { create: { commissionShareBps: 2500 } } }, include: { dealer: true } });
    const actor = asUser({ id: u.id, role: "DEALER", dealerId: u.dealer!.id });
    await db.shop.update({ where: { id: f.shop.id }, data: { dealerId: u.dealer!.id } });
    await saveDealerBank(actor, { accountHolderName: "D", accountNumber: "50100123456789", ifsc: "HDFC0001234", bankName: null, upiId: null });
    const { order, c } = await deliver(f);
    await refund(order.id, order.total);
    await reverseRefunded();
    await expect(excludeOrder(asUser(f.admin), c.id, "No")).rejects.toMatchObject({ status: 404 });
    expect(await requestDealerPayout(actor)).toMatchObject({ amount: 1350, grossAmount: null, tdsAmount: 0 });
  });
});
