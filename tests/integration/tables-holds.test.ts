import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { holdMatches, type HoldLine } from "@/lib/pos/hold";
import { createCashier, syncBills, voidBill, type BillInput } from "@/server/services/billing";
import { changeHold, listHolds, saveHold } from "@/server/services/holds";
import { planSettings } from "@/server/services/plan";
import { addOrderItems, addTables, kitchenBoard, openOrder, orderForBill, removeTable, sendKot, setTableRules, tableFloor, updateOrder } from "@/server/services/restaurant";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const ref = () => `ref-${++n}-${Math.random().toString(36).slice(2, 10)}`;

async function staff(owner: SessionUser, access: "BILLING" | "WAITER") {
  const c = await createCashier(owner, { name: `${access} ${++n}`, email: `th${n}-${Date.now()}@t.in`, password: "Counter@123", access });
  const u = await db.user.findUniqueOrThrow({ where: { id: c.id }, include: { shopStaff: true } });
  const s = u.shopStaff!;
  return asUser({ id: u.id, role: "CASHIER", name: u.name, cashierShopId: s.shopId, cashierBranchId: s.branchId, staffCanBill: s.canBill, staffCanStock: s.canStock, staffCanWait: s.canWait, staffCanKitchen: s.canKitchen });
}

/** Tables by seats, e.g. [6, 6, 8] → T1 (6), T2 (6), T3 (8). */
async function restaurant(seats: number[]) {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", ...planSettings("PRO") } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  for (const [i, s] of seats.entries()) await addTables(owner, { prefix: "T", from: i + 1, count: 1, area: "", seats: s });
  const dosa = await db.menuItem.create({ data: { shopId: f.shop.id, name: "Masala Dosa", category: "Tiffin", price: 6000 } });
  const [cashier, waiter] = [await staff(owner, "BILLING"), await staff(owner, "WAITER")];
  const t = (await tableFloor(owner)).tables;
  return { f, owner, cashier, waiter, dosa, t, shopId: f.shop.id };
}
type R = Awaited<ReturnType<typeof restaurant>>;
const table = async (r: R, i: number) => (await tableFloor(r.owner)).tables[i];
const order = (r: R, id: string, quantity = 1) => addOrderItems(r.waiter, id, { items: [{ source: "menu", refId: r.dosa.id, quantity }] });

const bill = (over: Partial<BillInput> = {}): BillInput => ({ clientId: ref(), billedAt: new Date(), discount: 0, paymentMode: "CASH", items: [{ name: "Thali", quantity: 1, unitPrice: 100000 }], ...over });
async function billOrder(r: R, id: string) {
  const o = await orderForBill(r.cashier, id);
  return syncBills(r.cashier, [bill({ tableOrderId: id, items: o.items.map((i) => ({ menuItemId: i.refId, name: i.name, quantity: i.quantity, unitPrice: i.unitPrice })) })]);
}
const line = (name: string, unitPrice: number, quantity = 1): HoldLine => ({ key: name, inventoryId: null, source: null, name, variant: null, unitPrice, quantity, trackStock: false, stock: 0 });
const sold = (l: HoldLine[]) => l.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice }));

