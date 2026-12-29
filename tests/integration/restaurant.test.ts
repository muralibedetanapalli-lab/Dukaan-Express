import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { createCashier, syncBills, updateBillingSettings, voidBill } from "@/server/services/billing";
import { planSettings } from "@/server/services/plan";
import {
  addOrderItems,
  addTables,
  changeOrderItem,
  finishKotPrint,
  kitchenBoard,
  nextKotToPrint,
  openOrder,
  orderForBill,
  sendKot,
  setKotStatus,
  tableFloor,
  updateOrder,
  waiterSummary,
} from "@/server/services/restaurant";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;

async function staff(id: string) {
  const u = await db.user.findUniqueOrThrow({ where: { id }, include: { shopStaff: true } });
  return asUser({
    id: u.id,
    role: "CASHIER",
    name: u.name,
    cashierShopId: u.shopStaff!.shopId,
    cashierBranchId: u.shopStaff!.branchId,
    staffCanBill: u.shopStaff!.canBill,
    staffCanStock: u.shopStaff!.canStock,
    staffCanWait: u.shopStaff!.canWait,
    staffCanKitchen: u.shopStaff!.canKitchen,
  });
}

let n = 0;
const login = async (owner: SessionUser, access: "BILLING" | "WAITER" | "KITCHEN") =>
  staff((await createCashier(owner, { name: `${access} ${++n}`, email: `s${n}-${Date.now()}@t.in`, password: "Counter@123", access })).id);

/** A billing-only restaurant on a plan (Pro has all three restaurant modules). */
async function restaurant(plan: "STANDARD" | "PRO" = "PRO") {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", ...planSettings(plan) } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const dosa = await db.menuItem.create({ data: { shopId: f.shop.id, name: "Masala Dosa", category: "Tiffin", price: 6000 } });
  const tea = await db.menuItem.create({ data: { shopId: f.shop.id, name: "Tea", category: "Drinks", price: 2000 } });
  return { f, owner, dosa, tea };
}

