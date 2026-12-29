import { beforeEach, describe, expect, it, vi } from "vitest";

let branchCookie: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "dx_branch" && branchCookie ? { value: branchCookie } : undefined),
    set: (name: string, value: string) => {
      if (name === "dx_branch") branchCookie = value;
    },
  }),
}));

import { db } from "@/server/db";
import { roleOf } from "@/lib/staff-permissions";
import type { SessionUser } from "@/server/auth/session";
import { billingContext, createCashier, listCashiers, setCashierAccess, syncBills } from "@/server/services/billing";
import { addBranch, cancelTransfer, listTransfers, sendTransfer } from "@/server/services/branches";
import { setShopPlan } from "@/server/services/plan";
import { addStockCategory, addStockItem, moveStock, stockOverview, updateStockItem } from "@/server/services/stock";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;

/** A staff login as the session sees it (access read from the database). */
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
  });
}

let n = 0;
const bill = (items: { stockItemId?: string; menuItemId?: string; name: string; quantity: number; unitPrice: number }[]) => ({
  clientId: `o-${++n}-${Math.random().toString(36).slice(2, 9)}`,
  billedAt: new Date(),
  discount: 0,
  paymentMode: "CASH" as const,
  items,
});

/** A restaurant with a central kitchen (main branch) and one outlet, on 2 outlets. */
async function restaurant() {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", isActive: false, mainBranchName: "Central kitchen" } });
  const admin = asUser({ id: "admin", role: "SUPER_ADMIN", name: "Admin" });
  await db.user.create({ data: { id: "admin", role: "SUPER_ADMIN", name: "Admin", email: "admin@t.in", passwordHash: "x" } });
  await setShopPlan(admin, f.shop.id, { plan: "PAID", moduleInventory: true, moduleAccounts: true, maxOutlets: 2 });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const outlet = await addBranch(owner, { name: "Banjara Hills" });
  await expect(addBranch(owner, { name: "Third" })).rejects.toMatchObject({ status: 403 }); // the admin allowed 2 outlets
  const menuItem = await db.menuItem.create({ data: { shopId: f.shop.id, name: "Masala tea", category: "Drinks", price: 2000 } });
  return { f, owner, outlet, menuItem };
}