describe("shared tables", () => {
  beforeEach(resetDb);

  it("T01: 3 + 2 + 1 guests share a six-seat table with their own orders, tickets and bills; B leaving frees two seats", async () => {
    const r = await restaurant([6]);
    const T = r.t[0].id;
    const a = await openOrder(r.waiter, { tableId: T, guests: 3, share: true });
    expect((await table(r, 0)).order?.tableName).toBe("T1"); // alone: no letter
    await order(r, a.id);
    expect((await sendKot(r.waiter, a.id)).kot.tableName).toBe("T1");
    const b = await openOrder(r.cashier, { tableId: T, guests: 2, share: true });
    const c = await openOrder(r.owner, { tableId: T, guests: 1, share: true });
    let t = await table(r, 0);
    expect(t.parties.map((p) => [p.tableName, p.guests])).toEqual([["T1-A", 3], ["T1-B", 2], ["T1-C", 1]]);
    expect(t.free).toBe(0);
    // The first party's ticket, still in the kitchen, now says which party.
    expect((await kitchenBoard(r.owner)).kots[0].tableName).toBe("T1-A");
    await expect(openOrder(r.waiter, { tableId: T, guests: 1, share: true })).rejects.toMatchObject({ status: 409 });

    await order(r, b.id, 2);
    await order(r, c.id, 3);
    expect((await sendKot(r.waiter, b.id)).kot).toMatchObject({ number: 2, tableName: "T1-B" });
    await billOrder(r, b.id);
    t = await table(r, 0);
    expect(t.parties.map((p) => p.tableName)).toEqual(["T1-A", "T1-C"]);
    expect(t.free).toBe(2);
    // The next party gets B's letter, not B's order. Three don't fit.
    await expect(openOrder(r.waiter, { tableId: T, guests: 3, share: true })).rejects.toMatchObject({ status: 409 });
    const d = await openOrder(r.waiter, { tableId: T, guests: 2, share: true });
    expect(d.id).not.toBe(b.id);
    expect((await table(r, 0)).parties.at(-1)).toMatchObject({ id: d.id, tableName: "T1-B", total: 0 });

    await updateOrder(r.cashier, d.id, { action: "cancel" });
    await billOrder(r, a.id);
    await billOrder(r, c.id);
    expect(await table(r, 0)).toMatchObject({ free: 6, parties: [], order: null });
    const bills = await db.bill.findMany({ where: { shopId: r.shopId }, orderBy: { number: "asc" } });
    expect(bills.map((x) => x.total)).toEqual([12000, 6000, 18000]);
    // Where everyone sat is kept.
    expect(await db.tableSeating.count({ where: { tableId: T } })).toBe(4);
  });

  it("sharing is a choice: opening a taken table without it is refused, even with seats left", async () => {
    const r = await restaurant([6]);
    const both = await Promise.allSettled([r.waiter, r.cashier].map((u) => openOrder(u, { tableId: r.t[0].id, guests: 2 })));
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await table(r, 0)).parties).toHaveLength(1);
  });

  it("two phones can't both take the last seats", async () => {
    const r = await restaurant([6]);
    await openOrder(r.waiter, { tableId: r.t[0].id, guests: 4 });
    const res = await Promise.allSettled([1, 2, 3, 4].map(() => openOrder(r.cashier, { tableId: r.t[0].id, guests: 2, share: true })));
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await table(r, 0)).free).toBe(0);
    expect(await db.tableOrder.count({ where: { shopId: r.shopId } })).toBe(2); // no order left behind
  });

  it("more guests than seats: only the counter or owner can add chairs; guests can change later", async () => {
    const r = await restaurant([4]);
    const T = r.t[0].id;
    await expect(openOrder(r.waiter, { tableId: T, guests: 5 })).rejects.toMatchObject({ status: 409 });
    await expect(openOrder(r.waiter, { tableId: T, guests: 5, extra: true })).rejects.toMatchObject({ status: 403 });
    const { id } = await openOrder(r.cashier, { tableId: T, guests: 5, extra: true });
    expect(await table(r, 0)).toMatchObject({ free: 0 });
    await updateOrder(r.waiter, id, { action: "guests", guests: 2 });
    expect(await table(r, 0)).toMatchObject({ free: 2 });
    await openOrder(r.waiter, { tableId: T, guests: 2, share: true });
    await expect(updateOrder(r.waiter, id, { action: "guests", guests: 3 })).rejects.toMatchObject({ status: 409 });
  });

  it("T02: 20 guests on three joined tables, one bill; tables are given back only when the party fits without them", async () => {
    const r = await restaurant([6, 6, 8, 4]);
    const [t1, t2, t3, t4] = r.t.map((t) => t.id);
    const other = await openOrder(r.waiter, { tableId: t4, guests: 2 });
    await expect(openOrder(r.waiter, { tableId: t1, joinIds: [t4], guests: 8 })).rejects.toMatchObject({ status: 409 }); // T4 has other guests
    const { id } = await openOrder(r.waiter, { tableId: t1, joinIds: [t2], guests: 12 });
    await expect(updateOrder(r.waiter, id, { action: "guests", guests: 20 })).rejects.toMatchObject({ status: 409 });
    await updateOrder(r.waiter, id, { action: "join", tableIds: [t3] });
    await updateOrder(r.waiter, id, { action: "guests", guests: 20 });
    let f = await tableFloor(r.owner);
    expect(f.tables.map((t) => [t.free, t.parties[0]?.tableName])).toEqual([[0, "T1+T2+T3"], [0, "T1+T2+T3"], [0, "T1+T2+T3"], [2, "T4"]]);

    // Tickets say which of the tables the food goes to.
    await order(r, id, 4);
    expect((await sendKot(r.waiter, id, { tableId: t3 })).kot.tableName).toBe("T3 (T1+T2+T3)");
    await order(r, id, 1);
    await expect(sendKot(r.waiter, id, { tableId: t4 })).rejects.toMatchObject({ status: 400 });
    await sendKot(r.waiter, id);

    await expect(updateOrder(r.waiter, id, { action: "unjoin", tableId: t1 })).rejects.toMatchObject({ status: 409 });
    await updateOrder(r.waiter, id, { action: "guests", guests: 14 });
    await updateOrder(r.waiter, id, { action: "unjoin", tableId: t1 }); // the first table: the next one takes over
    f = await tableFloor(r.owner);
    expect(f.tables.map((t) => t.free)).toEqual([6, 0, 0, 2]);
    expect(f.tables[1].order).toMatchObject({ id, tableName: "T2+T3", total: 5 * 6000 });

    // Moving never merges two parties: T4 has room for two only.
    await expect(updateOrder(r.waiter, id, { action: "move", tableId: t4 })).rejects.toMatchObject({ status: 409 });
    await updateOrder(r.waiter, other.id, { action: "move", tableId: t1 });
    expect((await tableFloor(r.owner)).tables.map((t) => t.free)).toEqual([4, 0, 0, 4]);

    const { saved } = await billOrder(r, id);
    expect((await db.bill.findUniqueOrThrow({ where: { id: saved[0].id } })).total).toBe(30000);
    expect((await tableFloor(r.owner)).tables.map((t) => t.free)).toEqual([4, 6, 8, 4]);
    expect(await db.tableOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({ tableName: "T2+T3", guests: 14 });
  });

  it("moving next to another party gives both a letter; a full or removed table is refused", async () => {
    const r = await restaurant([4, 4]);
    const a = await openOrder(r.waiter, { tableId: r.t[0].id, guests: 2 });
    const b = await openOrder(r.waiter, { tableId: r.t[1].id, guests: 2 });
    await updateOrder(r.waiter, b.id, { action: "move", tableId: r.t[0].id });
    expect((await table(r, 0)).parties.map((p) => [p.id, p.tableName])).toEqual([[a.id, "T1-A"], [b.id, "T1-B"]]);
    await expect(removeTable(r.owner, r.t[0].id)).rejects.toMatchObject({ status: 409 });
    await removeTable(r.owner, r.t[1].id);
    await expect(updateOrder(r.waiter, b.id, { action: "move", tableId: r.t[1].id })).rejects.toMatchObject({ status: 404 });
  });

  it("the owner can keep a table taken after billing until the guests leave", async () => {
    const r = await restaurant([4]);
    await expect(setTableRules(r.cashier, { freeOnBill: false })).rejects.toMatchObject({ status: 403 });
    await setTableRules(r.owner, { freeOnBill: false });
    const { id } = await openOrder(r.waiter, { tableId: r.t[0].id, guests: 3 });
    await order(r, id);
    await expect(updateOrder(r.waiter, id, { action: "left" })).rejects.toMatchObject({ status: 409 }); // not billed
    await billOrder(r, id);
    expect(await table(r, 0)).toMatchObject({ free: 1, order: { id, paid: true } });
    await expect(removeTable(r.owner, r.t[0].id)).rejects.toMatchObject({ status: 409 });
    await updateOrder(r.waiter, id, { action: "left" });
    expect(await table(r, 0)).toMatchObject({ free: 4, parties: [] });
  });

  it("an order opened by the previous app version during the update still shows on its table", async () => {
    const r = await restaurant([4]);
    const o = await db.tableOrder.create({ data: { shopId: r.shopId, tableId: r.t[0].id, tableName: "T1", guests: 2, openedById: r.owner.id } });
    expect(await table(r, 0)).toMatchObject({ free: 2, order: { id: o.id } });
    expect((await table(r, 0)).parties).toHaveLength(1);
  });
});

