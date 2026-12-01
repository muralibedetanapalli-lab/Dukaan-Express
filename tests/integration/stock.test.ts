import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { billingContext, billingReport, istDate, quickAddItem, syncBills, voidBill } from "@/server/services/billing";
import { addMenuItem, addStockCategory, addStockItem, moveStock, stockOverview } from "@/server/services/stock";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const bill = (items: { menuItemId?: string; stockItemId?: string; name: string; quantity: number; unitPrice: number }[]) => ({
  clientId: `t-${++n}-${Math.random().toString(36).slice(2, 9)}`,
  billedAt: new Date(),
  token: n,
  discount: 0,
  paymentMode: "CASH" as const,
  items,
});

async function billingOnly(style: "PRODUCTS" | "MENU") {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: style, isActive: false } });
  return { f, owner: asUser({ ...f.owner, name: "Owner" }) };
}

describe("billing-only inventory, menu and accounts", () => {
  beforeEach(resetDb);

  it("inventory starts empty; categories hold items; purchases add stock and record an expense for P&L", async () => {
    const { f, owner } = await billingOnly("MENU");
    expect((await stockOverview(owner)).categories).toEqual([]);
    const grocery = await addStockCategory(owner, { name: "Grocery" });
    await expect(addStockCategory(owner, { name: "grocery" })).rejects.toMatchObject({ status: 409 });
    const rice = await addStockItem(owner, { categoryId: grocery.id, name: "Rice", unit: "kg", quantity: 10, unitCost: 5000, lowStockAt: 5 });
    expect(rice).toMatchObject({ quantity: 10, lastCost: 5000 });
    // Opening stock is not a new expense.
    expect(await db.shopExpense.count()).toBe(0);

    // Bought 25 kg for ₹1,500 → stock 35, and a "Stock purchase" expense.
    const r = await moveStock(owner, rice.id, { type: "PURCHASE", quantity: 25, amount: 150_000, paymentMode: "UPI", recordExpense: true, note: "Sri Traders" });
    expect(r.quantity).toBe(35);
    const exp = await db.shopExpense.findFirstOrThrow();
    expect(exp).toMatchObject({ category: "Stock purchase", amount: 150_000, paymentMode: "UPI", date: istDate() });
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).lastCost).toBe(6000);

    // Used 2.5 kg, wasted 0.5 kg, then counted 31.
    await moveStock(owner, rice.id, { type: "USE", quantity: 2.5, paymentMode: "CASH", recordExpense: true });
    await moveStock(owner, rice.id, { type: "WASTE", quantity: 0.5, paymentMode: "CASH", recordExpense: true });
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(32);
    await expect(moveStock(owner, rice.id, { type: "USE", quantity: 99, paymentMode: "CASH", recordExpense: true })).rejects.toMatchObject({ status: 400 });
    await moveStock(owner, rice.id, { type: "ADJUST", quantity: 31, paymentMode: "CASH", recordExpense: true });
    const hist = await db.stockMovement.findMany({ where: { itemId: rice.id }, orderBy: { createdAt: "asc" } });
    expect(hist.map((h) => [h.type, h.quantity, h.balance])).toEqual([
      ["PURCHASE", 10, 10],
      ["PURCHASE", 25, 35],
      ["USE", -2.5, 32.5],
      ["WASTE", -0.5, 32],
      ["ADJUST", -1, 31],
    ]);

    // Menu is separate: menu items bill without touching inventory; P&L = sales − expenses (incl. the purchase).
    const dosa = await addMenuItem(owner, { name: "Masala Dosa", price: 6000, category: "Breakfast", available: true });
    const quick = await quickAddItem(owner, { name: "Filter Coffee", price: 2000 });
    const ctx = await billingContext(owner);
    expect(ctx.catalog.map((c) => [c.source, c.name]).sort()).toEqual([
      ["menu", "Filter Coffee"],
      ["menu", "Masala Dosa"],
    ]);
    await syncBills(owner, [bill([{ menuItemId: dosa.id, name: "Masala Dosa", quantity: 10, unitPrice: 6000 }, { menuItemId: quick.id, name: "Filter Coffee", quantity: 5, unitPrice: 2000 }])]);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(31);
    const pl = await billingReport(f.shop.id, istDate(), istDate());
    expect(pl).toMatchObject({ sales: 70_000, expenses: 150_000, profit: -80_000 });
    expect(pl.expenseCategories).toEqual([{ category: "Stock purchase", amount: 150_000 }]);
    // Billing-only shops don't use the online product list any more.
    expect(await db.shopInventory.count({ where: { shopId: f.shop.id, deletedAt: null, product: { name: "Masala Dosa" } } })).toBe(0);
  });

  it("billing-only kiranas bill straight from inventory, loose quantities included; cancelling puts it back", async () => {
    const { owner } = await billingOnly("PRODUCTS");
    const cat = await addStockCategory(owner, { name: "Vegetables" });
    const tomato = await addStockItem(owner, { categoryId: cat.id, name: "Tomato", unit: "kg", quantity: 20, sellPrice: 4000 });
    await addStockItem(owner, { categoryId: cat.id, name: "Packing bags", unit: "pcs", quantity: 500 }); // no price → not billed
    const ctx = await billingContext(owner);
    expect(ctx.catalog).toMatchObject([{ id: tomato.id, source: "stock", name: "Tomato", price: 4000, stock: 20 }]);
    await expect(quickAddItem(owner, { name: "x", price: 100 })).rejects.toMatchObject({ status: 400 });

    const r = await syncBills(owner, [bill([{ stockItemId: tomato.id, name: "Tomato", quantity: 1.25, unitPrice: 4000 }])]);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: tomato.id } })).quantity).toBe(18.75);
    const b = await db.bill.findUniqueOrThrow({ where: { id: r.saved[0].id } });
    expect(b.total).toBe(5000);
    await voidBill(owner, b.id, "Wrong entry");
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: tomato.id } })).quantity).toBe(20);
    const hist = await db.stockMovement.findMany({ where: { itemId: tomato.id }, orderBy: { createdAt: "asc" } });
    expect(hist.map((h) => h.type)).toEqual(["PURCHASE", "SALE", "RETURN"]);
  });

  it("online + billing shops keep the shared product list and can't use the separate inventory", async () => {
    const f = await fixture();
    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BOTH" } });
    const owner = asUser({ ...f.owner, name: "Owner" });
    await expect(stockOverview(owner)).rejects.toMatchObject({ status: 403 });
    const ctx = await billingContext(owner);
    expect(ctx.catalog.every((c) => c.source === "inv")).toBe(true);
  });
});
