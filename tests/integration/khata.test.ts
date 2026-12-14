import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { billingContext, billingReport, closeDay, createCashier, daySummary, istDate, syncBills, voidBill, zBill, type BillInput } from "@/server/services/billing";
import {
  addKhataEntry,
  createKhataCustomer,
  deleteKhataEntry,
  khataStatement,
  updateKhataCustomer,
  zKhataCustomer,
  zKhataEntry,
} from "@/server/services/khata";
import { receiptLines } from "@/lib/pos/receipt";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const bill = (over: Partial<BillInput>): BillInput =>
  zBill.parse({
    clientId: `dev-${++n}-${Math.random().toString(36).slice(2, 10)}`,
    billedAt: new Date(),
    discount: 0,
    paymentMode: "CASH",
    items: [{ name: "Rice 1kg", quantity: 2, unitPrice: 6000 }],
    ...over,
  });

async function shop() {
  const f = await fixture({ stock: 20 });
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BOTH" } });
  return { f, owner: asUser({ ...f.owner, name: "Owner" }) };
}
const balanceOf = async (id: string) => (await db.khataCustomer.findUniqueOrThrow({ where: { id } })).balance;

describe("khata (customer credit)", () => {
  beforeEach(resetDb);

  it("a khata bill adds to the customer's balance, less what was paid now; cancelling takes it back", async () => {
    const { owner } = await shop();
    const raju = await createKhataCustomer(owner, zKhataCustomer.parse({ name: "Raju", phone: "98450 00011" }));
    expect(raju.phone).toBe("9845000011");

    // ₹120 bill, ₹20 paid in cash now: ₹100 on khata.
    const r = await syncBills(owner, [bill({ paymentMode: "CREDIT", khata: { customerId: raju.id, name: "Raju", phone: null, paidNow: 2000, paidMode: "CASH" } })]);
    expect(await balanceOf(raju.id)).toBe(10000);
    const saved = await db.bill.findUniqueOrThrow({ where: { id: r.saved[0].id } });
    expect(saved).toMatchObject({ paymentMode: "CREDIT", khataCustomerId: raju.id, customerName: "Raju", customerPhone: "9845000011", total: 12000 });

    // Syncing the same bill again changes nothing.
    await syncBills(owner, [{ ...bill({}), clientId: saved.clientId }]);
    expect(await balanceOf(raju.id)).toBe(10000);

    // The day: ₹120 sold on khata, ₹20 cash came in with it.
    const day = await daySummary(saved.shopId, istDate(), null);
    expect(day).toMatchObject({ sales: 12000, credit: 12000, collected: 2000, collectedCash: 2000, expectedCash: 2000 });

    const st = await khataStatement(owner, raju.id);
    expect(st.entries.map((e) => [e.type, e.amount, e.balanceAfter])).toEqual([
      ["PAYMENT", 2000, 10000],
      ["CREDIT", 12000, 12000],
    ]);

    await voidBill(owner, saved.id, "Wrong customer");
    expect(await balanceOf(raju.id)).toBe(0);
    expect((await khataStatement(owner, raju.id)).entries).toHaveLength(0);
    expect(await daySummary(saved.shopId, istDate(), null)).toMatchObject({ credit: 0, collected: 0, expectedCash: 0 });
  });

  it("a new customer added at the counter (maybe offline) is matched by mobile, else by name", async () => {
    const { f, owner } = await shop();
    const k = (name: string, phone: string | null) => ({ customerId: null, name, phone, paidNow: 0, paidMode: "CASH" as const });
    await syncBills(owner, [
      bill({ paymentMode: "CREDIT", khata: k("Meena", "9845000022") }),
      bill({ paymentMode: "CREDIT", khata: k("Meena Akka", "9845000022") }), // same mobile, different spelling
      bill({ paymentMode: "CREDIT", khata: k("Tea stall", null) }),
      bill({ paymentMode: "CREDIT", khata: k("tea stall", null) }),
      bill({ paymentMode: "CREDIT", khata: { ...k("Ghost", null), customerId: "not-a-real-id" } }),
    ]);
    const rows = await db.khataCustomer.findMany({ where: { shopId: f.shop.id }, orderBy: { name: "asc" } });
    expect(rows.map((r) => [r.name, r.phone, r.balance])).toEqual([
      ["Ghost", null, 12000],
      ["Meena", "9845000022", 24000],
      ["Tea stall", null, 24000],
    ]);
    // The counter gets them with balances, most owed first.
    const ctx = await billingContext(owner);
    expect(ctx.khata.map((c) => c.name)).toEqual(["Meena", "Tea stall", "Ghost"]);
  });

  it("a khata bill needs a customer", () => {
    expect(zBill.safeParse({ clientId: "dev-xxxxxxxx", billedAt: new Date(), items: [{ name: "x", quantity: 1, unitPrice: 100 }], paymentMode: "CREDIT" }).success).toBe(false);
  });

  it("payments bring the balance down and count in that day's cash; reports show them", async () => {
    const { f, owner } = await shop();
    const c = await createKhataCustomer(owner, zKhataCustomer.parse({ name: "Lakshmi" }));
    await addKhataEntry(owner, c.id, zKhataEntry.parse({ type: "CREDIT", amount: 50000, note: "Opening balance" }));
    await addKhataEntry(owner, c.id, zKhataEntry.parse({ type: "PAYMENT", amount: 20000, paymentMode: "CASH" }));
    const upi = await addKhataEntry(owner, c.id, zKhataEntry.parse({ type: "PAYMENT", amount: 5000, paymentMode: "UPI" }));
    expect(upi.balance).toBe(25000);
    await syncBills(owner, [bill({ paymentMode: "CASH" })]); // ₹120 cash sale

    const today = istDate();
    const day = await daySummary(f.shop.id, today, null);
    expect(day).toMatchObject({ cash: 12000, collected: 25000, collectedCash: 20000, expectedCash: 32000 });
    const closed = await closeDay(owner, { date: today, countedCash: 32000 });
    expect(closed).toMatchObject({ collected: 25000, collectedCash: 20000, expectedCash: 32000 });

    const rep = await billingReport(f.shop.id, today, today);
    expect(rep.khataCollected).toBe(25000);
    expect(rep.byMode.map((m) => m.mode)).toEqual(["Cash", "UPI", "Card", "Other"]); // no khata sales: no khata row

    // Owner removes a wrong payment: the balance goes back up.
    await deleteKhataEntry(owner, upi.id);
    expect(await balanceOf(c.id)).toBe(30000);
  });

  it("cashiers take payments; only the owner writes in credit, edits or removes", async () => {
    const { f, owner } = await shop();
    const { id } = await createCashier(owner, { name: "Raju", email: "raju@shop.in", phone: null, password: "Cash@1234" });
    const cashier = asUser({ id, role: "CASHIER", name: "Raju", cashierShopId: f.shop.id });
    const c = await createKhataCustomer(cashier, zKhataCustomer.parse({ name: "Anand", phone: "9845000033", creditLimit: 100000 }));
    expect(c.creditLimit).toBeNull(); // a cashier can't set a limit
    const p = await addKhataEntry(cashier, c.id, zKhataEntry.parse({ type: "PAYMENT", amount: 1000 }));
    expect(p.balance).toBe(-1000); // paid in advance
    await expect(addKhataEntry(cashier, c.id, zKhataEntry.parse({ type: "CREDIT", amount: 1000 }))).rejects.toMatchObject({ status: 403 });
    await expect(updateKhataCustomer(cashier, c.id, { name: "X" })).rejects.toMatchObject({ status: 403 });
    await expect(deleteKhataEntry(cashier, p.id)).rejects.toMatchObject({ status: 403 });

    // Same mobile twice is refused; removing needs a zero balance.
    await expect(createKhataCustomer(owner, zKhataCustomer.parse({ name: "Anand 2", phone: "9845000033" }))).rejects.toMatchObject({ status: 409 });
    await expect(updateKhataCustomer(owner, c.id, { archived: true })).rejects.toMatchObject({ status: 400 });
    await deleteKhataEntry(owner, p.id);
    await updateKhataCustomer(owner, c.id, { archived: true });
    expect((await billingContext(owner)).khata).toHaveLength(0);
  });

  it("another shop's customer can't be used or seen", async () => {
    const { owner } = await shop();
    const mine = await createKhataCustomer(owner, zKhataCustomer.parse({ name: "Mine" }));
    const u2 = await db.user.create({ data: { role: "SHOP_OWNER", name: "Other", email: "other@t.in", phone: "9845000099", passwordHash: "x", shopOwner: { create: {} } }, include: { shopOwner: true } });
    const shop2 = await db.shop.create({ data: { name: "Other Mart", slug: "other-mart", ownerId: u2.shopOwner!.id, contactPhone: "9845000098", mode: "BILLING" } });
    const other = await db.khataCustomer.create({ data: { shopId: shop2.id, name: "Theirs" } });
    await expect(khataStatement(owner, other.id)).rejects.toMatchObject({ status: 404 });
    await expect(addKhataEntry(owner, other.id, zKhataEntry.parse({ type: "PAYMENT", amount: 100 }))).rejects.toMatchObject({ status: 404 });
    // A bill naming another shop's customer goes on a new customer of this shop instead.
    await syncBills(owner, [bill({ paymentMode: "CREDIT", khata: { customerId: other.id, name: "Theirs", phone: null, paidNow: 0, paidMode: "CASH" } })]);
    expect((await db.khataCustomer.findUniqueOrThrow({ where: { id: other.id } })).balance).toBe(0);
    expect(mine.balance).toBe(0);
  });

  it("the receipt shows what went on khata", () => {
    const text = receiptLines(
      { name: "Shop", address: "", phone: "", gstin: null, footer: null },
      { number: 7, localRef: "x", token: null, billedAt: "2026-12-14T08:00:00Z", cashierName: "A", items: [{ name: "Rice", quantity: 1, unitPrice: 12000 }], subtotal: 12000, discount: 0, total: 12000, paymentMode: "CREDIT", cashReceived: null, customerName: "Raju", paidNow: 2000 },
    )
      .map((l) => l.text)
      .join("\n");
    expect(text).toMatch(/Paid now\s+20\.00/);
    expect(text).toMatch(/On khata\s+100\.00/);
    expect(text).not.toContain("Paid by");
  });
});