describe("bills on hold", () => {
  beforeEach(resetDb);

  it("T03: five holds, H003 resumed and billed once, the rest stay", async () => {
    const r = await restaurant([4]);
    const names = ["Ramesh Family", "Kumar", "Birthday Party", "Suresh", "Office Team"];
    // Together, from two counters: every hold gets its own number.
    for (const name of names) await saveHold(r.cashier, { clientId: ref(), name, customerPhone: name === "Kumar" ? "9876543210" : null, lines: [line("Thali", 85000), line("Water", 2000, 2)], discount: 1000 });
    let { holds } = await listHolds(r.owner);
    expect(holds.map((h) => [h.code, h.name, h.amount])).toEqual(names.map((x, i) => [`H00${i + 1}`, x, 88000]));
    expect(holds.filter((h) => holdMatches(h, "h3")).map((h) => h.code)).toEqual(["H003"]);
    expect(holds.filter((h) => holdMatches(h, "98765")).map((h) => h.name)).toEqual(["Kumar"]);
    expect(holds.filter((h) => holdMatches(h, "office")).map((h) => h.code)).toEqual(["H005"]);

    // Two counters open H003 at the same moment: one gets it.
    const h3 = holds[2];
    const both = await Promise.allSettled([r.cashier, r.owner].map((u) => changeHold(u, h3.id, { action: "resume", version: h3.version })));
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const open = (await listHolds(r.owner)).holds[2];
    expect(open.open).toBe(true);
    await expect(changeHold(r.owner, h3.id, { action: "resume", version: open.version })).rejects.toMatchObject({ status: 409 });
    const mine = await changeHold(r.owner, h3.id, { action: "resume", version: open.version, takeOver: true });
    // The first counter's copy is out of date now: it can't overwrite it.
    await expect(saveHold(r.cashier, { clientId: ref(), id: h3.id, version: open.version, lines: [line("Thali", 85000)] })).rejects.toMatchObject({ status: 409 });

    await syncBills(r.owner, [bill({ holdId: h3.id, items: sold(mine.lines), discount: 1000 })]);
    ({ holds } = await listHolds(r.owner));
    expect(holds.map((h) => h.code)).toEqual(["H001", "H002", "H004", "H005"]);
    const row = await db.heldBill.findUniqueOrThrow({ where: { id: h3.id } });
    expect(row).toMatchObject({ status: "BILLED", name: "Birthday Party" });

    // Billed once: a second bill for it is refused, and the owner sees the try.
    await expect(syncBills(r.cashier, [bill({ holdId: h3.id, items: sold(mine.lines) })])).rejects.toMatchObject({ status: 409 });
    expect(await db.bill.count({ where: { shopId: r.shopId } })).toBe(1);
    expect(await db.billEvent.count({ where: { shopId: r.shopId, type: "HOLD_DUPLICATE", flagged: true } })).toBe(1);
    // …until that bill is cancelled.
    await voidBill(r.owner, row.billId!, "Wrong items");
    await syncBills(r.cashier, [bill({ holdId: h3.id, items: sold(mine.lines) })]);
    // Numbers aren't used again.
    expect((await saveHold(r.cashier, { clientId: ref(), lines: [line("Tea", 2000)] })).code).toBe("H006");
  });

  it("two counters billing the same hold at once make one bill; holds at the same moment get different numbers", async () => {
    const r = await restaurant([4]);
    const made = await Promise.all([1, 2, 3, 4].map(() => saveHold(r.cashier, { clientId: ref(), lines: [line("Tea", 2000)] })));
    expect(new Set(made.map((h) => h.code)).size).toBe(4);
    const res = await Promise.allSettled([r.cashier, r.owner].map((u) => syncBills(u, [bill({ holdId: made[0].id, items: [{ name: "Tea", quantity: 1, unitPrice: 2000 }] })])));
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.bill.count({ where: { shopId: r.shopId } })).toBe(1);
  });

  it("holding again keeps the number; sending twice keeps one; items taken off and removals are recorded", async () => {
    const r = await restaurant([4]);
    const clientId = ref();
    const lines = [line("Thali", 85000, 2)];
    const h = await saveHold(r.cashier, { clientId, name: "Kumar", lines });
    expect((await saveHold(r.cashier, { clientId, name: "Kumar", lines })).id).toBe(h.id);
    const open = await changeHold(r.cashier, h.id, { action: "resume", version: h.version });
    const back = { clientId: ref(), id: h.id, version: open.version, lines: [line("Thali", 85000, 1), line("Tea", 2000)] };
    const again = await saveHold(r.cashier, back);
    expect(again).toMatchObject({ id: h.id, code: "H001", name: "Kumar", open: false, amount: 87000 });
    expect((await saveHold(r.cashier, back)).version).toBe(again.version); // the answer got lost, sent again
    expect(await db.billEvent.findMany({ where: { type: "HELD_LOWER" } })).toMatchObject([{ amount: 85000 }]);
    await changeHold(r.cashier, h.id, { action: "remove", version: again.version });
    expect((await listHolds(r.cashier)).holds).toEqual([]);
    expect(await db.billEvent.findMany({ where: { type: "HELD_REMOVED" } })).toMatchObject([{ amount: 87000, staffId: r.cashier.id }]);
    expect(await db.heldBill.count()).toBe(1); // still there, as removed
    await expect(changeHold(r.cashier, h.id, { action: "resume", version: again.version + 1 })).rejects.toMatchObject({ status: 409 });
  });

  it("a table's order on hold keeps its items, tickets and seats, and closes with its bill", async () => {
    const r = await restaurant([4]);
    const { id } = await openOrder(r.waiter, { tableId: r.t[0].id, guests: 3 });
    await order(r, id, 2);
    await sendKot(r.waiter, id);
    const h = await saveHold(r.waiter, { clientId: ref(), tableOrderId: id, name: "Birthday Party" });
    expect(h).toMatchObject({ code: "H001", table: "T1", amount: 12000, lines: [] });
    expect(await table(r, 0)).toMatchObject({ free: 1, order: { cooking: true, hold: { code: "H001", name: "Birthday Party" } } });
    // More food: the hold shows the order as it is now. Holding again doesn't make a second one.
    await order(r, id);
    expect((await saveHold(r.cashier, { clientId: ref(), tableOrderId: id, customerName: "Asha" })).id).toBe(h.id);
    expect((await listHolds(r.cashier)).holds).toMatchObject([{ amount: 18000, name: "Asha" }]);
    await billOrder(r, id);
    expect((await listHolds(r.cashier)).holds).toEqual([]);
    expect((await db.heldBill.findUniqueOrThrow({ where: { id: h.id } })).status).toBe("BILLED");
    await expect(saveHold(r.cashier, { clientId: ref(), tableOrderId: id })).rejects.toMatchObject({ status: 409 });
  });

  it("T08: waiters can't see the counter's holds; another shop can't touch these", async () => {
    const r = await restaurant([4]);
    const h = await saveHold(r.cashier, { clientId: ref(), lines: [line("Tea", 2000)] });
    const { id } = await openOrder(r.waiter, { tableId: r.t[0].id });
    await expect(listHolds(r.waiter)).rejects.toMatchObject({ status: 403 });
    await expect(saveHold(r.waiter, { clientId: ref(), lines: [line("Tea", 2000)] })).rejects.toMatchObject({ status: 403 });
    const f2 = await db.user.create({ data: { role: "SHOP_OWNER", name: "Other", email: `o-${ref()}@t.in`, passwordHash: "x", shopOwner: { create: {} } }, include: { shopOwner: true } });
    const { id: _i, slug: _s, ownerId: _o, ...copy } = await db.shop.findUniqueOrThrow({ where: { id: r.shopId } });
    await db.shop.create({ data: { ...(copy as object), slug: `other-${ref()}`, ownerId: f2.shopOwner!.id } as never });
    const stranger = asUser({ id: f2.id, role: "SHOP_OWNER", shopOwnerId: f2.shopOwner!.id, name: "Other" });
    expect((await listHolds(stranger)).holds).toEqual([]);
    await expect(changeHold(stranger, h.id, { action: "remove", version: h.version })).rejects.toMatchObject({ status: 404 });
    await expect(saveHold(stranger, { clientId: ref(), tableOrderId: id })).rejects.toMatchObject({ status: 404 });
    await expect(openOrder(stranger, { tableId: r.t[0].id })).rejects.toMatchObject({ status: 404 });
    // A bill naming someone else's hold is just a bill.
    await syncBills(stranger, [bill({ holdId: h.id })]);
    expect((await db.heldBill.findUniqueOrThrow({ where: { id: h.id } })).status).toBe("HELD");
  });
});
