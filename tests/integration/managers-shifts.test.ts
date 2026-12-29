import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { alertLevel, alertRules, alertText } from "@/lib/alerts";
import { adjustBill, billChecks, decideRequest, reviewEvent, reviewShopAlert, saveDeviceEvents, zAdjust, type AdjustInput } from "@/server/services/bill-control";
import { addExpense, billingContext, closeDay, createCashier, daySummary, istDate, listCashiers, setCashierAccess, syncBills, updateBillingSettings, voidBill, type BillInput } from "@/server/services/billing";
import { addKhataEntry } from "@/server/services/khata";
import { planSettings } from "@/server/services/plan";
import { closeShift, listShifts, moveCash, myShift, openShift, reviewShift } from "@/server/services/shifts";
import type { StaffAccessKind } from "@/lib/staff-permissions";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const ref = () => `ref-${++n}-${Math.random().toString(36).slice(2, 10)}`;
const today = () => istDate();

async function staff(owner: SessionUser, access: StaffAccessKind, name: string, branch?: string) {
  const c = await createCashier(owner, { name, email: `ms${++n}-${Date.now()}@t.in`, password: "Counter@123", access, branch });
  const u = await db.user.findUniqueOrThrow({ where: { id: c.id }, include: { shopStaff: true } });
  const s = u.shopStaff!;
  return asUser({ id: u.id, role: "CASHIER", name: u.name, cashierShopId: s.shopId, cashierBranchId: s.branchId, staffCanBill: s.canBill, staffCanStock: s.canStock, staffCanWait: s.canWait, staffCanKitchen: s.canKitchen, staffCanManage: s.canManage });
}

async function shop(settings: Record<string, unknown> = {}) {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", ...planSettings("PRO"), ...settings } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const cashier = await staff(owner, "BILLING", "Ravi");
  const manager = await staff(owner, "MANAGER", "Meena");
  return { owner, cashier, manager, shopId: f.shop.id };
}

const bill = (rupees: number, over: Partial<BillInput> = {}): BillInput => ({ clientId: ref(), billedAt: new Date(), discount: 0, paymentMode: "CASH", offline: false, items: [{ name: "Thali", quantity: 1, unitPrice: rupees * 100 }], ...over });
const sell = async (u: SessionUser, rupees: number, over: Partial<BillInput> = {}) => (await syncBills(u, [bill(rupees, over)])).saved[0].id;
const adjust = (u: SessionUser, id: string, i: Omit<AdjustInput, "clientRef">) => adjustBill(u, id, zAdjust.parse({ clientRef: ref(), ...i }));
const refund = (u: SessionUser, id: string, rupees: number) => adjust(u, id, { type: "REFUND", amount: rupees * 100, reason: "Food was cold" });
const start = (u: SessionUser, rupees = 1000) => openShift(u, { openingCash: rupees * 100, clientRef: ref() });
const count = (u: SessionUser, id: string, rupees: number, reason?: string) => closeShift(u, id, { countedCash: rupees * 100, reason });
const checks = (u: SessionUser) => billChecks(u, { from: today(), to: today() });
const told = (userId: string, title?: RegExp) => db.notification.findMany({ where: { userId } }).then((r) => r.filter((x) => !title || title.test(x.title)));

