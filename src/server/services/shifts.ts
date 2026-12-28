import "server-only";
import { z } from "zod";
import { db, type DbOrTx } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { CashShift, Prisma } from "@/generated/prisma/client";
import { formatINR } from "@/lib/money";
import { raiseAlerts } from "./alerts";
import { audit } from "./audit";
import { recordBillEvents } from "./bill-events";
import { billingScope } from "./branches";
import { canManage, isOwner, requireBilling, requireManager } from "./staff-access";

/**
 * Cash shifts: one person's drawer, from the cash it starts with to the count at the end.
 * - Cash that should be there = opening cash + cash bills + khata paid in cash + cash put in
 *   - cash refunds - cash expenses - cash taken out.
 * - The person counts first and sees the difference only then; the first count is kept.
 * - A closed shift never changes. A manager (not on their own) or the owner looks at it and marks it checked.
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const zMoney = z.number().int().min(0).max(1_000_000_000);
const zRef = z.string().min(8).max(64);
/** A phone's clock can be a little behind the server's. */
const CLOCK_SLACK_MS = 10 * 60_000;

// ───────────── Used when money moves ─────────────

/**
 * The shift a person has open now or, with `at`, had open at that moment (it may be counted since). Holds it until the
 * transaction ends, so it can't be counted in between. For "now" only an open one will do: if it was being counted while
 * this waited, the database looks at the row again and finds none.
 */
export async function shiftAt(tx: DbOrTx, a: { shopId: string; branchId: string | null; staffId: string; at?: Date }) {
  const at = a.at ?? new Date();
  const rows = await tx.$queryRaw<{ id: string; open: boolean }[]>`
    SELECT "id", "closedAt" IS NULL AS "open" FROM "CashShift"
    WHERE "shopId" = ${a.shopId} AND "staffId" = ${a.staffId} AND "branchId" IS NOT DISTINCT FROM ${a.branchId}
      AND "openedAt" <= ${new Date(at.getTime() + CLOCK_SLACK_MS)} AND ("closedAt" IS NULL OR (${!!a.at} AND "closedAt" > ${at}))
    ORDER BY ("openedAt" <= ${at}) DESC, "openedAt" DESC LIMIT 1 FOR SHARE`;
  return rows[0] ?? null;
}

const openWhere = (a: { shopId: string; branchId: string | null; staffId: string }) => ({ shopId: a.shopId, branchId: a.branchId, staffId: a.staffId, closedAt: null });

/** The drawer cash goes into or out of right now, or null. With shifts on, staff need one before handling cash. */
export async function shiftForCash(tx: DbOrTx, user: SessionUser, shop: { id: string; cashShifts: boolean }, branchId: string | null) {
  const s = await shiftAt(tx, { shopId: shop.id, branchId, staffId: user.id });
  if (s?.open) return s.id;
  if (shop.cashShifts && !isOwner(user)) throw conflict(NO_SHIFT);
  return null;
}
export const NO_SHIFT = "Open your shift first (Billing → Shift)";

/**
 * A cancelled bill's cash goes back to the customer. If the bill's own shift is still open it simply stops counting
 * there; if that shift was already counted, the cash comes out of the drawer of whoever is giving it back.
 */
export async function cashBackForCancel(tx: Prisma.TransactionClient, bill: { id: string; shopId: string; branchId: string | null; number: number; total: number; paymentMode: string; shiftId: string | null }, by: { id: string; name: string | null }) {
  const khata = await tx.khataEntry.findMany({ where: { billId: bill.id, type: "PAYMENT", paymentMode: "CASH", deletedAt: null }, select: { amount: true } });
  const amount = bill.paymentMode === "CASH" ? bill.total : khata.reduce((s, k) => s + k.amount, 0);
  if (amount <= 0) return;
  if (bill.shiftId) {
    const [own] = await tx.$queryRaw<{ open: boolean }[]>`SELECT "closedAt" IS NULL AS "open" FROM "CashShift" WHERE "id" = ${bill.shiftId} FOR SHARE`;
    if (own?.open) return;
  }
  const s = await shiftAt(tx, { shopId: bill.shopId, branchId: bill.branchId, staffId: by.id });
  if (s?.open) await tx.cashMove.create({ data: { shopId: bill.shopId, shiftId: s.id, type: "OUT", amount, reason: `Bill no. ${bill.number} cancelled`, billId: bill.id, clientRef: `cancel-${bill.id}`, byId: by.id, byName: by.name } });
}

