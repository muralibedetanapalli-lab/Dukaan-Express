import { beforeEach, describe, expect, it, vi } from "vitest";

// activeShopFor reads the "active shop" cookie; outside a request there is none.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { createShop, setShopActive, updateShop, zShopInput } from "@/server/services/admin";
import {
  addExpense,
  billingContext,
  closeDay,
  createCashier,
  daySummary,
  istDate,
  quickAddItem,
  syncBills,
  voidBill,
  type BillInput,
} from "@/server/services/billing";
import { wholesalers } from "@/server/services/bulk";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const bill = (over: Partial<BillInput> & Pick<BillInput, "items">): BillInput => ({
  clientId: `dev-${++n}-${Math.random().toString(36).slice(2, 10)}`,
  billedAt: new Date(),
  token: n,
  discount: 0,
  paymentMode: "CASH",
  ...over,
});

async function billingShop() {
  const f = await fixture({ stock: 20 });
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BOTH" } });
  return { f, owner: asUser({ ...f.owner, name: "Owner" }) };
}

describe("counter billing (POS)", () => {
  beforeEach(resetDb);

  it("bills sync idempotently, get running numbers and take stock off; voiding puts it back", async () => {
    const { f, owner } = await billingShop();
    const ctx = await billingContext(owner);
    expect(ctx.catalog.map((c) => c.id).sort()).toEqual([f.inv1.id, f.inv2.id].sort());

    const b1 = bill({ items: [{ inventoryId: f.inv1.id, name: "Atta 5kg", quantity: 3, unitPrice: 27000 }], paymentMode: "CASH", cashReceived: 100000 });
    const b2 = bill({
      items: [
        { inventoryId: f.inv2.id, name: "Ghee", quantity: 1, unitPrice: 34000 },
        { name: "Loose sugar", quantity: 0.5, unitPrice: 4400 },
      ],
      discount: 200,
      paymentMode: "UPI",
    });
    const r = await syncBills(owner, [b1, b2]);
    expect(r.saved.map((s) => s.number)).toEqual([1, 2]);
    // Same bills again (the device didn't get the reply): no duplicates.
    const again = await syncBills(owner, [b1, b2]);
    expect(again.saved.every((s) => s.duplicate)).toBe(true);
    expect(await db.bill.count()).toBe(2);

    const saved2 = await db.bill.findUniqueOrThrow({ where: { id: r.saved[1].id } });
    expect(saved2).toMatchObject({
      subtotal: 34000 + 2200,
      discount: 200,
      total: 34000 + 2200 - 200,
      paymentMode: "UPI",
      cashReceived: null,
      businessDate: istDate(),
    });
    expect((await db.shopInventory.findUniqueOrThrow({ where: { id: f.inv1.id } })).stock).toBe(17);
    expect((await db.shopInventory.findUniqueOrThrow({ where: { id: f.inv2.id } })).stock).toBe(0); // never below zero

    await voidBill(owner, r.saved[0].id, "Wrong item");
    expect((await db.shopInventory.findUniqueOrThrow({ where: { id: f.inv1.id } })).stock).toBe(20);
    await expect(voidBill(owner, r.saved[0].id, "again")).rejects.toMatchObject({ status: 409 });
    await expect(syncBills(owner, [bill({ items: [{ name: "x", quantity: 1, unitPrice: 100 }], discount: 500 })])).rejects.toMatchObject({ status: 400 });
  });

  it("day summary and close: sales by payment mode, expenses and expected cash", async () => {
    const { f, owner } = await billingShop();
    await syncBills(owner, [
      bill({ items: [{ inventoryId: f.inv1.id, name: "Atta", quantity: 2, unitPrice: 27000 }], paymentMode: "CASH" }),
      bill({ items: [{ name: "Tea", quantity: 4, unitPrice: 1500 }], paymentMode: "UPI" }),
    ]);
    await addExpense(owner, { date: istDate(), category: "Gas", amount: 9000, paymentMode: "CASH", note: null });
    await addExpense(owner, { date: istDate(), category: "Rent", amount: 50000, paymentMode: "UPI", note: null });
    const s = await daySummary(f.shop.id, istDate());
    expect(s).toMatchObject({
      billCount: 2,
      sales: 54000 + 6000,
      cash: 54000,
      upi: 6000,
      expenses: 59000,
      cashExpenses: 9000,
      expectedCash: 45000,
      profit: 1000,
    });
    expect(s.topItems[0]).toMatchObject({ name: "Atta", quantity: 2, amount: 54000 });
    const closed = await closeDay(owner, { date: istDate(), countedCash: 44500, note: "₹5 short" });
    expect(closed).toMatchObject({ sales: 60000, expectedCash: 45000, countedCash: 44500 });
  });

  it("cashiers bill for their shop only; menu items skip stock; online-only shops can't bill", async () => {
    const { f, owner } = await billingShop();
    const { id } = await createCashier(owner, { name: "Raju", email: "raju@shop.in", phone: null, password: "Cash@1234" });
    const cashierUser = await db.user.findUniqueOrThrow({ where: { id }, include: { shopStaff: true } });
    expect(cashierUser).toMatchObject({ role: "CASHIER", shopStaff: { shopId: f.shop.id } });
    expect(cashierUser.welcomeSentAt).not.toBeNull(); // login details emailed
    const cashier = asUser({ id, role: "CASHIER", name: "Raju", cashierShopId: f.shop.id });
    const r = await syncBills(cashier, [bill({ items: [{ name: "Tea", quantity: 1, unitPrice: 1500 }] })]);
    expect(await db.bill.findUniqueOrThrow({ where: { id: r.saved[0].id } })).toMatchObject({ cashierId: id, cashierName: "Raju" });
    await expect(voidBill(cashier, r.saved[0].id, "nope")).rejects.toMatchObject({ status: 403 }); // owner only

    await db.shop.update({ where: { id: f.shop.id }, data: { billingStyle: "MENU" } });
    const { id: dosa } = await quickAddItem(owner, { name: "Masala Dosa", price: 6000 });
    expect(await db.shopInventory.findUniqueOrThrow({ where: { id: dosa } })).toMatchObject({ trackStock: false, sellingPrice: 6000 });
    await syncBills(owner, [bill({ items: [{ inventoryId: dosa, name: "Masala Dosa", quantity: 5, unitPrice: 6000 }] })]);
    expect((await db.shopInventory.findUniqueOrThrow({ where: { id: dosa } })).stock).toBe(9999);

    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "ONLINE" } });
    await expect(billingContext(owner)).rejects.toMatchObject({ status: 403 });
  });

  it("billing-only shops are never listed online and skip the agreement; switching to both lists them once signed", async () => {
    const { f } = await billingShop();
    const admin = asUser(f.admin);
    const ou = await db.user.create({
      data: { role: "SHOP_OWNER", name: "Bina", email: "bina@shop.in", phone: "9845000077", passwordHash: "x", shopOwner: { create: {} } },
      include: { shopOwner: true },
    });
    const shop = await createShop(
      admin,
      zShopInput.parse({
        name: "Bina Tiffins",
        contactPhone: "9845000078",
        ownerId: ou.shopOwner!.id,
        deliveryRadiusKm: 3,
        mode: "BILLING",
        billingStyle: "MENU",
        address: { line1: "2 Main Road", city: "Bengaluru", state: "Karnataka", pincode: "560034", latitude: 12.93, longitude: 77.62 },
      }),
    );
    expect(shop.agreement).toBeNull();
    expect(await db.shopAgreement.count({ where: { shopId: shop.id } })).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: ou.id } })).welcomeSentAt).not.toBeNull(); // login emailed right away
    await expect(setShopActive(admin, shop.id, true)).rejects.toMatchObject({ status: 400 });

    // Switch to online + billing: the agreement is emailed; the shop stays hidden until signed.
    await updateShop(admin, shop.id, { mode: "BOTH" });
    expect(await db.shopAgreement.count({ where: { shopId: shop.id, status: "PENDING" } })).toBe(1);
    expect((await db.shop.findUniqueOrThrow({ where: { id: shop.id } })).isActive).toBe(false);

    // A live shop switched to billing only disappears from customers at once.
    await updateShop(admin, f.shop.id, { mode: "BILLING" });
    expect((await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } })).isActive).toBe(false);
    expect(await wholesalers(shop.id)).toEqual([]);
  });
});
