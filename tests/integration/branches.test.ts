import { beforeEach, describe, expect, it, vi } from "vitest";

// The owner's chosen branch lives in a cookie; keep it in a variable here.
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
import type { SessionUser } from "@/server/auth/session";
import { billingContext, billingReport, closeDay, createCashier, daySummary, istDate, syncBills } from "@/server/services/billing";
import { addBranch, cancelTransfer, listBranches, listTransfers, moveCashier, receiveTransfer, removeBranch, sendTransfer, switchBranch, updateBranch } from "@/server/services/branches";
import { addStockCategory, addStockItem, moveStock, stockOverview } from "@/server/services/stock";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
let n = 0;
const bill = (items: { stockItemId?: string; name: string; quantity: number; unitPrice: number }[], branchId?: string | null) => ({
  clientId: `b-${++n}-${Math.random().toString(36).slice(2, 9)}`,
  ...(branchId !== undefined ? { branchId } : {}),
  billedAt: new Date(),
  token: n,
  discount: 0,
  paymentMode: "CASH" as const,
  items,
});

async function kirana() {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "PRODUCTS", isActive: false } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const cat = await addStockCategory(owner, { name: "Grocery" });
  const rice = await addStockItem(owner, { categoryId: cat.id, name: "Rice", unit: "kg", quantity: 50, unitCost: 5000, sellPrice: 6000 });
  const oil = await addStockItem(owner, { categoryId: cat.id, name: "Oil", unit: "l", quantity: 10, sellPrice: 15000 });
  return { f, owner, cat, rice, oil };
}