describe("outlet staff logins and menu-item transfers", () => {
  beforeEach(async () => {
    branchCookie = undefined;
    await resetDb();
  });

  it("the central kitchen sends ready items that land on the outlet's menu with the quantity; the counter only bills", async () => {
    const { f, owner, outlet, menuItem } = await restaurant();

    // The owner makes one login per outlet: the kitchen manages stock, the counter only bills.
    const k = await createCashier(owner, { name: "Kitchen", email: "kitchen@t.in", branch: "main", access: "STOCK" });
    const c = await createCashier(owner, { name: "Counter", email: "counter@t.in", branch: outlet.id, access: "BILLING" });
    expect((await listCashiers(owner)).map((x) => [x.name, x.branchName, roleOf(x.permissions)])).toEqual([
      ["Kitchen", "Central kitchen", "STOCK"],
      ["Counter", "Banjara Hills", "BILLING"],
    ]);
    const kitchen = await staff(k.id);
    const counter = await staff(c.id);

    // The kitchen sets up its stock: a raw material and a ready menu item (which needs a price).
    const cat = await addStockCategory(kitchen, { name: "Kitchen" });
    await addStockItem(kitchen, { categoryId: cat.id, name: "Chicken", unit: "kg", quantity: 20 });
    await expect(addStockItem(kitchen, { categoryId: cat.id, name: "Chicken bucket", unit: "pcs", quantity: 0, kind: "MENU" })).rejects.toMatchObject({ status: 400 });
    const bucket = await addStockItem(kitchen, { categoryId: cat.id, name: "Chicken bucket", unit: "pcs", quantity: 0, kind: "MENU", sellPrice: 49900 });
    await moveStock(kitchen, bucket.id, { type: "PURCHASE", quantity: 120, paymentMode: "CASH", recordExpense: false, note: "Made today" });
    // ...but can't bill.
    await expect(syncBills(kitchen, [bill([{ name: "Tea", quantity: 1, unitPrice: 2000 }])])).rejects.toMatchObject({ status: 403 });

    // The counter can't touch inventory or send stock.
    await expect(stockOverview(counter)).rejects.toMatchObject({ status: 403 });
    await expect(sendTransfer(counter, { to: "main", items: [{ itemId: bucket.id, quantity: 1 }] })).rejects.toMatchObject({ status: 403 });

    // The kitchen sends 100 buckets to the outlet as menu items: on its menu at once, no receiving step.
    const t = await sendTransfer(kitchen, { to: outlet.id, kind: "MENU", items: [{ itemId: bucket.id, quantity: 100 }] });
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: bucket.id } })).quantity).toBe(20);
    const sent = (await listTransfers(counter)).transfers.find((x) => x.id === t.id)!;
    expect(sent).toMatchObject({ kind: "MENU", status: "RECEIVED", direction: "in" });
    expect(sent.items[0]).toMatchObject({ name: "Chicken bucket", sent: 100, received: 100, sellPrice: 49900 });
    await expect(cancelTransfer(kitchen, t.id)).rejects.toMatchObject({ status: 409 });

    // The counter's menu: the owner's menu plus the bucket with 100 available.
    const ctx = await billingContext(counter);
    const tile = ctx.catalog.find((i) => i.name === "Chicken bucket")!;
    expect(tile).toMatchObject({ source: "stock", price: 49900, stock: 100, trackStock: true });
    expect(ctx.catalog.find((i) => i.name === "Masala tea")).toMatchObject({ source: "menu", trackStock: false });

    // Billing 3 buckets and a tea takes 3 off the outlet's stock.
    await syncBills(counter, [
      bill([
        { stockItemId: tile.id, name: "Chicken bucket", quantity: 3, unitPrice: 49900 },
        { menuItemId: menuItem.id, name: "Masala tea", quantity: 2, unitPrice: 2000 },
      ]),
    ]);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: tile.id } })).quantity).toBe(97);

    // A second menu transfer at a new price tops up the same item.
    await sendTransfer(kitchen, { to: outlet.id, kind: "MENU", items: [{ itemId: bucket.id, quantity: 10, sellPrice: 52900 }] });
    expect(await db.stockItem.findUniqueOrThrow({ where: { id: tile.id } })).toMatchObject({ quantity: 107, sellPrice: 52900, kind: "MENU" });

    // Raw materials still go through receiving.
    const raw = await db.stockItem.findFirstOrThrow({ where: { shopId: f.shop.id, branchId: null, name: "Chicken" } });
    const t2 = await sendTransfer(kitchen, { to: outlet.id, items: [{ itemId: raw.id, quantity: 5 }] });
    expect((await listTransfers(counter)).transfers.find((x) => x.id === t2.id)).toMatchObject({ kind: "RAW", status: "SENT" });
  });

  it("the owner changes a login's access; stock access needs the Inventory add-on", async () => {
    const { f, owner } = await restaurant();
    const c = await createCashier(owner, { name: "Counter", email: "c2@t.in", branch: "main" });
    expect((await staff(c.id)).staffCanStock).toBe(false);
    await setCashierAccess(owner, c.id, "BOTH");
    const both = await staff(c.id);
    expect([both.staffCanBill, both.staffCanStock]).toEqual([true, true]);
    await stockOverview(both);

    // A menu item needs a price, also when an item is changed to one.
    const cat = await addStockCategory(owner, { name: "Ready" });
    const it = await addStockItem(owner, { categoryId: cat.id, name: "Biryani", unit: "pcs", quantity: 0 });
    await expect(updateStockItem(owner, it.id, { kind: "MENU" })).rejects.toMatchObject({ status: 400 });
    await updateStockItem(owner, it.id, { kind: "MENU", sellPrice: 25000 });

    await db.shop.update({ where: { id: f.shop.id }, data: { moduleInventory: false } });
    await expect(setCashierAccess(owner, c.id, "STOCK")).rejects.toMatchObject({ status: 403 });
    await expect(createCashier(owner, { name: "K", email: "k2@t.in", access: "STOCK" })).rejects.toMatchObject({ status: 403 });
  });
});