/** How the drawers counted on a day came out together, and whether one from that day (or before) is still open. */
export async function shiftsOfDay(shopId: string, branchId: string | null, date: string) {
  const start = new Date(`${date}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 86_400_000);
  const [closed, open] = await Promise.all([
    db.cashShift.aggregate({ where: { shopId, branchId, closedAt: { gte: start, lt: end } }, _sum: { difference: true }, _count: true }),
    db.cashShift.findMany({ where: { shopId, branchId, closedAt: null, openedAt: { lt: end } }, select: { staffName: true } }),
  ]);
  return { counted: closed._count, difference: closed._sum.difference ?? 0, open: open.map((o) => o.staffName ?? "Staff") };
}

// ───────────── What should be in the drawer ─────────────

export type ShiftTotals = { opening: number; cashSales: number; khataCash: number; cashIn: number; cashOut: number; cashRefunds: number; cashExpenses: number; bills: number; sales: number; upi: number; card: number; other: number; khata: number };

async function totalsOf(tx: DbOrTx, shift: Pick<CashShift, "id" | "openingCash">) {
  const where = { shiftId: shift.id };
  const [bills, khata, refunds, expenses, moves] = await Promise.all([
    tx.bill.groupBy({ by: ["paymentMode"], where: { ...where, status: "PAID" }, _sum: { total: true }, _count: true }),
    tx.khataEntry.aggregate({ where: { ...where, type: "PAYMENT", paymentMode: "CASH", deletedAt: null }, _sum: { amount: true } }),
    tx.billRefund.aggregate({ where: { ...where, paymentMode: "CASH" }, _sum: { amount: true } }),
    tx.shopExpense.aggregate({ where: { ...where, paymentMode: "CASH", deletedAt: null }, _sum: { amount: true } }),
    tx.cashMove.groupBy({ by: ["type"], where, _sum: { amount: true } }),
  ]);
  const mode = (m: string) => bills.find((b) => b.paymentMode === m)?._sum.total ?? 0;
  const move = (t: string) => moves.find((m) => m.type === t)?._sum.amount ?? 0;
  const t: ShiftTotals = {
    opening: shift.openingCash,
    cashSales: mode("CASH"),
    khataCash: khata._sum.amount ?? 0,
    cashIn: move("IN"),
    cashOut: move("OUT"),
    cashRefunds: refunds._sum.amount ?? 0,
    cashExpenses: expenses._sum.amount ?? 0,
    bills: bills.reduce((s, b) => s + b._count, 0),
    sales: bills.reduce((s, b) => s + (b._sum.total ?? 0), 0),
    upi: mode("UPI"),
    card: mode("CARD"),
    other: mode("OTHER"),
    khata: mode("CREDIT"),
  };
  return { totals: t, expected: t.opening + t.cashSales + t.khataCash + t.cashIn - t.cashOut - t.cashRefunds - t.cashExpenses };
}

// ───────────── The person at the drawer ─────────────

export const zShiftOpen = z.object({ openingCash: zMoney, clientRef: zRef });

export async function openShift(user: SessionUser, input: z.infer<typeof zShiftOpen>) {
  requireBilling(user);
  const { shop, branchId } = await billingScope(user);
  if (!shop.cashShifts) throw forbidden("Cash shifts aren't switched on for this shop");
  const mine = openWhere({ shopId: shop.id, branchId, staffId: user.id });
  const again = await db.cashShift.findFirst({ where: { OR: [mine, { shopId: shop.id, staffId: user.id, clientRef: input.clientRef }] } });
  if (again) return { id: again.id, openedAt: again.openedAt.toISOString() };
  try {
    const s = await db.cashShift.create({ data: { shopId: shop.id, branchId, staffId: user.id, staffName: user.name ?? null, clientRef: input.clientRef, openingCash: input.openingCash } });
    await audit(actorOf(user), "shift.open", "CashShift", s.id, { after: { openingCash: s.openingCash } });
    return { id: s.id, openedAt: s.openedAt.toISOString() };
  } catch (e) {
    // Opened on another phone at the same moment.
    if (e && typeof e === "object" && "code" in e && e.code === "P2002") {
      const s = await db.cashShift.findFirst({ where: mine });
      if (s) return { id: s.id, openedAt: s.openedAt.toISOString() };
    }
    throw e;
  }
}

export const zCashMove = z.object({ type: z.enum(["IN", "OUT"]), amount: zMoney.min(1), reason: z.string().trim().min(3, "Say what it's for").max(200), clientRef: zRef });

export async function moveCash(user: SessionUser, input: z.infer<typeof zCashMove>) {
  requireBilling(user);
  const { shop, branchId } = await billingScope(user);
  await db.$transaction(async (tx) => {
    const s = await shiftAt(tx, { shopId: shop.id, branchId, staffId: user.id });
    if (!s?.open) throw conflict(NO_SHIFT);
    const made = await tx.cashMove.createMany({ skipDuplicates: true, data: [{ ...input, shopId: shop.id, shiftId: s.id, byId: user.id, byName: user.name ?? null }] });
    if (!made.count) return; // tapped twice
    await recordBillEvents(tx, user, [{ shopId: shop.id, branchId, type: input.type === "IN" ? "CASH_IN" : "CASH_OUT", amount: input.amount, reason: input.reason }]);
  });
  return { ok: true };
}

export const zShiftClose = z.object({ countedCash: zMoney, reason: z.string().trim().max(300).nullable().optional() });

/** Count the drawer and finish. With a difference and no reason yet, says what the difference is and asks for one. */
export async function closeShift(user: SessionUser, id: string, input: z.infer<typeof zShiftClose>) {
  requireBilling(user);
  const { shop, branchId } = await billingScope(user);
  const found = await db.cashShift.findFirst({ where: { id, shopId: shop.id, ...(isOwner(user) ? {} : { branchId }) } });
  if (!found) throw notFound("Shift");
  const own = found.staffId === user.id;
  if (!own && !canManage(user)) throw forbidden("Only the person whose shift it is, a manager or the owner can close it");
  const done = await db.$transaction(async (tx) => {
    // Waits for bills being saved into this shift right now.
    await tx.$queryRaw`SELECT 1 FROM "CashShift" WHERE "id" = ${id} FOR UPDATE`;
    const s = await tx.cashShift.findUniqueOrThrow({ where: { id } });
    if (s.closedAt) throw conflict("This shift is already closed");
    const { totals, expected } = await totalsOf(tx, s);
    const difference = input.countedCash - expected;
    if (difference !== 0 && (input.reason ?? "").length < 3) {
      if (s.firstCount == null) await tx.cashShift.update({ where: { id }, data: { firstCount: input.countedCash } });
      return { closed: false as const, difference, expected };
    }
    const firstCount = s.firstCount ?? input.countedCash;
    await tx.cashShift.update({
      where: { id },
      data: { closedAt: new Date(), closedById: user.id, closedByName: user.name ?? null, totals, expectedCash: expected, firstCount, countedCash: input.countedCash, difference, reason: input.reason || null },
    });
    if (difference !== 0 || firstCount !== input.countedCash || !own) {
      await recordBillEvents(tx, user, [
        { shopId: shop.id, branchId: s.branchId, type: "SHIFT_DIFF", amount: Math.abs(difference), reason: input.reason || null, flagged: true, details: { shiftId: id, person: s.staffName, expected, counted: input.countedCash, firstCount, difference } },
      ]);
    }
    await audit(actorOf(user), "shift.close", "CashShift", id, { after: { expected, counted: input.countedCash, firstCount, difference, reason: input.reason } }, tx);
    return { closed: true as const, difference, expected };
  });
  if (done.closed) await raiseAlerts(shop.id, found.branchId);
  return done;
}

/** The person's own shift now. What should be in the drawer isn't shown until they've counted. */
export async function myShift(user: SessionUser) {
  requireBilling(user);
  const { shop, branchId } = await billingScope(user);
  const mine = { shopId: shop.id, branchId, staffId: user.id };
  const s = await db.cashShift.findFirst({ where: openWhere(mine), include: { moves: { orderBy: { createdAt: "desc" } } } });
  const past = await db.cashShift.findMany({ where: { ...mine, closedAt: { not: null } }, orderBy: { openedAt: "desc" }, take: 10 });
  const bills = s ? await db.bill.count({ where: { shiftId: s.id, status: "PAID" } }) : 0;
  return {
    on: shop.cashShifts,
    open: s
      ? {
          id: s.id,
          openedAt: s.openedAt.toISOString(),
          openingCash: s.openingCash,
          bills,
          counted: s.firstCount != null,
          moves: s.moves.map((m) => ({ id: m.id, type: m.type, amount: m.amount, reason: m.reason, at: m.createdAt.toISOString() })),
        }
      : null,
    past: past.map((p) => shape(p)),
  };
}
export type MyShift = Awaited<ReturnType<typeof myShift>>;

const shape = (s: CashShift) => ({
  id: s.id,
  staffId: s.staffId,
  name: s.staffName ?? "Staff",
  branchId: s.branchId,
  openedAt: s.openedAt.toISOString(),
  closedAt: s.closedAt?.toISOString() ?? null,
  closedBy: s.closedById && s.closedById !== s.staffId ? s.closedByName : null,
  openingCash: s.openingCash,
  totals: s.totals as ShiftTotals | null,
  expected: s.expectedCash,
  firstCount: s.firstCount,
  counted: s.countedCash,
  difference: s.difference,
  reason: s.reason,
  reviewedBy: s.reviewedAt ? (s.reviewedBy ?? "Someone") : null,
  reviewNote: s.reviewNote,
  /** Cash bills made in the shift without internet that arrived after it was counted. */
  late: 0,
});
export type ShiftRow = ReturnType<typeof shape>;

// ───────────── Managers and the owner ─────────────

/** Shifts still open or closed in a period, the outlet's (manager) or the ones asked for (owner). */
export async function listShifts(user: SessionUser, f: { from: string; to: string; branchId: string | null | undefined }) {
  requireManager(user);
  const { shop, branchId } = await billingScope(user);
  const range = { gte: new Date(`${f.from}T00:00:00+05:30`), lt: new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000) };
  const br = isOwner(user) ? (f.branchId === undefined ? {} : { branchId: f.branchId }) : { branchId };
  const rows = await db.cashShift.findMany({ where: { shopId: shop.id, ...br, OR: [{ closedAt: null }, { closedAt: range }] }, orderBy: { openedAt: "desc" }, take: 200 });
  return Promise.all(
    rows.map(async (s) => {
      const row = { ...shape(s), canReview: !!s.closedAt && !s.reviewedAt && (isOwner(user) || s.staffId !== user.id), canClose: !s.closedAt };
      if (s.closedAt) {
        const late = await db.bill.aggregate({ where: { shiftId: s.id, paymentMode: "CASH", syncedAt: { gt: s.closedAt } }, _sum: { total: true } });
        return { ...row, late: late._sum.total ?? 0 };
      }
      // Managers don't see what their own drawer should hold before they count it either.
      if (!isOwner(user) && s.staffId === user.id) return row;
      const live = await totalsOf(db, s);
      return { ...row, totals: live.totals, expected: live.expected };
    }),
  );
}
export type ShiftListRow = Awaited<ReturnType<typeof listShifts>>[number];

export async function reviewShift(user: SessionUser, id: string, note: string | null) {
  requireManager(user);
  const { shop, branchId } = await billingScope(user);
  const s = await db.cashShift.findFirst({ where: { id, shopId: shop.id, ...(isOwner(user) ? {} : { branchId }) } });
  if (!s) throw notFound("Shift");
  if (!s.closedAt) throw badRequest("This shift isn't closed yet");
  if (!isOwner(user) && s.staffId === user.id) throw forbidden("Someone else has to check your own shift");
  const r = await db.cashShift.updateMany({ where: { id, reviewedAt: null }, data: { reviewedAt: new Date(), reviewedById: user.id, reviewedBy: user.name ?? null, reviewNote: note || null } });
  if (r.count !== 1) throw conflict("Already checked");
  await audit(actorOf(user), "shift.review", "CashShift", id, { after: { difference: s.difference == null ? null : formatINR(s.difference), note } });
  return { ok: true };
}