describe("branches and stock transfers", () => {
  beforeEach(async () => {
    branchCookie = undefined;
    await resetDb();
  });

  it("each branch has its own stock, bills, day close and report; the main branch is what the shop had before", async () => {
    const { f, owner, rice } = await kirana();
    expect((await listBranches(owner)).branches.map((b) => b.name)).toEqual(["Main branch"]);

    const b = await addBranch(owner, { name: "Kukatpally", address: "KPHB Road", copyItemsFrom: "main" });
    await updateBranch(owner, "main", { name: "Ameerpet" });
    const list = await listBranches(owner);
    expect(list.branches.map((x) => [x.name, x.items])).toEqual([
      ["Ameerpet", 2],
      ["Kukatpally", 2],
    ]);

    // At the new branch: same items, no stock, own catalogue and receipt address.
    await switchBranch(owner, b.id);
    const at = await stockOverview(owner);
    expect(at.branch.name).toBe("Kukatpally");
    const kRice = at.categories[0].items.find((i) => i.name === "Rice")!;
    expect(kRice.quantity).toBe(0);
    expect(kRice.id).not.toBe(rice.id);
    const ctx = await billingContext(owner);
    expect(ctx.branch).toMatchObject({ id: b.id, name: "Kukatpally", multi: true });
    expect(ctx.shop.address).toBe("KPHB Road");
    expect(ctx.catalog.map((c) => c.id)).toContain(kRice.id);
    expect(ctx.catalog.map((c) => c.id)).not.toContain(rice.id);

    // A bill at Kukatpally can't take stock off the main branch's item.
    await syncBills(owner, [bill([{ stockItemId: rice.id, name: "Rice", quantity: 2, unitPrice: 6000 }])]);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(50);
    await closeDay(owner, { date: istDate(), countedCash: 12000 });

    // A bill made offline at the main branch keeps its branch even though the owner is now at Kukatpally.
    await syncBills(owner, [bill([{ stockItemId: rice.id, name: "Rice", quantity: 5, unitPrice: 6000 }], null)]);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(45);

    const today = istDate();
    expect((await daySummary(f.shop.id, today, b.id)).sales).toBe(12000);
    expect((await daySummary(f.shop.id, today, null)).sales).toBe(30000);
    expect((await daySummary(f.shop.id, today)).sales).toBe(42000);
    // Day close is per branch: Kukatpally is closed, the main branch isn't.
    expect((await daySummary(f.shop.id, today, b.id)).closed).not.toBeNull();
    expect((await daySummary(f.shop.id, today, null)).closed).toBeNull();
    // A purchase at the main branch is that branch's expense.
    await switchBranch(owner, "main");
    await moveStock(owner, rice.id, { type: "PURCHASE", quantity: 10, amount: 50000, paymentMode: "CASH", recordExpense: true });
    expect((await billingReport(f.shop.id, today, today, null)).expenses).toBe(50000);
    expect((await billingReport(f.shop.id, today, today, b.id)).expenses).toBe(0);
    expect((await billingReport(f.shop.id, today, today)).profit).toBe(42000 - 50000);
  });

  it("transfers: stock leaves when sent, arrives when received (with shortfall), and comes back if cancelled", async () => {
    const { f, owner, rice, oil } = await kirana();
    const b = await addBranch(owner, { name: "Kukatpally" }); // starts empty

    // Owner at the main branch sends 20 kg rice and 4 l oil.
    await expect(sendTransfer(owner, { to: "main", items: [{ itemId: rice.id, quantity: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(sendTransfer(owner, { to: b.id, items: [{ itemId: rice.id, quantity: 60 }] })).rejects.toMatchObject({ status: 400 });
    const t = await sendTransfer(owner, { to: b.id, items: [{ itemId: rice.id, quantity: 20 }, { itemId: oil.id, quantity: 4 }], note: "Auto" });
    expect(t.number).toBe(1);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(30);
    expect((await listTransfers(owner)).transfers[0]).toMatchObject({ status: "SENT", direction: "out", to: "Kukatpally" });

    // Only the receiving branch can receive it.
    await expect(receiveTransfer(owner, t.id, { lines: [] })).rejects.toMatchObject({ status: 403 });

    // A cashier at Kukatpally receives it: 1 l of oil arrived broken.
    const c = await createCashier(owner, { name: "Ravi", email: "ravi@kp.test", branch: b.id });
    const cashier = asUser({ id: c.id, role: "CASHIER", name: "Ravi", cashierShopId: f.shop.id, cashierBranchId: b.id });
    const incoming = await listTransfers(cashier);
    expect(incoming.transfers[0]).toMatchObject({ direction: "in", from: "Main branch" });
    const oilLine = incoming.transfers[0].items.find((i) => i.name === "Oil")!;
    await expect(receiveTransfer(cashier, t.id, { lines: [{ id: oilLine.id, received: 5 }] })).rejects.toMatchObject({ status: 400 });
    const r = await receiveTransfer(cashier, t.id, { lines: [{ id: oilLine.id, received: 3 }], note: "1 bottle broken" });
    expect(r.short).toEqual(["Oil 1 l"]);
    await expect(receiveTransfer(cashier, t.id, { lines: [] })).rejects.toMatchObject({ status: 409 });

    // Items were created at Kukatpally with the same details; the cashier can bill them there.
    const kItems = await db.stockItem.findMany({ where: { branchId: b.id }, orderBy: { name: "asc" } });
    expect(kItems.map((i) => [i.name, i.quantity, i.sellPrice])).toEqual([
      ["Oil", 3, 15000],
      ["Rice", 20, 6000],
    ]);
    const kRice = kItems.find((i) => i.name === "Rice")!;
    await syncBills(cashier, [bill([{ stockItemId: kRice.id, name: "Rice", quantity: 2, unitPrice: 6000 }])]);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: kRice.id } })).quantity).toBe(18);
    expect(await db.bill.count({ where: { branchId: b.id } })).toBe(1);
    // Cashiers can't record purchases or send stock.
    await expect(moveStock(cashier, kRice.id, { type: "PURCHASE", quantity: 1, paymentMode: "CASH", recordExpense: false })).rejects.toMatchObject({ status: 403 });
    await expect(sendTransfer(cashier, { to: "main", items: [{ itemId: kRice.id, quantity: 1 }] })).rejects.toMatchObject({ status: 403 });

    // Second transfer into an existing item, then cancelled: stock goes back to the main branch.
    const t2 = await sendTransfer(owner, { to: b.id, items: [{ itemId: rice.id, quantity: 10 }] });
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(20);
    await cancelTransfer(owner, t2.id);
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(30);
    await expect(receiveTransfer(cashier, t2.id, { lines: [] })).rejects.toMatchObject({ status: 409 });

    // Owner at Kukatpally sends rice back; it lands on the main branch's existing Rice.
    await switchBranch(owner, b.id);
    const back = await sendTransfer(owner, { to: "main", items: [{ itemId: kRice.id, quantity: 8 }] });
    await switchBranch(owner, "main");
    await receiveTransfer(owner, back.id, { lines: [] });
    expect((await db.stockItem.findUniqueOrThrow({ where: { id: rice.id } })).quantity).toBe(38);
    const moves = await db.stockMovement.findMany({ where: { itemId: rice.id, type: { in: ["TRANSFER_IN", "TRANSFER_OUT"] } }, orderBy: { createdAt: "asc" } });
    expect(moves.map((m) => [m.type, m.quantity])).toEqual([
      ["TRANSFER_OUT", -20],
      ["TRANSFER_OUT", -10],
      ["TRANSFER_IN", 10],
      ["TRANSFER_IN", 8],
    ]);

    // A branch with stock or cashiers can't be removed.
    await expect(removeBranch(owner, b.id)).rejects.toMatchObject({ status: 409 });
    await moveCashier(owner, c.id, "main");
    await expect(removeBranch(owner, b.id)).rejects.toMatchObject({ status: 409 }); // still has stock
    await db.stockItem.updateMany({ where: { branchId: b.id }, data: { quantity: 0 } });
    await removeBranch(owner, b.id);
    expect((await listBranches(owner)).branches).toHaveLength(1);
    await expect(removeBranch(owner, "main")).rejects.toMatchObject({ status: 400 });
  });

  it("shops that also sell online have no branches", async () => {
    const f = await fixture();
    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BOTH" } });
    const owner = asUser({ ...f.owner, name: "Owner" });
    await expect(addBranch(owner, { name: "Second" })).rejects.toMatchObject({ status: 403 });
    expect((await billingContext(owner)).branch).toMatchObject({ id: null, multi: false });
  });
});
