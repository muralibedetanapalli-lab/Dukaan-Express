import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { Prisma } from "@/generated/prisma/client";
import { audit } from "./audit";
import { billingScope } from "./branches";
import { shiftForCash } from "./shifts";
import { PAY_MODES, zBillKhata, zOptPhone, type BillKhata, type KhataPayMode } from "./khata-schema";
export { zBillKhata, type BillKhata, type KhataPayMode };

/**
 * Khata: customers who buy now and pay later.
 * - A customer's `balance` is what they owe (paise). Bills on khata add to it, payments take it down.
 * - Customers are shared by every branch; each entry remembers the branch it was recorded at, so cash
 *   received against khata goes into that branch's drawer at day close.
 * - Cashiers put bills on khata and take payments; only the owner edits customers or removes entries.
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const requireOwner = (user: SessionUser) => {
  if (user.role !== "SHOP_OWNER") throw forbidden("Only the shop owner can do this");
};
export const istDay = (d: Date = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);


export const zKhataCustomer = z.object({
  name: z.string().trim().min(2, "Enter the customer's name").max(60),
  phone: zOptPhone,
  note: z.string().trim().max(200).nullable().optional(),
  creditLimit: z.number().int().min(0).max(100_000_000).nullable().optional(),
});

export const zKhataEntry = z.object({
  type: z.enum(["PAYMENT", "CREDIT"]),
  amount: z.number().int().min(1, "Enter an amount").max(100_000_000),
  paymentMode: z.enum(PAY_MODES).default("CASH"),
  note: z.string().trim().max(200).nullable().optional(),
});

const view = (c: { id: string; name: string; phone: string | null; note: string | null; balance: number; creditLimit: number | null; updatedAt: Date }) => ({
  id: c.id,
  name: c.name,
  phone: c.phone,
  note: c.note,
  balance: c.balance,
  creditLimit: c.creditLimit,
  updatedAt: c.updatedAt.toISOString(),
});
export type KhataCustomerView = ReturnType<typeof view>;

/** Everyone on the shop's khata (for the counter's customer search and the khata page). */
export async function khataCustomers(shopId: string) {
  const rows = await db.khataCustomer.findMany({
    where: { shopId, archivedAt: null },
    orderBy: [{ balance: "desc" }, { name: "asc" }],
    take: 2000,
  });
  return rows.map(view);
}

function phoneTaken(e: unknown) {
  return !!e && typeof e === "object" && "code" in e && e.code === "P2002";
}

export async function createKhataCustomer(user: SessionUser, input: z.infer<typeof zKhataCustomer>) {
  const { shop } = await billingScope(user);
  try {
    const c = await db.khataCustomer.create({
      data: {
        shopId: shop.id,
        name: input.name,
        phone: input.phone || null,
        note: input.note || null,
        // Only the owner sets a limit.
        creditLimit: user.role === "SHOP_OWNER" ? (input.creditLimit ?? null) : null,
      },
    });
    await audit(actorOf(user), "khata.customer_add", "KhataCustomer", c.id, { after: { name: c.name, phone: c.phone } });
    return view(c);
  } catch (e) {
    if (phoneTaken(e)) throw conflict("A customer with this mobile number is already on your khata");
    throw e;
  }
}

export async function updateKhataCustomer(user: SessionUser, id: string, input: Partial<z.infer<typeof zKhataCustomer>> & { archived?: boolean }) {
  requireOwner(user);
  const { shop } = await billingScope(user);
  const c = await db.khataCustomer.findFirst({ where: { id, shopId: shop.id } });
  if (!c) throw notFound("Customer");
  if (input.archived && c.balance !== 0) throw badRequest("Settle the balance before removing this customer");
  try {
    const u = await db.khataCustomer.update({
      where: { id: c.id },
      data: {
        name: input.name,
        phone: input.phone === undefined ? undefined : input.phone || null,
        note: input.note === undefined ? undefined : input.note || null,
        creditLimit: input.creditLimit,
        archivedAt: input.archived === undefined ? undefined : input.archived ? new Date() : null,
      },
    });
    await audit(actorOf(user), "khata.customer_edit", "KhataCustomer", c.id, { before: { name: c.name, phone: c.phone }, after: input });
    return view(u);
  } catch (e) {
    if (phoneTaken(e)) throw conflict("A customer with this mobile number is already on your khata");
    throw e;
  }
}

