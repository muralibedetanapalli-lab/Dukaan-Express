import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { billFingerprint, removedFromOrder } from "@/lib/bill-checks";
import { adjustBill, askApproval, billChecks, decideRequest, getApproval, reviewEvent, saveDeviceEvents, zAdjust, type AdjustInput } from "@/server/services/bill-control";
import { billingReport, closeDay, createCashier, daySummary, istDate, syncBills, updateBillingSettings, voidBill, type BillInput } from "@/server/services/billing";
import { planSettings } from "@/server/services/plan";
import { addOrderItems, addTables, changeOrderItem, openOrder, orderForBill, sendKot, tableFloor, updateOrder } from "@/server/services/restaurant";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const ref = () => `ref-${++n}-${Math.random().toString(36).slice(2, 10)}`;

async function staff(owner: SessionUser, access: "BILLING" | "WAITER") {
  const c = await createCashier(owner, { name: `${access} ${++n}`, email: `bc${n}-${Date.now()}@t.in`, password: "Counter@123", access });
  const u = await db.user.findUniqueOrThrow({ where: { id: c.id }, include: { shopStaff: true } });
  const s = u.shopStaff!;
  return asUser({ id: u.id, role: "CASHIER", name: u.name, cashierShopId: s.shopId, cashierBranchId: s.branchId, staffCanBill: s.canBill, staffCanStock: s.canStock, staffCanWait: s.canWait, staffCanKitchen: s.canKitchen });
}

async function restaurant(controls = true) {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", ...planSettings("PRO"), billControls: controls } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const cashier = await staff(owner, "BILLING");
  const dosa = await db.menuItem.create({ data: { shopId: f.shop.id, name: "Masala Dosa", category: "Tiffin", price: 6000 } });
  const tea = await db.menuItem.create({ data: { shopId: f.shop.id, name: "Tea", category: "Drinks", price: 2000 } });
  return { f, owner, cashier, dosa, tea, shopId: f.shop.id };
}
type R = Awaited<ReturnType<typeof restaurant>>;

const bill = (over: Partial<BillInput> = {}): BillInput => ({
  clientId: ref(),
  billedAt: new Date(),
  discount: 0,
  paymentMode: "CASH",
  offline: false,
  items: [{ name: "Thali", quantity: 1, unitPrice: 100000 }],
  ...over,
});
const events = (shopId: string, type?: string) => db.billEvent.findMany({ where: { shopId, ...(type ? { type } : {}) }, orderBy: { createdAt: "asc" } });
const adjust = (u: SessionUser, id: string, i: Omit<AdjustInput, "clientRef"> & { clientRef?: string }) => adjustBill(u, id, zAdjust.parse({ clientRef: ref(), ...i }));

/** A table with 2 dosas and a tea (₹140). */
async function table(r: R) {
  await addTables(r.owner, { prefix: "T", from: ++n, count: 1, area: "Hall", seats: 4 });
  const t = (await tableFloor(r.owner)).tables.find((x) => !x.order)!;
  const { id } = await openOrder(r.cashier, { tableId: t.id });
  await addOrderItems(r.cashier, id, { items: [{ source: "menu", refId: r.dosa.id, quantity: 2 }, { source: "menu", refId: r.tea.id, quantity: 1 }] });
  return id;
}
const dosas = (r: R, quantity: number) => ({ menuItemId: r.dosa.id, name: "Masala Dosa", quantity, unitPrice: 6000 });
const teas = (r: R, quantity: number) => ({ menuItemId: r.tea.id, name: "Tea", quantity, unitPrice: 2000 });