describe("restaurant modules", () => {
  beforeEach(resetDb);

  it("are part of Pro only; waiter and kitchen logins need their modules", async () => {
    const { owner } = await restaurant("STANDARD");
    await expect(tableFloor(owner)).rejects.toMatchObject({ status: 403 });
    await expect(login(owner, "WAITER")).rejects.toMatchObject({ status: 403 });
    await expect(login(owner, "KITCHEN")).rejects.toMatchObject({ status: 403 });
  });

  it("a waiter's ticket is printed once, by one PC, and again only if it failed", async () => {
    const { f, owner, dosa, tea } = await restaurant();
    await addTables(owner, { prefix: "T", from: 1, count: 1, area: "", seats: 4 });
    const waiter = await login(owner, "WAITER");
    const counter = await login(owner, "BILLING");
    const { id: orderId } = await openOrder(waiter, { tableId: (await tableFloor(waiter)).tables[0].id, guests: 2 } as Parameters<typeof openOrder>[1]);
    const send = async (id: string) => {
      await addOrderItems(waiter, orderId, { items: [{ source: "menu", refId: id, quantity: 2, note: "less spicy" }] });
      return (await sendKot(waiter, orderId)).kot;
    };
    expect(await nextKotToPrint(counter)).toBeNull();
    const one = await send(dosa.id);
    const two = await send(tea.id);

    // Two PCs ask at the same moment: each gets a different ticket, then there's nothing left.
    const [a, b] = await Promise.all([nextKotToPrint(counter), nextKotToPrint(owner)]);
    expect([a!.ticket.number, b!.ticket.number].sort()).toEqual([one.number, two.number]);
    expect(await nextKotToPrint(counter)).toBeNull();
    const first = [a!, b!].find((x) => x.ticket.number === one.number)!;
    const second = [a!, b!].find((x) => x !== first)!;
    expect(first.ticket).toEqual(one);

    // Printed: never again. Printer off: comes back. A PC that died: comes back after a minute.
    await finishKotPrint(counter, first.id, true);
    await finishKotPrint(counter, first.id, false);
    await finishKotPrint(owner, second.id, false);
    expect((await nextKotToPrint(counter))!.id).toBe(second.id);
    expect(await nextKotToPrint(counter)).toBeNull();
    await db.kot.update({ where: { id: second.id }, data: { printClaimedAt: new Date(Date.now() - 61_000) } });
    expect((await nextKotToPrint(counter))!.id).toBe(second.id);
    await db.kot.update({ where: { id: second.id }, data: { printClaimedAt: null, createdAt: new Date(Date.now() - 61 * 60_000) } });
    expect(await nextKotToPrint(counter)).toBeNull(); // too old to matter

    // Billed (served) seconds after it was sent: still prints. Cancelled: doesn't.
    const three = await send(tea.id);
    await db.kot.updateMany({ where: { shopId: f.shop.id, number: three.number }, data: { status: "SERVED" } });
    const third = (await nextKotToPrint(counter))!;
    expect(third.ticket.number).toBe(three.number);
    await db.kot.update({ where: { id: third.id }, data: { status: "CANCELLED", printClaimedAt: null } });
    expect(await nextKotToPrint(counter)).toBeNull();

    // A shop without the module can't ask.
    await db.shop.update({ where: { id: f.shop.id }, data: { moduleKitchen: false } });
    await expect(nextKotToPrint(counter)).rejects.toMatchObject({ status: 403 });
  });

  it("a counter bill goes to the kitchen once, when the shop wants it; a table's bill doesn't go again", async () => {
    const { f, owner, dosa } = await restaurant();
    await addTables(owner, { prefix: "T", from: 1, count: 1, area: "", seats: 4 });
    const waiter = await login(owner, "WAITER");
    const counter = await login(owner, "BILLING");
    let c = 0;
    const bill = (over: object = {}) => ({
      clientId: `kot-bill-${++c}-${"x".repeat(12)}`, token: c, billedAt: new Date(), discount: 0, paymentMode: "CASH" as const,
      items: [{ menuItemId: dosa.id, name: "Masala Dosa", variant: null, quantity: 2, unitPrice: 6000 }], ...over,
    }) as Parameters<typeof syncBills>[1][number];
    await syncBills(counter, [bill()]);
    expect(await nextKotToPrint(counter)).toBeNull(); // off until the owner turns it on
    await updateBillingSettings(owner, { kotOnBill: true });

    const b = bill();
    const saved = (await syncBills(counter, [b])).saved[0];
    await syncBills(counter, [b]); // synced again: same bill, same ticket
    const t = (await nextKotToPrint(counter))!;
    expect(t.ticket).toMatchObject({ number: 1, tableName: "Takeaway #2", items: [{ name: "Masala Dosa", quantity: 2 }] });
    expect(await nextKotToPrint(counter)).toBeNull();
    expect((await kitchenBoard(owner)).kots.map((k) => [k.tableName, k.status])).toEqual([["Takeaway #2", "NEW"]]);
    expect((await tableFloor(owner)).takeaway).toEqual([]); // not a running order
    expect((await waiterSummary(owner)).rows.every((r) => r.tables === 0)).toBe(true);

    // Cancelled before it's cooked: off the kitchen screen. Made offline hours ago: not cooked now.
    await voidBill(owner, saved.id, "wrong order");
    expect((await kitchenBoard(owner)).kots).toEqual([]);
    await syncBills(counter, [bill({ billedAt: new Date(Date.now() - 2 * 3600_000), offline: true })]);
    expect(await nextKotToPrint(counter)).toBeNull();

    // A table's food went when the waiter sent it.
    const { id } = await openOrder(waiter, { tableId: (await tableFloor(waiter)).tables[0].id, guests: 2 });
    await addOrderItems(waiter, id, { items: [{ source: "menu", refId: dosa.id, quantity: 2 }] });
    await sendKot(waiter, id);
    await syncBills(counter, [bill({ tableOrderId: id })]);
    expect(await db.kot.count({ where: { shopId: f.shop.id } })).toBe(2);

    // A waiter's ticket and counter bills at the same moment: every one gets through with its own number.
    const { id: again } = await openOrder(waiter, { tableId: (await tableFloor(waiter)).tables[0].id, guests: 2 });
    await addOrderItems(waiter, again, { items: [{ source: "menu", refId: dosa.id, quantity: 1 }] });
    await Promise.all([sendKot(waiter, again), syncBills(counter, [bill()]), syncBills(owner, [bill()])]);
    expect((await db.kot.findMany({ where: { shopId: f.shop.id }, orderBy: { number: "asc" } })).map((k) => k.number)).toEqual([1, 2, 3, 4, 5]);
  });

  it("table → waiter order → KOT → kitchen ready → served → billed at the counter closes the table", async () => {
    const { owner, dosa, tea } = await restaurant();
    await addTables(owner, { prefix: "T", from: 1, count: 4, area: "Hall", seats: 4 });
    const waiter = await login(owner, "WAITER");
    const kitchen = await login(owner, "KITCHEN");
    const counter = await login(owner, "BILLING");

    const floor = await tableFloor(waiter);
    expect(floor.tables.map((t) => t.name)).toEqual(["T1", "T2", "T3", "T4"]);
    const t1 = floor.tables[0];

    // The waiter opens T1: it's their order. Nobody can open it twice.
    const { id: orderId } = await openOrder(waiter, { tableId: t1.id, guests: 2 });
    await expect(openOrder(counter, { tableId: t1.id })).rejects.toMatchObject({ status: 409 });

    // Prices come from the menu, whatever the device sends.
    await addOrderItems(waiter, orderId, { items: [{ source: "menu", refId: dosa.id, quantity: 2, note: "less spicy" }, { source: "menu", refId: tea.id, quantity: 2 }] });
    const k1 = await sendKot(waiter, orderId);
    expect(k1.kot).toMatchObject({ number: 1, tableName: "T1", by: waiter.name });
    expect(k1.kot.items).toHaveLength(2);
    await expect(sendKot(waiter, orderId)).rejects.toMatchObject({ status: 400 }); // nothing new

    // A sent item can't be changed by the waiter; the counter can cancel it.
    const order = (await db.tableOrderItem.findMany({ where: { orderId }, orderBy: { createdAt: "asc" } }))!;
    const teaLine = order.find((i) => i.name === "Tea")!;
    await expect(changeOrderItem(waiter, orderId, teaLine.id, { quantity: 0 })).rejects.toMatchObject({ status: 403 });
    await changeOrderItem(counter, orderId, teaLine.id, { quantity: 0, reason: "Ordered by mistake" });

    // More food: a second KOT.
    await addOrderItems(waiter, orderId, { items: [{ source: "menu", refId: tea.id, quantity: 1 }] });
    expect((await sendKot(waiter, orderId)).kot.number).toBe(2);

    // Kitchen: start and finish the first ticket; the waiter can't do the kitchen's part.
    const board = await kitchenBoard(kitchen);
    expect(board.kots.map((k) => k.number)).toEqual([1, 2]);
    expect(board.kots[0].items.find((i) => i.name === "Tea")?.cancelled).toBe(true);
    await expect(setKotStatus(waiter, board.kots[0].id, "READY")).rejects.toMatchObject({ status: 403 });
    await setKotStatus(kitchen, board.kots[0].id, "PREPARING");
    await setKotStatus(kitchen, board.kots[0].id, "READY");
    expect((await tableFloor(waiter)).tables[0].order).toMatchObject({ ready: true, total: 2 * 6000 + 2000, itemCount: 2 });
    await setKotStatus(waiter, board.kots[0].id, "SERVED");

    // The waiter can't bill; the counter bills it with the order's items.
    await expect(orderForBill(waiter, orderId)).rejects.toMatchObject({ status: 403 });
    const toBill = await orderForBill(counter, orderId);
    expect(toBill.items.map((i) => [i.name, i.quantity])).toEqual([["Masala Dosa", 2], ["Tea", 1]]);
    const { saved } = await syncBills(counter, [
      {
        clientId: `tb-${Date.now()}`,
        billedAt: new Date(),
        discount: 0,
        paymentMode: "CASH",
        tableOrderId: orderId,
        items: toBill.items.map((i) => ({ menuItemId: i.refId, name: i.name, quantity: i.quantity, unitPrice: i.unitPrice })),
      },
    ]);
    const o = await db.tableOrder.findUniqueOrThrow({ where: { id: orderId } });
    expect(o).toMatchObject({ status: "BILLED", billId: saved[0].id });
    expect((await tableFloor(waiter)).tables[0].order).toBeNull();
    expect((await kitchenBoard(kitchen)).kots.every((k) => k.status === "SERVED")).toBe(true);

    // The owner sees it under the waiter.
    const sum = await waiterSummary(owner);
    expect(sum.rows.find((r) => r.id === waiter.id)).toMatchObject({ tables: 1, open: 0, guests: 2, sales: 2 * 6000 + 2000 });
  });

  it("moves a table, assigns a waiter, cancels with a reason once food went to the kitchen", async () => {
    const { owner, dosa } = await restaurant();
    await addTables(owner, { prefix: "T", from: 1, count: 2, area: "", seats: 4 });
    const waiter = await login(owner, "WAITER");
    const [t1, t2] = (await tableFloor(owner)).tables;
    const { id } = await openOrder(owner, { tableId: t1.id, waiterId: waiter.id });
    expect((await tableFloor(owner)).tables[0].order?.waiterName).toBe(waiter.name);
    await updateOrder(owner, id, { action: "move", tableId: t2.id });
    const floor = await tableFloor(owner);
    expect(floor.tables[0].order).toBeNull();
    expect(floor.tables[1].order?.id).toBe(id);
    await addOrderItems(owner, id, { items: [{ source: "menu", refId: dosa.id, quantity: 1 }] });
    await sendKot(owner, id);
    await expect(updateOrder(waiter, id, { action: "cancel", reason: "left" })).rejects.toMatchObject({ status: 403 });
    await expect(updateOrder(owner, id, { action: "cancel" })).rejects.toMatchObject({ status: 400 });
    await updateOrder(owner, id, { action: "cancel", reason: "Guests left" });
    expect((await db.kot.findFirstOrThrow({ where: { orderId: id } })).status).toBe("CANCELLED");
    expect((await tableFloor(owner)).tables[1].order).toBeNull();
  });

  it("a table with nothing ordered is vacant again after going back or closing it; one with an order isn't", async () => {
    const { owner, dosa } = await restaurant();
    await addTables(owner, { prefix: "T", from: 1, count: 1, area: "", seats: 4 });
    const [waiter, other] = [await login(owner, "WAITER"), await login(owner, "WAITER")];
    const table = async () => (await tableFloor(owner)).tables[0];
    const t1 = (await table()).id;
    const open = async (by: SessionUser, waiterId?: string) => (await openOrder(by, { tableId: t1, guests: 2, waiterId })).id;
    const item = { items: [{ source: "menu" as const, refId: dosa.id, quantity: 1 }] };

    // Back: whoever opened it frees it; someone only looking doesn't.
    const a = await open(waiter);
    expect((await table()).free).toBe(2);
    expect(await updateOrder(other, a, { action: "leave" })).toMatchObject({ closed: false });
    expect(await updateOrder(owner, a, { action: "leave" })).toMatchObject({ closed: false });
    expect(await updateOrder(waiter, a, { action: "leave" })).toMatchObject({ closed: true });
    expect(await table()).toMatchObject({ order: null, free: 4 });
    await expect(addOrderItems(waiter, a, item)).rejects.toMatchObject({ status: 409 });
    expect(await updateOrder(waiter, a, { action: "leave" })).toMatchObject({ closed: false });

    // Handed to a waiter: going back keeps it, closing frees it.
    const b = await open(owner, waiter.id);
    expect(await updateOrder(owner, b, { action: "leave" })).toMatchObject({ closed: false });
    await updateOrder(waiter, b, { action: "close" });
    expect((await table()).order).toBeNull();

    // With an order: neither does.
    const c = await open(waiter);
    await addOrderItems(waiter, c, item);
    expect(await updateOrder(waiter, c, { action: "leave" })).toMatchObject({ closed: false });
    await expect(updateOrder(waiter, c, { action: "close" })).rejects.toMatchObject({ status: 409 });
    expect((await table()).order?.id).toBe(c);
    await updateOrder(owner, c, { action: "cancel" });

    // Items and closing at the same moment: only one of them happens.
    for (let i = 0; i < 5; i++) {
      const d = await open(waiter);
      const [added, closed] = await Promise.allSettled([addOrderItems(waiter, d, item), updateOrder(waiter, d, { action: "close" })]);
      expect([added.status, closed.status].sort()).toEqual(["fulfilled", "rejected"]);
      if (added.status === "fulfilled") await updateOrder(owner, d, { action: "cancel" });
    }
  });
});