describe("managers", () => {
  beforeEach(resetDb);

  it("approve for their outlet within the owner's limit, and are asked only then", async () => {
    const r = await shop({ managerLimit: 50_000 });
    const [small, big] = [await sell(r.cashier, 1000), await sell(r.cashier, 1000)];
    const a = await refund(r.cashier, small, 500);
    expect(await told(r.manager.id, /Refund/)).toHaveLength(1);
    const b = await refund(r.cashier, big, 501);
    expect(await told(r.manager.id, /Refund/)).toHaveLength(1); // above the limit: the owner only
    expect(await told(r.owner.id, /Refund/)).toHaveLength(2);
    const seen = (await checks(r.manager)).pending;
    expect(seen.map((p) => [p.amount, p.blocked])).toEqual([[50_000, null], [50_100, expect.stringMatching(/Above your limit/)]]);
    await decideRequest(r.manager, a.id, { action: "approve" });
    await expect(decideRequest(r.manager, b.id, { action: "approve" })).rejects.toThrow(/Above your limit/);
    await decideRequest(r.owner, b.id, { action: "approve" });
    const ev = await db.billEvent.findMany({ where: { type: "REFUND" }, orderBy: { createdAt: "asc" } });
    expect(ev.map((e) => [e.staffName, (e.details as { byOwner: boolean }).byOwner])).toEqual([["Meena", false], ["Owner", true]]);
  });

  it("can't answer their own request, and small refunds on one bill add up", async () => {
    const r = await shop({ managerLimit: 50_000 });
    const own = await sell(r.manager, 300);
    const mine = await refund(r.manager, own, 100);
    expect(mine.status).toBe("PENDING"); // no straight-through like the owner
    await expect(decideRequest(r.manager, mine.id, { action: "approve" })).rejects.toThrow(/Someone else/);
    expect(await told(r.manager.id, /Refund/)).toHaveLength(0);
    const other = await staff(r.owner, "MANAGER", "Second");
    await decideRequest(other, mine.id, { action: "approve" });

    const id = await sell(r.cashier, 1000);
    await decideRequest(r.manager, (await refund(r.cashier, id, 300)).id, { action: "approve" });
    const more = await refund(r.cashier, id, 300);
    await expect(decideRequest(r.manager, more.id, { action: "approve" })).rejects.toThrow(/Above your limit/);
  });

  it("see and decide only at their own outlet, and change no rules or logins", async () => {
    const r = await shop({ managerLimit: 1_000_000 });
    const b = await db.shopBranch.create({ data: { shopId: r.shopId, name: "Banjara Hills" } });
    const [there, thereManager] = [await staff(r.owner, "BILLING", "Far", b.id), await staff(r.owner, "MANAGER", "Far manager", b.id)];
    const q = await refund(there, await sell(there, 700), 100);
    expect((await checks(r.manager)).pending).toHaveLength(0);
    expect((await checks(r.manager)).totals.billed).toBe(0);
    expect((await billChecks(r.manager, { from: today(), to: today(), allBranches: true })).totals.billed).toBe(0);
    await expect(decideRequest(r.manager, q.id, { action: "approve" })).rejects.toThrow(/not found/i);
    expect((await checks(thereManager)).pending).toHaveLength(1);
    await expect(updateBillingSettings(r.manager, { managerLimit: 9_999_999 })).rejects.toThrow(/owner/);
    await expect(listCashiers(r.manager)).rejects.toThrow(/owner/);
    await expect(voidBill(r.manager, await sell(r.cashier, 50), "x")).rejects.toThrow(/owner/);
    await expect(checks(r.cashier)).rejects.toThrow(/manager or the shop owner/);
  });

  it("don't tick off their own marked activity; access and rule changes are on the record", async () => {
    const r = await shop({ billControls: false, discountLimitBps: 500 });
    await sell(r.manager, 1000, { discount: 20_000, adjustReason: "Friend", offline: true });
    const ev = (await checks(r.manager)).events.find((e) => e.flagged)!;
    expect(ev.own).toBe(true);
    await expect(reviewEvent(r.manager, ev.id, null)).rejects.toThrow(/not yours/);
    await reviewEvent(r.owner, ev.id, null);
    await setCashierAccess(r.owner, r.cashier.id, "MANAGER");
    expect((await listCashiers(r.owner)).find((c) => c.id === r.cashier.id)?.permissions).toEqual({ bill: true, stock: true, wait: false, kitchen: false, manage: true });
    await updateBillingSettings(r.owner, { managerLimit: 100_000 });
    await updateBillingSettings(r.owner, { managerLimit: 100_000 }); // nothing changed: nothing written
    const types = (await db.billEvent.findMany({ where: { type: { in: ["ACCESS_CHANGED", "RULES_CHANGED"] } }, orderBy: { createdAt: "asc" } })).map((e) => [e.type, e.details]);
    expect(types).toEqual([
      ["ACCESS_CHANGED", { person: "Ravi", was: "BILLING", now: "MANAGER" }],
      ["RULES_CHANGED", { was: { managerLimit: 50_000 }, now: { managerLimit: 100_000 } }],
    ]);
  });
});