describe("bill checks", () => {
  beforeEach(resetDb);

  it("compares a table's bill with its order, item by item", () => {
    const order = [
      { name: "Dosa", quantity: 1, unitPrice: 6000 },
      { name: "Dosa", quantity: 1, unitPrice: 6000 },
      { name: "Tea", quantity: 1, unitPrice: 2000 },
    ];
    expect(removedFromOrder(order, [{ name: "Dosa", quantity: 2, unitPrice: 6000 }, { name: "Tea", quantity: 2, unitPrice: 2000 }])).toEqual([]);
    // Something else added doesn't cover for the item taken off; a lower price counts too.
    expect(removedFromOrder(order, [{ name: "Dosa", quantity: 1, unitPrice: 6000 }, { name: "Water", quantity: 1, unitPrice: 9000 }, { name: "Tea", quantity: 1, unitPrice: 500 }])).toEqual([
      { name: "Dosa", variant: null, ordered: 2, billed: 1, amount: 6000 },
      { name: "Tea", variant: null, ordered: 1, billed: 1, amount: 1500 },
    ]);
  });

  it("staff give up to the limit with a reason; more needs the owner, for that one bill only", async () => {
    const { owner, cashier, shopId } = await restaurant();
    await expect(syncBills(cashier, [bill({ discount: 5000 })])).rejects.toMatchObject({ status: 400 });
    await syncBills(cashier, [bill({ discount: 5000, adjustReason: "Regular customer" })]);
    const b = bill({ discount: 20000, adjustReason: "Friend" });
    await expect(syncBills(cashier, [b])).rejects.toMatchObject({ status: 409 });

    const ask = { billClientId: b.clientId, clientRef: ref(), items: b.items, discount: 20000, reason: "Friend" };
    const r = await askApproval(cashier, ask);
    expect(r).toMatchObject({ status: "PENDING", amount: 20000, originalTotal: 100000, proposedTotal: 80000 });
    expect((await askApproval(cashier, ask)).id).toBe(r.id); // sent twice
    expect(await db.notification.count({ where: { userId: owner.id } })).toBe(1);
    await expect(syncBills(cashier, [{ ...b, approvalId: r.id }])).rejects.toMatchObject({ status: 409 }); // not answered yet
    await expect(decideRequest(cashier, r.id, { action: "approve" })).rejects.toMatchObject({ status: 403 });
    await decideRequest(owner, r.id, { action: "approve" });
    await expect(decideRequest(owner, r.id, { action: "reject" })).rejects.toMatchObject({ status: 409 });
    expect((await getApproval(cashier, r.id)).status).toBe("APPROVED");

    // Not for another bill, other items, or a bigger discount.
    await expect(syncBills(cashier, [bill({ discount: 20000, adjustReason: "x", approvalId: r.id })])).rejects.toMatchObject({ status: 409 });
    await expect(syncBills(cashier, [{ ...b, items: [{ name: "Thali", quantity: 2, unitPrice: 50000 }], approvalId: r.id }])).rejects.toMatchObject({ status: 409 });
    await expect(syncBills(cashier, [{ ...b, discount: 30000, approvalId: r.id }])).rejects.toMatchObject({ status: 409 });
    const saved = await syncBills(cashier, [{ ...b, approvalId: r.id }]);
    expect(await db.billRequest.findUnique({ where: { id: r.id } })).toMatchObject({ billId: saved.saved[0].id, selfApproved: false });

    // The owner can give any discount; it's recorded as theirs.
    await syncBills(owner, [bill({ discount: 50000, adjustReason: "Family" })]);
    const ev = await events(shopId, "DISCOUNT");
    expect(ev.map((e) => [e.amount, e.flagged, e.requestId])).toEqual([[5000, false, null], [20000, false, r.id], [50000, false, null]]);
    expect(ev[2].details).toMatchObject({ byOwner: true });
  });

  it("a declined or withdrawn request can't be used", async () => {
    const { owner, cashier, shopId } = await restaurant();
    const b = bill({ discount: 20000, adjustReason: "Friend" });
    const ask = () => askApproval(cashier, { billClientId: b.clientId, clientRef: ref(), items: b.items, discount: 20000, reason: "Friend" });
    const r1 = await ask();
    await decideRequest(owner, r1.id, { action: "reject", note: "No" });
    await expect(syncBills(cashier, [{ ...b, approvalId: r1.id }])).rejects.toMatchObject({ status: 409 });
    const r2 = await ask();
    await decideRequest(cashier, r2.id, { action: "withdraw" });
    await expect(decideRequest(owner, r2.id, { action: "approve" })).rejects.toMatchObject({ status: 409 });
    expect(await db.bill.count()).toBe(0);
    expect((await events(shopId)).map((e) => e.type)).toEqual(["REQUEST_REJECTED"]);
  });

  it("bills made offline, by an older app, or with checks off are saved and marked for the owner", async () => {
    const { owner, cashier, shopId } = await restaurant();
    await syncBills(cashier, [bill({ discount: 20000, offline: true }), bill({ discount: 20000, offline: undefined })]);
    await updateBillingSettings(owner, { billControls: false });
    const r = await syncBills(cashier, [bill({ discount: 20000 }), bill({ discount: 1000 })]);
    expect(r.controls).toEqual({ on: false, limitBps: 500 });
    expect((await events(shopId, "DISCOUNT")).map((e) => e.flagged)).toEqual([true, true, true, false]);
    expect(await events(shopId, "RULES_CHANGED")).toHaveLength(1);
    const c = await billChecks(owner, { from: istDate(), to: istDate(), onlyFlagged: true });
    expect([c.toCheck, c.events.length]).toEqual([3, 3]);
    await reviewEvent(owner, c.events[0].id, "ok");
    await expect(reviewEvent(owner, c.events[0].id, null)).rejects.toMatchObject({ status: 409 });
    expect((await billChecks(owner, { from: istDate(), to: istDate() })).toCheck).toBe(2);
  });

  it("a table's bill can't leave out ordered items without the owner", async () => {
    const r = await restaurant();
    const { owner, cashier, shopId } = r;
    const o1 = await table(r);
    const b = bill({ tableOrderId: o1, items: [dosas(r, 1), teas(r, 1)], adjustReason: "One dosa sent back" });
    await expect(syncBills(cashier, [b])).rejects.toThrow(/needs approval/);
    expect((await db.tableOrder.findUniqueOrThrow({ where: { id: o1 } })).status).toBe("OPEN");
    const a = await askApproval(cashier, { billClientId: b.clientId, clientRef: ref(), tableOrderId: o1, items: b.items, discount: 0, reason: "One dosa sent back" });
    expect(a).toMatchObject({ kind: "TABLE_LOWER", originalTotal: 14000, proposedTotal: 8000, amount: 6000 });
    await decideRequest(owner, a.id, { action: "approve" });
    // The waiter adds a tea meanwhile: the approval was for less than this bill now leaves out.
    await addOrderItems(cashier, o1, { items: [{ source: "menu", refId: r.tea.id, quantity: 1 }] });
    await expect(syncBills(cashier, [{ ...b, approvalId: a.id }])).rejects.toMatchObject({ status: 409 });
    const extra = (await orderForBill(cashier, o1)).items.length;
    expect(extra).toBe(3);
    const last = await db.tableOrderItem.findFirstOrThrow({ where: { orderId: o1, name: "Tea" }, orderBy: { createdAt: "desc" } });
    await changeOrderItem(cashier, o1, last.id, { quantity: 0 });
    await syncBills(cashier, [{ ...b, approvalId: a.id }]);
    expect(await db.bill.findFirst({ where: { clientId: b.clientId } })).toMatchObject({ total: 8000, orderTotal: 14000, adjustReason: "One dosa sent back" });
    const [lower] = await events(shopId, "TABLE_LOWER");
    expect(lower).toMatchObject({ amount: 6000, flagged: false, requestId: a.id });

    // The full order needs nothing.
    const o2 = await table(r);
    await syncBills(cashier, [bill({ tableOrderId: o2, items: [dosas(r, 2), teas(r, 1)] })]);
    // Offline and lower: saved, marked.
    const o3 = await table(r);
    await syncBills(cashier, [bill({ tableOrderId: o3, items: [dosas(r, 1)], offline: true })]);
    expect((await events(shopId, "TABLE_LOWER")).map((e) => [e.amount, e.flagged])).toEqual([[6000, false], [8000, true]]);
  });

  it("one table order makes one bill, even from two devices at once", async () => {
    const r = await restaurant(false);
    const { owner, cashier, shopId } = r;
    const o = await table(r);
    const full = () => bill({ tableOrderId: o, items: [dosas(r, 2), teas(r, 1)], offline: undefined });
    const [a, b] = [full(), full()];
    const both = await Promise.allSettled([syncBills(cashier, [a]), syncBills(owner, [b])]);
    expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = both[0].status === "rejected" ? a : b;
    await expect(syncBills(cashier, [lost])).rejects.toThrow(/already billed \(bill no\. \d+\)/);
    await expect(syncBills(cashier, [lost])).rejects.toMatchObject({ status: 409 });
    expect(await db.bill.count()).toBe(1);
    expect(await events(shopId, "TABLE_DUPLICATE")).toHaveLength(1); // trying again isn't recorded again
    // The saved one can still be re-sent, and after it's cancelled the table can be billed again.
    const won = lost === a ? b : a;
    const again = await syncBills(cashier, [won]);
    expect(again.saved[0].duplicate).toBe(true);
    await voidBill(owner, again.saved[0].id, "Wrong payment mode");
    await syncBills(cashier, [lost]);
    expect(await db.bill.count({ where: { status: "PAID" } })).toBe(1);
  });

  it("T05: ₹1,000 paid, ₹200 off approved later: all three amounts stay visible", async () => {
    const { owner, cashier, shopId } = await restaurant();
    const { saved } = await syncBills(cashier, [bill({ cashReceived: 100000 })]);
    const id = saved[0].id;
    const clientRef = ref();
    const q = await adjust(cashier, id, { type: "REFUND", amount: 20000, reason: "Dish was cold", clientRef });
    expect(q.status).toBe("PENDING");
    expect((await adjust(cashier, id, { type: "REFUND", amount: 20000, reason: "Dish was cold", clientRef })).id).toBe(q.id);
    await expect(adjust(cashier, id, { type: "CANCEL", reason: "Again" })).rejects.toMatchObject({ status: 409 });
    expect((await daySummary(shopId, istDate(), null)).expectedCash).toBe(100000); // asking changes nothing
    // Approved twice at once: one refund.
    const done = await Promise.allSettled([decideRequest(owner, q.id, { action: "approve" }), decideRequest(owner, q.id, { action: "approve" })]);
    expect(done.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.billRefund.findMany()).toMatchObject([{ amount: 20000, paymentMode: "CASH", requestedById: cashier.id, approvedById: owner.id }]);
    expect(await db.bill.findUnique({ where: { id } })).toMatchObject({ total: 100000, status: "PAID" });
    expect(await daySummary(shopId, istDate(), null)).toMatchObject({ sales: 100000, refunds: 20000, cashRefunds: 20000, expectedCash: 80000, profit: 80000 });
    expect(await billingReport(shopId, istDate(), istDate())).toMatchObject({ sales: 100000, refunds: 20000, profit: 80000, days: [{ sales: 100000, refunds: 20000, profit: 80000 }] });
    expect((await billChecks(owner, { from: istDate(), to: istDate() })).totals).toMatchObject({ billed: 100000, refunded: 20000, net: 80000, cancelled: 0 });
    // No more than what's left, and no cancelling on top.
    await expect(adjust(owner, id, { type: "REFUND", amount: 80001, reason: "Too much" })).rejects.toMatchObject({ status: 409 });
    await expect(voidBill(owner, id, "Mistake")).rejects.toThrow(/already refunded/);
    const rest = await adjust(owner, id, { type: "REFUND", amount: 80000, reason: "All of it", paymentMode: "UPI" });
    expect(await db.billRequest.findUnique({ where: { id: rest.id } })).toMatchObject({ status: "APPROVED", selfApproved: true });
    expect((await daySummary(shopId, istDate(), null)).expectedCash).toBe(80000);
  });

  it("declining a refund changes no money; cancelling by request cancels the bill", async () => {
    const { owner, cashier, shopId } = await restaurant();
    const { saved } = await syncBills(cashier, [bill()]);
    const q = await adjust(cashier, saved[0].id, { type: "REFUND", amount: 1000, reason: "Asked nicely" });
    await decideRequest(owner, q.id, { action: "reject" });
    expect(await db.billRefund.count()).toBe(0);
    expect((await daySummary(shopId, istDate(), null)).profit).toBe(100000);
    const c = await adjust(cashier, saved[0].id, { type: "CANCEL", reason: "Billed twice" });
    await decideRequest(owner, c.id, { action: "approve" });
    expect(await db.bill.findUnique({ where: { id: saved[0].id } })).toMatchObject({ status: "VOID", voidReason: "Billed twice", voidedById: owner.id });
    expect((await events(shopId)).map((e) => e.type)).toEqual(["REQUEST_REJECTED", "BILL_CANCELLED"]);
    expect((await billChecks(owner, { from: istDate(), to: istDate() })).totals).toMatchObject({ billed: 100000, cancelled: 100000, net: 0 });
  });

  it("refunds by item share the bill's discount, go back to stock, and can't exceed the bill", async () => {
    const f = await fixture({ stock: 20 });
    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BOTH" } });
    const owner = asUser({ ...f.owner, name: "Owner" });
    const { saved } = await syncBills(owner, [bill({ items: [{ inventoryId: f.inv1.id, name: "Atta 5kg", quantity: 3, unitPrice: 27000 }], discount: 8100 })]);
    const item = await db.billItem.findFirstOrThrow({ where: { billId: saved[0].id } });
    const lines = (quantity: number) => [{ billItemId: item.id, quantity }];
    await adjust(owner, saved[0].id, { type: "REFUND", lines: lines(1), reason: "Returned", restock: true });
    expect(await db.billRefund.findFirst()).toMatchObject({ amount: 24300, restocked: true }); // 270 less 10%
    expect((await db.shopInventory.findUniqueOrThrow({ where: { id: f.inv1.id } })).stock).toBe(18);
    await expect(adjust(owner, saved[0].id, { type: "REFUND", lines: lines(2.5), reason: "Returned" })).rejects.toMatchObject({ status: 409 });
    await adjust(owner, saved[0].id, { type: "REFUND", lines: lines(2), reason: "Returned" });
    expect((await db.billRefund.aggregate({ _sum: { amount: true } }))._sum.amount).toBe(72900);
    expect((await db.shopInventory.findUniqueOrThrow({ where: { id: f.inv1.id } })).stock).toBe(18);
  });

  it("a khata bill's refund comes off the khata, not the cash drawer", async () => {
    const { owner, cashier, shopId } = await restaurant();
    const { saved } = await syncBills(cashier, [bill({ paymentMode: "CREDIT", khata: { name: "Raju", phone: "9876543210", paidNow: 30000, paidMode: "CASH" } })]);
    await adjust(owner, saved[0].id, { type: "REFUND", amount: 20000, reason: "Returned", paymentMode: "CASH" });
    expect((await db.khataCustomer.findFirstOrThrow()).balance).toBe(50000);
    expect(await daySummary(shopId, istDate(), null)).toMatchObject({ refunds: 20000, cashRefunds: 0, expectedCash: 30000, collected: 30000 });
  });

  it("items taken off a table's order leave a record; the kitchen's need a reason", async () => {
    const r = await restaurant();
    const { cashier, shopId } = r;
    const o = await table(r);
    const items = await db.tableOrderItem.findMany({ where: { orderId: o }, orderBy: { name: "asc" } }); // dosa, tea
    await changeOrderItem(cashier, o, items[0].id, { quantity: 1 });
    await changeOrderItem(cashier, o, items[1].id, { quantity: 0 });
    await sendKot(cashier, o);
    await expect(changeOrderItem(cashier, o, items[0].id, { quantity: 0 })).rejects.toMatchObject({ status: 400 });
    await changeOrderItem(cashier, o, items[0].id, { quantity: 0, reason: "Not available" });
    expect((await events(shopId)).map((e) => [e.type, e.amount, e.reason])).toEqual([["ITEM_REMOVED", 6000, null], ["ITEM_REMOVED", 2000, null], ["ITEM_CANCELLED", 6000, "Not available"]]);
    const o2 = await table(r);
    await sendKot(cashier, o2);
    await updateOrder(cashier, o2, { action: "cancel", reason: "Guests left" });
    expect((await events(shopId, "ORDER_CANCELLED"))[0]).toMatchObject({ amount: 14000, flagged: true, reason: "Guests left" });
  });

  it("holds removed, dropped bills, reprints and a changed cash count are recorded once", async () => {
    const { owner, cashier, shopId } = await restaurant();
    const b = bill();
    await syncBills(cashier, [b]);
    const sent = {
      events: [
        { clientRef: ref(), type: "HELD_REMOVED" as const, at: new Date(), amount: 5000, items: [{ name: "Tea", quantity: 2, unitPrice: 2500 }] },
        { clientRef: ref(), type: "BILL_DROPPED" as const, at: new Date(), amount: 7000 },
        { clientRef: ref(), type: "REPRINT" as const, at: new Date(), billRef: b.clientId },
      ],
    };
    await saveDeviceEvents(cashier, sent);
    await saveDeviceEvents(cashier, sent);
    expect((await events(shopId)).map((e) => [e.type, e.flagged, e.billNumber])).toEqual([["HELD_REMOVED", false, null], ["BILL_DROPPED", true, null], ["REPRINT", false, 1]]);
    await closeDay(cashier, { date: istDate(), countedCash: 90000 });
    await closeDay(cashier, { date: istDate(), countedCash: 100000 });
    expect((await events(shopId, "DAY_RECLOSED"))[0]).toMatchObject({ flagged: true, details: { before: { counted: 90000, difference: -10000 }, after: { counted: 100000, difference: 0 } } });
    const c = await billChecks(owner, { from: istDate(), to: istDate(), staffId: cashier.id, type: "REPRINT" });
    expect(c.events).toHaveLength(1);
    expect(c.staff.find((s) => s.id === cashier.id)).toMatchObject({ bills: 1, billed: 100000, reprints: 1, removed: 2 });
  });

  it("T04: the database refuses edits and deletes of issued bills and records", async () => {
    const { owner, cashier, shopId } = await restaurant();
    const { saved } = await syncBills(cashier, [bill({ discount: 1000, adjustReason: "Regular" })]);
    const id = saved[0].id;
    await adjust(owner, id, { type: "REFUND", amount: 1000, reason: "Cold" });
    const refuse = async (sql: string) => expect(db.$executeRawUnsafe(sql), sql).rejects.toThrow();
    for (const t of ["Bill", "BillItem", "BillRefund", "BillRequest", "BillEvent", "AuditLog"]) await refuse(`DELETE FROM "${t}"`);
    await refuse(`UPDATE "Bill" SET "total" = 1`);
    await refuse(`UPDATE "Bill" SET "paymentMode" = 'UPI'`);
    await refuse(`UPDATE "BillItem" SET "quantity" = 2`);
    await refuse(`UPDATE "BillRefund" SET "amount" = 1`);
    await refuse(`UPDATE "BillRequest" SET "reason" = 'x'`);
    await refuse(`UPDATE "BillRequest" SET "status" = 'REJECTED'`);
    await refuse(`UPDATE "BillEvent" SET "amount" = 1`);
    await refuse(`UPDATE "BillEvent" SET "flagged" = false, "staffName" = 'x'`);
    await refuse(`UPDATE "AuditLog" SET "action" = 'x'`);
    await refuse(`INSERT INTO "BillItem" ("id","billId","name","quantity","unitPrice","lineTotal") VALUES ('x','${id}','Extra',1,1,1)`);
    await refuse(`DELETE FROM "Shop" WHERE "id" = '${shopId}'`);
    // Cancelling works once and can't be undone.
    const { saved: s2 } = await syncBills(cashier, [bill()]);
    await voidBill(owner, s2[0].id, "Mistake");
    await refuse(`UPDATE "Bill" SET "status" = 'PAID' WHERE "id" = '${s2[0].id}'`);
    // Removing a login that has history keeps the history (the link is cleared).
    const before = await db.auditLog.count();
    await db.$executeRawUnsafe(`UPDATE "AuditLog" SET "actorId" = NULL WHERE "actorId" = '${cashier.id}'`);
    expect(await db.auditLog.count()).toBe(before);
  });

  it("T08: another shop and other roles can't see, ask for or approve anything", async () => {
    const a = await restaurant();
    const other = await db.user.create({ data: { role: "SHOP_OWNER", name: "Other", email: "other@t.in", phone: "9845000099", passwordHash: "x", shopOwner: { create: {} } }, include: { shopOwner: true } });
    await db.shop.create({ data: { name: "Other Shop", slug: "other-shop", ownerId: other.shopOwner!.id, contactPhone: "9845000098", approvalStatus: "APPROVED", isActive: true, mode: "BILLING" } });
    const stranger = asUser({ id: other.id, role: "SHOP_OWNER", name: "Other", shopOwnerId: other.shopOwner!.id });
    const waiter = await staff(a.owner, "WAITER");
    const { saved } = await syncBills(a.cashier, [bill()]);
    const q = await adjust(a.cashier, saved[0].id, { type: "REFUND", amount: 1000, reason: "Cold" });
    await expect(getApproval(stranger, q.id)).rejects.toMatchObject({ status: 404 });
    await expect(decideRequest(stranger, q.id, { action: "approve" })).rejects.toMatchObject({ status: 404 });
    await expect(adjust(stranger, saved[0].id, { type: "CANCEL", reason: "Mine now" })).rejects.toMatchObject({ status: 404 });
    await expect(adjust(waiter, saved[0].id, { type: "CANCEL", reason: "Mistake" })).rejects.toMatchObject({ status: 403 });
    await expect(billChecks(a.cashier, { from: istDate(), to: istDate() })).rejects.toMatchObject({ status: 403 });
    await expect(updateBillingSettings(a.cashier, { billControls: false })).rejects.toMatchObject({ status: 403 });
    const mine = await billChecks(stranger, { from: istDate(), to: istDate() });
    expect([mine.pending.length, mine.events.length, mine.totals.billed]).toEqual([0, 0, 0]);
    expect(billFingerprint([{ name: "A", quantity: 1, unitPrice: 1 }])).not.toBe(billFingerprint([{ name: "A", quantity: 1, unitPrice: 2 }]));
  });
});