/** A customer with their entries, newest first, each with the balance after it. */
export async function khataStatement(user: SessionUser, id: string) {
  const { shop } = await billingScope(user);
  const c = await db.khataCustomer.findFirst({ where: { id, shopId: shop.id } });
  if (!c) throw notFound("Customer");
  const entries = await db.khataEntry.findMany({ where: { customerId: c.id, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 500 });
  let after = c.balance;
  return {
    customer: view(c),
    entries: entries.map((e) => {
      const row = {
        id: e.id,
        type: e.type,
        amount: e.amount,
        paymentMode: e.paymentMode,
        billId: e.billId,
        billNumber: e.billNumber,
        date: e.businessDate,
        at: e.createdAt.toISOString(),
        note: e.note,
        by: e.createdByName,
        balanceAfter: after,
      };
      after -= e.type === "CREDIT" ? e.amount : -e.amount;
      return row;
    }),
  };
}

/** Payment received, or an amount written in by hand (opening balance, goods given without a bill). */
export async function addKhataEntry(user: SessionUser, customerId: string, input: z.infer<typeof zKhataEntry>) {
  const { shop, branchId } = await billingScope(user);
  // Writing in credit without a bill is the owner's call (a cashier's credit always comes with a bill).
  if (input.type === "CREDIT") requireOwner(user);
  const c = await db.khataCustomer.findFirst({ where: { id: customerId, shopId: shop.id, archivedAt: null } });
  if (!c) throw notFound("Customer");
  const delta = input.type === "CREDIT" ? input.amount : -input.amount;
  const entry = await db.$transaction(async (tx) => {
    const shiftId = input.type === "PAYMENT" && input.paymentMode === "CASH" ? await shiftForCash(tx, user, shop, branchId) : null;
    const e = await tx.khataEntry.create({
      data: {
        shopId: shop.id,
        customerId: c.id,
        branchId,
        type: input.type,
        amount: input.amount,
        paymentMode: input.type === "PAYMENT" ? input.paymentMode : null,
        businessDate: istDay(),
        note: input.note || null,
        createdById: user.id,
        createdByName: user.name,
        shiftId,
      },
    });
    const u = await tx.khataCustomer.update({ where: { id: c.id }, data: { balance: { increment: delta } }, select: { balance: true } });
    return { ...e, balance: u.balance };
  });
  await audit(actorOf(user), input.type === "PAYMENT" ? "khata.payment" : "khata.credit", "KhataCustomer", c.id, { after: { amount: input.amount, mode: entry.paymentMode, balance: entry.balance } });
  return { id: entry.id, balance: entry.balance };
}

/** Owner removes a wrong entry written by hand (entries from bills go away by cancelling the bill). */
export async function deleteKhataEntry(user: SessionUser, entryId: string) {
  requireOwner(user);
  const { shop } = await billingScope(user);
  const e = await db.khataEntry.findFirst({ where: { id: entryId, shopId: shop.id, deletedAt: null } });
  if (!e) throw notFound("Entry");
  if (e.billId && e.type === "CREDIT") throw badRequest("This came from a bill. Cancel the bill instead.");
  if (e.type === "REFUND") throw badRequest("This came from a bill correction and can't be removed.");
  await db.$transaction(async (tx) => {
    const r = await tx.khataEntry.updateMany({ where: { id: e.id, deletedAt: null }, data: { deletedAt: new Date() } });
    if (r.count !== 1) throw conflict("Already removed");
    await tx.khataCustomer.update({ where: { id: e.customerId }, data: { balance: { increment: e.type === "CREDIT" ? -e.amount : e.amount } } });
  });
  await audit(actorOf(user), "khata.entry_delete", "KhataEntry", e.id, { before: { type: e.type, amount: e.amount } });
  return { ok: true };
}

// ───────────── Used by billing ─────────────


/** The customer a khata bill belongs to, found or created before the bill is saved. */
export async function resolveBillCustomer(shopId: string, k: BillKhata) {
  if (k.customerId) {
    const c = await db.khataCustomer.findFirst({ where: { id: k.customerId, shopId }, select: { id: true, name: true, phone: true } });
    if (c) return c;
  }
  if (k.phone) {
    return db.khataCustomer.upsert({
      where: { shopId_phone: { shopId, phone: k.phone } },
      create: { shopId, name: k.name, phone: k.phone },
      update: { archivedAt: null },
      select: { id: true, name: true, phone: true },
    });
  }
  // No mobile: the same name without a mobile is the same customer (two offline bills for a new "Raju" make one khata).
  const same = await db.khataCustomer.findFirst({
    where: { shopId, phone: null, archivedAt: null, name: { equals: k.name, mode: "insensitive" } },
    select: { id: true, name: true, phone: true },
  });
  if (same) return same;
  return db.khataCustomer.create({ data: { shopId, name: k.name }, select: { id: true, name: true, phone: true } });
}

/** Inside the bill's transaction: the bill goes on khata, less anything paid now. */
export async function postBillToKhata(
  tx: Prisma.TransactionClient,
  a: { shopId: string; branchId: string | null; customerId: string; bill: { id: string; number: number; total: number }; businessDate: string; paidNow: number; paidMode: KhataPayMode; user: SessionUser; shiftId: string | null },
) {
  const base = { shopId: a.shopId, customerId: a.customerId, branchId: a.branchId, billId: a.bill.id, billNumber: a.bill.number, businessDate: a.businessDate, createdById: a.user.id, createdByName: a.user.name };
  await tx.khataEntry.create({ data: { ...base, type: "CREDIT", amount: a.bill.total } });
  const paid = Math.min(a.paidNow, a.bill.total);
  if (paid > 0) await tx.khataEntry.create({ data: { ...base, type: "PAYMENT", amount: paid, paymentMode: a.paidMode, note: "Paid with the bill", shiftId: a.shiftId } });
  await tx.khataCustomer.update({ where: { id: a.customerId }, data: { balance: { increment: a.bill.total - paid } } });
}

/** Inside the void transaction: take the bill (and what was paid with it) back off the khata. */
export async function reverseBillOnKhata(tx: Prisma.TransactionClient, billId: string) {
  const entries = await tx.khataEntry.findMany({ where: { billId, deletedAt: null } });
  if (!entries.length) return;
  const delta = entries.reduce((s, e) => s + (e.type === "CREDIT" ? -e.amount : e.amount), 0);
  await tx.khataEntry.updateMany({ where: { billId, deletedAt: null }, data: { deletedAt: new Date() } });
  await tx.khataCustomer.update({ where: { id: entries[0].customerId }, data: { balance: { increment: delta } } });
}

/** Khata payments received on a day (or range) at a branch (or all branches). */
export async function khataCollected(shopId: string, dates: string | { gte: string; lte: string }, branchId?: string | null) {
  const rows = await db.khataEntry.groupBy({
    by: ["paymentMode"],
    where: { shopId, ...(branchId === undefined ? {} : { branchId }), businessDate: dates, type: "PAYMENT", deletedAt: null },
    _sum: { amount: true },
  });
  const total = rows.reduce((s, r) => s + (r._sum.amount ?? 0), 0);
  const cash = rows.find((r) => r.paymentMode === "CASH")?._sum.amount ?? 0;
  return { total, cash };
}

/** Total owed to the shop by all its khata customers. */
export async function khataOutstanding(shopId: string) {
  const a = await db.khataCustomer.aggregate({ where: { shopId, archivedAt: null, balance: { gt: 0 } }, _sum: { balance: true }, _count: true });
  return { amount: a._sum.balance ?? 0, customers: a._count };
}