describe("cash shifts", () => {
  beforeEach(resetDb);

  it("staff open one before billing; the drawer adds up from everything that moved cash", async () => {
    const r = await shop({ cashShifts: true });
    expect((await billingContext(r.cashier)).shift).toEqual({ needed: true, openedAt: null });
    await expect(sell(r.cashier, 100)).rejects.toThrow(/Open your shift/);
    await expect(addExpense(r.cashier, { date: today(), category: "Gas", amount: 100, paymentMode: "CASH" })).rejects.toThrow(/Open your shift/);
    await sell(r.owner, 100); // the owner may bill without one
    const s = await start(r.cashier, 1000);
    expect((await start(r.cashier, 5)).id).toBe(s.id); // already open
    await sell(r.cashier, 500);
    await sell(r.cashier, 300, { paymentMode: "UPI" });
    await sell(r.cashier, 400, { paymentMode: "CREDIT", khata: { customerId: null, name: "Raju", phone: null, paidNow: 15_000, paidMode: "CASH" } });
    const raju = await db.khataCustomer.findFirstOrThrow({ where: { name: "Raju" } });
    await addKhataEntry(r.cashier, raju.id, { type: "PAYMENT", amount: 5_000, paymentMode: "CASH" });
    await addExpense(r.cashier, { date: today(), category: "Gas", amount: 7_000, paymentMode: "CASH" });
    await moveCash(r.cashier, { type: "IN", amount: 20_000, reason: "Change from bank", clientRef: ref() });
    const out = { type: "OUT" as const, amount: 60_000, reason: "Given to the owner", clientRef: ref() };
    await moveCash(r.cashier, out);
    await moveCash(r.cashier, out); // tapped twice
    const back = await refund(r.cashier, await sell(r.cashier, 200), 80);
    await decideRequest(r.manager, back.id, { action: "approve" }); // the cash leaves the cashier's drawer
    // 1000 + 500 + 150 + 50 - 70 + 200 - 600 + 200 - 80
    const mine = await myShift(r.cashier);
    expect(mine.open).toMatchObject({ bills: 4, openingCash: 100_000 });
    expect(JSON.stringify(mine.open)).not.toMatch(/expected/i); // not told before counting
    expect((await listShifts(r.manager, { from: today(), to: today(), branchId: null }))[0]).toMatchObject({ expected: 135_000, canReview: false, canClose: true });
    expect(await count(r.cashier, s.id, 1350)).toMatchObject({ closed: true, difference: 0 });
    expect(await db.billEvent.count({ where: { type: "SHIFT_DIFF" } })).toBe(0);
    await expect(sell(r.cashier, 100)).rejects.toThrow(/Open your shift/);
    // The day's cash: what was earned, the owner's 100 too. Opening cash and cash moved in or out isn't earned.
    expect((await daySummary(r.shopId, today(), null)).expectedCash).toBe(85_000);
  });

  it("a difference needs a reason and keeps the first count; someone else checks it", async () => {
    const r = await shop({ cashShifts: true });
    const s = await start(r.cashier, 100);
    await sell(r.cashier, 200);
    expect(await count(r.cashier, s.id, 250)).toEqual({ closed: false, difference: -5_000, expected: 30_000 });
    expect(await count(r.cashier, s.id, 260)).toMatchObject({ closed: false });
    expect(await count(r.cashier, s.id, 300)).toMatchObject({ closed: true, difference: 0 }); // "found" it after being told
    const [ev] = await db.billEvent.findMany({ where: { type: "SHIFT_DIFF" } });
    expect(ev).toMatchObject({ flagged: true, details: { firstCount: 25_000, counted: 30_000, difference: 0 } });
    await expect(count(r.cashier, s.id, 300)).rejects.toThrow(/already closed/);

    const m = await start(r.manager, 0);
    expect((await listShifts(r.manager, { from: today(), to: today(), branchId: null })).find((x) => x.id === m.id)?.expected).toBeNull();
    await count(r.manager, m.id, 10, "Found in the drawer");
    await expect(reviewShift(r.manager, m.id, null)).rejects.toThrow(/Someone else/);
    await expect(reviewShift(r.cashier, m.id, null)).rejects.toThrow(/manager/);
    await reviewShift(r.manager, s.id, "Spoke to Ravi");
    await reviewShift(r.owner, m.id, null);
    await expect(reviewShift(r.owner, m.id, null)).rejects.toThrow(/Already checked/);
    // The database keeps it that way.
    await expect(db.cashShift.update({ where: { id: s.id }, data: { countedCash: 1 } })).rejects.toThrow();
    await expect(db.cashShift.delete({ where: { id: s.id } })).rejects.toThrow();
  });

  it("another cashier can't close it, a manager can; only managers and the owner close the day", async () => {
    const r = await shop({ cashShifts: true });
    const other = await staff(r.owner, "BILLING", "Asha");
    const s = await start(r.cashier, 100);
    await sell(r.cashier, 50);
    await expect(closeDay(r.manager, { date: today() })).rejects.toThrow(/Close Ravi's shift first/);
    await expect(count(other, s.id, 100)).rejects.toThrow(/Only the person/);
    expect(await count(r.manager, s.id, 130, "Left early")).toMatchObject({ closed: true, difference: -2_000 });
    expect(await db.billEvent.findFirst({ where: { type: "SHIFT_DIFF" } })).toMatchObject({ staffName: "Meena", details: { person: "Ravi" } });
    await expect(closeDay(r.cashier, { date: today(), countedCash: 0 })).rejects.toThrow(/manager or the owner/);
    // The day takes over how the drawers came out; a figure sent by an older screen is ignored.
    expect(await closeDay(r.manager, { date: today(), countedCash: 0 })).toMatchObject({ expectedCash: 5_000, countedCash: 3_000 });
  });

  it("two phones opening at once make one shift; bills saved while closing are counted or refused, never lost", async () => {
    const r = await shop({ cashShifts: true });
    for (let round = 0; round < 8; round++) {
      const ids = await Promise.all([1, 2, 3].map(() => start(r.cashier, 0)));
      expect(new Set(ids.map((i) => i.id)).size).toBe(1);
      const id = ids[0].id;
      const [closed, ...sales] = await Promise.allSettled([count(r.cashier, id, 0, "Counting now"), ...Array.from({ length: 6 }, () => sell(r.cashier, 10))]);
      expect(closed.status).toBe("fulfilled");
      const saved = sales.filter((x) => x.status === "fulfilled").length;
      for (const x of sales) if (x.status === "rejected") expect(String(x.reason)).toMatch(/Open your shift/);
      const s = await db.cashShift.findUniqueOrThrow({ where: { id } });
      expect(await db.bill.count({ where: { shiftId: id } })).toBe(saved);
      expect(s.expectedCash).toBe(saved * 1000);
    }
  });

  it("bills made without internet go to the shift they were made in, even after it was counted; with none open they're marked", async () => {
    const r = await shop({ cashShifts: true });
    const made = new Date(Date.now() - 3 * 3_600_000);
    await sell(r.cashier, 90, { offline: true, billedAt: made });
    expect(await db.billEvent.findFirst({ where: { type: "NO_SHIFT" } })).toMatchObject({ flagged: true, amount: 9_000 });
    const s = await start(r.cashier, 0);
    const during = new Date();
    await count(r.cashier, s.id, 0);
    await sell(r.cashier, 70, { offline: true, billedAt: during });
    const [row] = await listShifts(r.owner, { from: today(), to: today(), branchId: null });
    expect(row).toMatchObject({ expected: 0, late: 7_000 }); // the count stays as it was, with the late cash shown
  });

  it("cancelling a cash bill after its shift was counted takes the cash from the drawer it's given back from, once", async () => {
    const r = await shop({ cashShifts: true, managerLimit: 100_000 });
    const s1 = await start(r.cashier, 0);
    const [a, b] = [await sell(r.cashier, 100), await sell(r.cashier, 50)];
    const cancel = async (id: string) => decideRequest(r.manager, (await adjust(r.cashier, id, { type: "CANCEL", reason: "Wrong table" })).id, { action: "approve" });
    await cancel(b); // same shift: it just stops counting
    expect(await count(r.cashier, s1.id, 100)).toMatchObject({ closed: true, difference: 0 });
    const s2 = await start(r.cashier, 500);
    await cancel(a);
    expect(await count(r.cashier, s2.id, 400)).toMatchObject({ closed: true, difference: 0 });
    expect((await daySummary(r.shopId, today(), null)).expectedCash).toBe(0);
  });

  it("off: nothing changes at the counter", async () => {
    const r = await shop();
    expect((await billingContext(r.cashier)).shift).toBeNull();
    await sell(r.cashier, 100);
    await expect(start(r.cashier)).rejects.toThrow(/aren't switched on/);
    await closeDay(r.cashier, { date: today(), countedCash: 10_000 });
    expect(await db.billEvent.count()).toBe(0);
  });
});

describe("alerts", () => {
  beforeEach(resetDb);

  it("work out levels, thresholds and words", () => {
    expect([99, 100, 199, 200, 400].map((v) => alertLevel(v, 100))).toEqual([-1, 0, 0, 1, 2]);
    expect(alertRules({ discounts: 500, refunds: null, takenOff: "x" })).toMatchObject({ discounts: 500, refunds: null, takenOff: 5, reprints: 3 });
    expect(alertText({ rule: "cashDiff", value: -15_000, staffName: "Ravi" })).toBe("Ravi's drawer was ₹150 short");
  });

  it("are raised once, again when the figure doubles, and never about the owner or to the person", async () => {
    const r = await shop({ alertsOn: true, alertRules: { discounts: 10_000, discountRate: null } });
    const give = (u: SessionUser, rupees: number) => sell(u, 1000, { discount: rupees * 100 });
    await give(r.cashier, 60);
    expect(await db.shopAlert.count()).toBe(0);
    await give(r.cashier, 60);
    await give(r.cashier, 10);
    expect(await db.shopAlert.findMany()).toMatchObject([{ rule: "discounts", staffName: "Ravi", value: 12_000 }]);
    await give(r.cashier, 100); // 230: doubled
    expect(await db.shopAlert.count()).toBe(2);
    await give(r.owner, 900);
    await give(r.manager, 500);
    const all = await db.shopAlert.findMany({ orderBy: { createdAt: "asc" } });
    expect(all.map((a) => a.staffName)).toEqual(["Ravi", "Ravi", "Meena"]);
    expect([(await told(r.owner.id, /Worth a look/)).length, (await told(r.manager.id, /Worth a look/)).length]).toEqual([3, 2]);
    // A manager neither sees nor ticks off the one about themselves.
    expect((await checks(r.manager)).alerts).toHaveLength(2);
    await expect(reviewShopAlert(r.manager, all[2].id, null)).rejects.toThrow(/not yours/);
    await reviewShopAlert(r.manager, all[0].id, "Festival offer");
    expect((await checks(r.owner)).alerts.filter((a) => !a.reviewedBy)).toHaveLength(2);
    await expect(db.shopAlert.delete({ where: { id: all[0].id } })).rejects.toThrow();
  });

  it("cover reprints, items taken off, refunds, approvals, short drawers and bills without a shift", async () => {
    const r = await shop({ alertsOn: true, cashShifts: true, managerLimit: 1_000_000, alertRules: { takenOff: 2, refunds: 10_000, approvals: 1, reprints: 2, cashDiff: 5_000 } });
    await sell(r.cashier, 90, { offline: true });
    const s = await start(r.cashier, 0);
    const id = await sell(r.cashier, 500);
    const device = (type: "REPRINT" | "CART_CLEARED") => saveDeviceEvents(r.cashier, { events: [1, 2].map(() => ({ clientRef: ref(), type, at: new Date(), ...(type === "REPRINT" ? { billRef: id } : { amount: 100 }) })) });
    await device("REPRINT");
    await device("CART_CLEARED");
    await decideRequest(r.manager, (await refund(r.cashier, id, 100)).id, { action: "approve" });
    await count(r.cashier, s.id, 300, "Don't know");
    const got = (await db.shopAlert.findMany()).map((a) => `${a.rule}:${a.value}`).sort();
    expect(got).toEqual(["approvals:1", "cashDiff:-10000", "noShift:1", "refunds:10000", "reprints:2", "takenOff:2"]);
  });

  it("off: nothing is raised", async () => {
    const r = await shop({ alertRules: { discounts: 100 } });
    await sell(r.cashier, 1000, { discount: 50_000 });
    expect(await db.shopAlert.count()).toBe(0);
  });
});
