import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { BillRequest, Prisma } from "@/generated/prisma/client";
import { billFingerprint, DEVICE_EVENTS, overDiscountLimit, refundForLines, removedFromOrder } from "@/lib/bill-checks";
import { formatINR } from "@/lib/money";
import { MAX_ITEM_PRICE } from "@/lib/pos/sync";
import { audit } from "./audit";
import { recordBillEvents } from "./bill-events";
import { billingShopFor, istDate, voidBillIn } from "./billing";
import { billingScope } from "./branches";
import { notifyUsers, shopOwnerUserIds } from "./notification";
import { listAlerts, outletManagers, raiseAlerts, reviewAlert } from "./alerts";
import { listShifts, shiftAt } from "./shifts";
import { alertRules } from "@/lib/alerts";
import { canKitchen, canManage, isOwner, requireBilling, requireManager, requireWaiter } from "./staff-access";

/**
 * Bill checks: who may take money off a bill, and the owner's record of it.
 * - Before billing: staff ask for a big discount, or for a table's bill to be below its order. The approval fits only
 *   that one bill (checked in billing.ts when the bill is saved).
 * - After billing: the bill never changes. A correction is a refund record next to it, or the whole bill is cancelled.
 *   Staff ask, the owner decides; an owner's own changes go straight through and are marked as such.
 * - An outlet's manager decides too, up to the owner's limit per bill, and never on something they asked for themselves.
 * - Everything is written to BillEvent, which nobody can edit or delete (database triggers).
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const LINK = "/shop/billing/checks";
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
/** A request made before billing is only useful while the customer is at the counter. */
const STALE_MS = 3 * 3_600_000;
const BEFORE_BILLING = ["DISCOUNT", "TABLE_LOWER"] as const;

/** What a request takes off its bill in all, counting refunds already given: small steps don't get around the limit. */
const takesOff = (r: Pick<BillRequest, "billId" | "amount" | "proposedTotal">, billTotal: number | null | undefined) => (r.billId && billTotal != null ? billTotal - r.proposedTotal : r.amount);

type ShopRules = { id: string; managerLimit: number };
/** Why this person can't answer this request, or null if they can. */
function whyNot(user: SessionUser, shop: ShopRules, r: BillRequest, billTotal: number | null | undefined) {
  if (isOwner(user)) return null;
  if (!canManage(user)) return "Only a manager or the shop owner can approve this";
  if (r.requestedById === user.id) return "Someone else has to answer your own request";
  if (takesOff(r, billTotal) > shop.managerLimit) return `Above your limit of ${formatINR(shop.managerLimit)}. The owner has to answer this`;
  return null;
}

/** Tell whoever can answer: the owner, and the outlet's managers if it's within their limit. */
async function notifyApprovers(shop: ShopRules, r: BillRequest, billTotal: number | null, n: { title: string; body: string }) {
  const managers = takesOff(r, billTotal) <= shop.managerLimit ? await outletManagers(shop.id, r.branchId) : [];
  await notifyUsers([...(await shopOwnerUserIds(shop.id)), ...managers].filter((id) => id !== r.requestedById), { type: "SHOP", ...n, link: LINK });
}

const zReason = z.string().trim().min(3, "Give a reason").max(200);

// ───────────────────────────── Asking before billing ─────────────────────────────

export const zApprovalAsk = z.object({
  /** The bill's id on the device: the approval works for this bill only. */
  billClientId: z.string().min(8).max(64),
  clientRef: z.string().min(8).max(64),
  tableOrderId: z.string().max(40).nullable().optional(),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        variant: z.string().trim().max(60).nullable().optional(),
        quantity: z.number().positive().max(100_000),
        unitPrice: z.number().int().min(0).max(MAX_ITEM_PRICE),
      }),
    )
    .min(1)
    .max(300),
  discount: z.number().int().min(0).max(100_000_000),
  reason: zReason,
});

export async function askApproval(user: SessionUser, input: z.infer<typeof zApprovalAsk>) {
  requireBilling(user);
  const { shop, branch } = await billingScope(user);
  const again = await db.billRequest.findUnique({ where: { shopId_clientRef: { shopId: shop.id, clientRef: input.clientRef } } });
  if (again) return view(again);
  const subtotal = input.items.reduce((s, i) => s + Math.round(i.unitPrice * i.quantity), 0);
  if (input.discount > subtotal) throw badRequest("Discount can't be more than the bill amount");
  const order = input.tableOrderId ? await db.tableOrder.findFirst({ where: { id: input.tableOrderId, shopId: shop.id }, include: { items: { where: { cancelled: false } } } }) : null;
  if (input.tableOrderId && !order) throw notFound("Order");
  const removed = order ? removedFromOrder(order.items, input.items) : [];
  if (!removed.length && !overDiscountLimit(subtotal, input.discount, shop.discountLimitBps)) throw badRequest("This bill doesn't need approval");
  const total = subtotal - input.discount;
  const offOrder = removed.reduce((s, r) => s + r.amount, 0);
  const r = await db.$transaction(async (tx) => {
    // Asking again for the same bill replaces the earlier request.
    await tx.billRequest.updateMany({ where: { shopId: shop.id, billClientId: input.billClientId, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date() } });
    return tx.billRequest.create({
      data: {
        shopId: shop.id,
        branchId: branch.id,
        kind: removed.length ? "TABLE_LOWER" : "DISCOUNT",
        clientRef: input.clientRef,
        billClientId: input.billClientId,
        tableOrderId: order?.id ?? null,
        originalTotal: subtotal + offOrder,
        proposedTotal: total,
        amount: offOrder + input.discount,
        reason: input.reason,
        details: { items: input.items, subtotal, discount: input.discount, removed, table: order?.tableName ?? null, fingerprint: billFingerprint(input.items) } as unknown as Prisma.InputJsonValue,
        requestedById: user.id,
        requestedByName: user.name ?? null,
      },
    });
  });
  await notifyApprovers(shop, r, null, {
    title: removed.length ? `${order!.tableName}: approve a lower bill?` : "Approve a discount?",
    body: `${user.name ?? "Counter"} asks to take ${formatINR(r.amount)} off ${formatINR(r.originalTotal)}. Reason: ${r.reason}`,
  });
  return view(r);
}

const view = (r: BillRequest) => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  amount: r.amount,
  originalTotal: r.originalTotal,
  proposedTotal: r.proposedTotal,
  decidedByName: r.decidedByName,
  decisionNote: r.decisionNote,
});
export type ApprovalView = ReturnType<typeof view>;

async function requestOf(user: SessionUser, id: string) {
  requireBilling(user);
  const { shop, branchId } = await billingScope(user);
  const r = await db.billRequest.findFirst({ where: { id, shopId: shop.id, ...(isOwner(user) ? {} : { branchId }) } });
  if (!r) throw notFound("Request");
  return r;
}

export const getApproval = async (user: SessionUser, id: string) => view(await requestOf(user, id));

/** Staff take back their own request (closed the bill, or changed it). */
export async function withdrawRequest(user: SessionUser, id: string) {
  const r = await requestOf(user, id);
  if (r.requestedById !== user.id && !isOwner(user)) throw forbidden("Only the person who asked can take it back");
  await db.billRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date() } });
  return { ok: true };
}

// ───────────────────────────── After billing: refunds and cancelling ─────────────────────────────

export const zAdjust = z.object({
  type: z.enum(["REFUND", "CANCEL"]),
  /** From the device: tapping twice asks (or refunds) once. */
  clientRef: z.string().min(8).max(64),
  reason: zReason,
  /** Refund for these items… */
  lines: z.array(z.object({ billItemId: z.string().max(40), quantity: z.number().positive().max(100_000) })).max(300).optional(),
  /** …or simply this much. */
  amount: z.number().int().min(1).max(2_000_000_000).optional(),
  paymentMode: z.enum(["CASH", "UPI", "CARD", "OTHER"]).default("CASH"),
  /** The items came back and can be sold again. */
  restock: z.boolean().default(false),
});
export type AdjustInput = z.input<typeof zAdjust>;

type RefundLine = { billItemId: string; name: string; quantity: number; amount: number };
type RefundDetails = { lines: RefundLine[] | null; paymentMode: "CASH" | "UPI" | "CARD" | "OTHER" | "CREDIT"; restock: boolean };
const withAll = { items: true, refunds: true } as const;
type FullBill = Prisma.BillGetPayload<{ include: typeof withAll }>;

const refundedOf = (bill: FullBill) => bill.refunds.reduce((s, r) => s + r.amount, 0);
function refundedQty(bill: FullBill, itemId: string) {
  return bill.refunds.flatMap((r) => (r.lines as RefundLine[] | null) ?? []).reduce((s, l) => s + (l.billItemId === itemId ? l.quantity : 0), 0);
}

/** What a refund comes to, checked against what's left on the bill. */
function priceRefund(bill: FullBill, wanted: { lines?: { billItemId: string; quantity: number }[]; amount?: number }) {
  const left = bill.total - refundedOf(bill);
  let lines: RefundLine[] | null = null;
  let amount = wanted.amount ?? 0;
  if (wanted.lines?.length) {
    const qty = new Map<string, number>();
    for (const l of wanted.lines) qty.set(l.billItemId, (qty.get(l.billItemId) ?? 0) + l.quantity);
    lines = [...qty].map(([id, quantity]) => {
      const item = bill.items.find((i) => i.id === id);
      if (!item) throw badRequest("An item isn't on this bill");
      if (quantity > item.quantity - refundedQty(bill, id) + 1e-6) throw conflict(`${item.name}: more than what's left on the bill`);
      return { billItemId: id, name: item.name, quantity, amount: refundForLines(bill, [{ lineTotal: item.lineTotal, quantity: item.quantity, refund: quantity }]) };
    });
    const sum = lines.reduce((s, l) => s + l.amount, 0);
    // Rounding each item can go a few paise over a bill with a discount.
    amount = sum > left && sum - left <= lines.length ? left : sum;
  }
  if (amount <= 0) throw badRequest("Choose the items or enter the amount to give back");
  if (amount > left) throw conflict(left > 0 ? `Only ${formatINR(left)} is left on this bill` : "This bill is already fully refunded");
  return { amount, lines };
}

export async function adjustBill(user: SessionUser, billId: string, input: z.infer<typeof zAdjust>) {
  requireBilling(user);
  const { shop, branchId } = await billingScope(user);
  // Staff only see their own outlet's bills.
  const bill = await db.bill.findFirst({ where: { id: billId, shopId: shop.id, ...(isOwner(user) ? {} : { branchId }) }, include: withAll });
  if (!bill) throw notFound("Bill");
  const again = await db.billRequest.findUnique({ where: { shopId_clientRef: { shopId: shop.id, clientRef: input.clientRef } } });
  if (again) return view(again);
  if (bill.status === "VOID") throw conflict("This bill is already cancelled");
  if (await db.billRequest.count({ where: { billId, status: "PENDING" } })) throw conflict("A change to this bill is already waiting for approval");
  const refunded = refundedOf(bill);
  let amount = bill.total;
  let details: RefundDetails | Record<string, never> = {};
  if (input.type === "REFUND") {
    const p = priceRefund(bill, input);
    amount = p.amount;
    // On khata the customer hasn't paid: the amount comes off what they owe.
    details = { lines: p.lines, paymentMode: bill.khataCustomerId ? "CREDIT" : input.paymentMode, restock: input.restock && !!p.lines };
  } else if (refunded) throw conflict("Part of this bill was already refunded. Refund the rest instead of cancelling it.");
  const owner = isOwner(user);
  const data = {
    shopId: shop.id,
    branchId: bill.branchId,
    kind: input.type,
    clientRef: input.clientRef,
    billId: bill.id,
    originalTotal: bill.total - refunded,
    proposedTotal: bill.total - refunded - amount,
    amount,
    reason: input.reason,
    details: details as unknown as Prisma.InputJsonValue,
    requestedById: user.id,
    requestedByName: user.name ?? null,
  };
  if (owner) {
    const r = await db.$transaction(async (tx) => {
      const req = await tx.billRequest.create({ data: { ...data, status: "APPROVED", decidedById: user.id, decidedByName: user.name ?? null, decidedAt: new Date(), selfApproved: true, usedAt: new Date() } });
      await applyChange(tx, user, req);
      return req;
    });
    await raiseAlerts(shop.id, bill.branchId);
    return view(r);
  }
  const r = await db.billRequest.create({ data });
  await audit(actorOf(user), "bill.change_asked", "Bill", bill.id, { after: { kind: r.kind, amount: r.amount, reason: r.reason } });
  await notifyApprovers(shop, r, bill.total, {
    title: r.kind === "CANCEL" ? `Cancel bill no. ${bill.number}?` : `Refund ${formatINR(r.amount)} on bill no. ${bill.number}?`,
    body: `${user.name ?? "Counter"} asks. Reason: ${r.reason}`,
  });
  return view(r);
}

/** Carry out an approved refund or cancellation. Same transaction as the approval: both happen, or neither. */
async function applyChange(tx: Prisma.TransactionClient, owner: SessionUser, req: BillRequest) {
  await tx.$queryRaw`SELECT 1 FROM "Bill" WHERE "id" = ${req.billId} FOR UPDATE`;
  const bill = await tx.bill.findUniqueOrThrow({ where: { id: req.billId! }, include: withAll });
  if (bill.status === "VOID") throw conflict("This bill is already cancelled");
  if (req.kind === "CANCEL") return voidBillIn(tx, owner, bill, req.reason, req);
  const d = req.details as unknown as RefundDetails;
  // Checked again: another refund may have gone through since it was asked.
  const { amount } = priceRefund(bill, d.lines ? { lines: d.lines } : { amount: req.amount });
  if (amount !== req.amount) throw conflict("This bill changed since the request. Ask again.");
  const today = istDate();
  // Cash goes back over the counter: out of the drawer of the person who asked.
  const drawer = d.paymentMode === "CASH" ? await shiftAt(tx, { shopId: bill.shopId, branchId: bill.branchId, staffId: req.requestedById }) : null;
  await tx.billRefund.create({
    data: {
      shopId: bill.shopId,
      branchId: bill.branchId,
      billId: bill.id,
      requestId: req.id,
      amount,
      paymentMode: d.paymentMode,
      businessDate: today,
      reason: req.reason,
      lines: (d.lines ?? undefined) as Prisma.InputJsonValue | undefined,
      restocked: d.restock,
      requestedById: req.requestedById,
      approvedById: owner.id,
      approvedByName: owner.name ?? null,
      shiftId: drawer?.open ? drawer.id : null,
    },
  });
  if (d.paymentMode === "CREDIT" && bill.khataCustomerId) {
    await tx.khataEntry.create({
      data: {
        shopId: bill.shopId,
        customerId: bill.khataCustomerId,
        branchId: bill.branchId,
        type: "REFUND",
        amount,
        billId: bill.id,
        billNumber: bill.number,
        businessDate: today,
        note: req.reason,
        createdById: owner.id,
        createdByName: owner.name,
      },
    });
    await tx.khataCustomer.update({ where: { id: bill.khataCustomerId }, data: { balance: { decrement: amount } } });
  }
  if (d.restock) {
    for (const l of d.lines ?? []) {
      const item = bill.items.find((i) => i.id === l.billItemId)!;
      if (item.stockItemId) {
        const rows = await tx.$queryRaw<{ quantity: number }[]>`UPDATE "StockItem" SET "quantity" = ROUND(("quantity" + ${l.quantity})::numeric, 3), "updatedAt" = NOW() WHERE "id" = ${item.stockItemId} RETURNING "quantity"`;
        if (rows[0]) await tx.stockMovement.create({ data: { itemId: item.stockItemId, type: "RETURN", quantity: l.quantity, balance: Number(rows[0].quantity), billId: bill.id, note: `Bill ${bill.number} refund`, createdById: owner.id } });
      } else if (item.inventoryId && Math.round(l.quantity) > 0) {
        await tx.$executeRaw`UPDATE "ShopInventory" SET "stock" = "stock" + ${Math.round(l.quantity)}, "updatedAt" = NOW() WHERE "id" = ${item.inventoryId} AND "trackStock" = true`;
      }
    }
  }
  await recordBillEvents(tx, owner, [
    {
      shopId: bill.shopId,
      branchId: bill.branchId,
      type: "REFUND",
      billId: bill.id,
      billNumber: bill.number,
      requestId: req.id,
      amount,
      reason: req.reason,
      details: { askedBy: req.requestedByName, byOwner: isOwner(owner), mode: d.paymentMode, lines: d.lines, billTotal: bill.total, revisedTotal: req.proposedTotal, cashier: bill.cashierName },
    },
  ]);
  await audit(actorOf(owner), "bill.refund", "Bill", bill.id, { before: { total: req.originalTotal }, after: { total: req.proposedTotal, refund: amount, mode: d.paymentMode, reason: req.reason, requestId: req.id } }, tx);
}

export const zDecision = z.object({ action: z.enum(["approve", "reject", "withdraw"]), note: z.string().trim().max(200).nullable().optional() });

export async function decideRequest(user: SessionUser, id: string, input: z.infer<typeof zDecision>) {
  if (input.action === "withdraw") return withdrawRequest(user, id);
  requireManager(user);
  const r = await requestOf(user, id);
  const { shop } = await billingScope(user);
  const billNow = r.billId ? await db.bill.findUnique({ where: { id: r.billId }, select: { total: true } }) : null;
  const no = whyNot(user, shop, r, billNow?.total);
  if (no) throw forbidden(no);
  const approve = input.action === "approve";
  await db.$transaction(async (tx) => {
    const done = await tx.billRequest.updateMany({
      where: { id, status: "PENDING" },
      data: {
        status: approve ? "APPROVED" : "REJECTED",
        decidedById: user.id,
        decidedByName: user.name ?? null,
        decidedAt: new Date(),
        decisionNote: input.note || null,
        selfApproved: r.requestedById === user.id,
        // A refund or cancellation is carried out right here; an approval before billing is used when the bill is saved.
        ...(approve && r.billId ? { usedAt: new Date() } : {}),
      },
    });
    if (done.count !== 1) throw conflict("This request was already answered or taken back");
    if (approve && r.billId) await applyChange(tx, user, r);
    if (!approve) {
      const bill = r.billId ? await tx.bill.findUnique({ where: { id: r.billId }, select: { number: true } }) : null;
      await recordBillEvents(tx, user, [
        { shopId: r.shopId, branchId: r.branchId, type: "REQUEST_REJECTED", billId: r.billId, billNumber: bill?.number ?? null, tableOrderId: r.tableOrderId, requestId: r.id, amount: r.amount, reason: input.note || null, details: { kind: r.kind, askedBy: r.requestedByName, askedFor: r.reason } },
      ]);
    }
    await audit(actorOf(user), approve ? "bill.request_approve" : "bill.request_reject", "BillRequest", r.id, { after: { kind: r.kind, amount: r.amount, note: input.note } }, tx);
  });
  await raiseAlerts(r.shopId, r.branchId);
  if (r.requestedById !== user.id) {
    await notifyUsers([r.requestedById], {
      type: "SHOP",
      title: `${user.name ?? "The owner"} ${approve ? "approved it" : "declined"}`,
      body: `${formatINR(r.amount)} off · ${r.reason}${input.note ? ` · ${input.note}` : ""}`,
      link: r.billId ? "/shop/billing/bills" : "/shop/billing",
    });
  }
  return { ok: true };
}

// ───────────────────────────── What the counter reports ─────────────────────────────

export const zDeviceEvents = z.object({
  events: z
    .array(
      z.object({
        clientRef: z.string().min(8).max(64),
        type: z.enum(DEVICE_EVENTS),
        at: z.coerce.date(),
        branchId: z.string().max(40).nullable().optional(),
        /** The bill's id on the device, or on the server. */
        billRef: z.string().max(64).nullable().optional(),
        tableOrderId: z.string().max(40).nullable().optional(),
        amount: z.number().int().min(0).max(2_000_000_000).nullable().optional(),
        items: z.array(z.object({ name: z.string().max(120), quantity: z.number(), unitPrice: z.number() })).max(300).optional(),
        note: z.string().max(200).nullable().optional(),
      }),
    )
    .min(1)
    .max(100),
});

/** Things that happen only on the device: holds removed, bills cleared, reprints. Safe to send twice. */
export async function saveDeviceEvents(user: SessionUser, input: z.infer<typeof zDeviceEvents>) {
  if (input.events.some((e) => e.type !== "KOT_PRINT")) requireBilling(user);
  else if (!canKitchen(user)) requireWaiter(user);
  const { shop, branch, branches } = await billingScope(user);
  const refs = [...new Set(input.events.map((e) => e.billRef).filter((x): x is string => !!x))];
  const bills = refs.length ? await db.bill.findMany({ where: { shopId: shop.id, OR: [{ id: { in: refs } }, { clientId: { in: refs } }] }, select: { id: true, clientId: true, number: true, total: true, branchId: true } }) : [];
  await recordBillEvents(
    db,
    user,
    input.events.map((e) => {
      const bill = bills.find((b) => b.id === e.billRef || b.clientId === e.billRef);
      return {
        shopId: shop.id,
        branchId: bill ? bill.branchId : e.branchId !== undefined && branches.some((x) => x.id === e.branchId) ? e.branchId : branch.id,
        type: e.type,
        billId: bill?.id ?? null,
        billNumber: bill?.number ?? null,
        tableOrderId: e.tableOrderId ?? null,
        amount: bill?.total ?? e.amount ?? null,
        reason: e.note || null,
        // A finished bill that never reached the shop's records: money may have been taken for it.
        flagged: e.type === "BILL_DROPPED",
        clientRef: e.clientRef,
        occurredAt: e.at.getTime() > Date.now() ? new Date() : e.at,
        details: e.items?.length ? { items: e.items } : undefined,
      };
    }),
  );
  await raiseAlerts(shop.id, branch.id);
  return { ok: true };
}

// ───────────────────────────── The owner's screen ─────────────────────────────

export async function reviewEvent(user: SessionUser, id: string, note: string | null) {
  requireManager(user);
  const { shop, branchId } = await billingScope(user);
  // A manager checks their own outlet, and not what they did themselves.
  const mine = isOwner(user) ? {} : { branchId, NOT: { staffId: user.id } };
  const r = await db.billEvent.updateMany({ where: { id, shopId: shop.id, ...mine, reviewedAt: null }, data: { reviewedAt: new Date(), reviewedById: user.id, reviewNote: note || null } });
  if (r.count !== 1) throw conflict(isOwner(user) ? "Already checked" : "Already checked, or not yours to check");
  return { ok: true };
}

export async function reviewShopAlert(user: SessionUser, id: string, note: string | null) {
  requireManager(user);
  const { shop, branchId } = await billingScope(user);
  return reviewAlert(user, shop.id, isOwner(user) ? undefined : branchId, id, note);
}

export type ChecksFilter = { from: string; to: string; allBranches?: boolean; staffId?: string; type?: string; onlyFlagged?: boolean };

export async function billChecks(user: SessionUser, f: ChecksFilter) {
  requireManager(user);
  if (!isDay(f.from) || !isDay(f.to) || f.from > f.to) throw badRequest("Choose a valid date range");
  const owner = isOwner(user);
  const scope = await billingScope(user);
  const { shop, branch } = scope;
  // A manager's view stops at their own outlet.
  const branches = owner ? scope.branches : [branch];
  const all = owner && !!f.allBranches && branches.length > 1;
  const br = all ? {} : { branchId: branch.id };
  const range = { gte: f.from, lte: f.to };
  const inRange = { shopId: shop.id, ...br, businessDate: range };
  const eventWhere = { ...inRange, ...(f.staffId ? { staffId: f.staffId } : {}), ...(f.type ? { type: f.type } : {}), ...(f.onlyFlagged ? { flagged: true, reviewedAt: null } : {}) };
  const [pending, bills, refunds, byType, byStaff, billsByStaff, billsByBranch, refundsByBranch, closes, events, eventCount, toCheck, refundsByStaff, alerts, shifts] = await Promise.all([
    // Requests from every outlet: the owner may be looking at another one.
    db.billRequest.findMany({
      where: { shopId: shop.id, ...(owner ? {} : { branchId: branch.id }), status: "PENDING", OR: [{ kind: { in: ["REFUND", "CANCEL"] } }, { kind: { in: [...BEFORE_BILLING] }, requestedAt: { gte: new Date(Date.now() - STALE_MS) } }] },
      include: { bill: { select: { number: true, billedAt: true, cashierName: true, total: true } } },
      orderBy: { requestedAt: "asc" },
      take: 100,
    }),
    db.bill.groupBy({ by: ["status"], where: inRange, _sum: { total: true, discount: true }, _count: true }),
    db.billRefund.aggregate({ where: inRange, _sum: { amount: true }, _count: true }),
    db.billEvent.groupBy({ by: ["type"], where: inRange, _count: true, _sum: { amount: true } }),
    db.billEvent.groupBy({ by: ["staffId", "type"], where: inRange, _count: true, _sum: { amount: true } }),
    db.bill.groupBy({ by: ["cashierId", "status"], where: inRange, _count: true, _sum: { total: true, discount: true } }),
    db.bill.groupBy({ by: ["branchId", "status"], where: { shopId: shop.id, businessDate: range }, _count: true, _sum: { total: true } }),
    db.billRefund.groupBy({ by: ["branchId"], where: { shopId: shop.id, businessDate: range }, _sum: { amount: true } }),
    db.dayClose.findMany({ where: { shopId: shop.id, businessDate: range, ...(all ? {} : { branchKey: branch.id ?? "" }) }, orderBy: { businessDate: "desc" }, take: 62 }),
    db.billEvent.findMany({ where: eventWhere, orderBy: { occurredAt: "desc" }, take: 200 }),
    db.billEvent.count({ where: eventWhere }),
    db.billEvent.count({ where: { ...inRange, flagged: true, reviewedAt: null } }),
    db.billRefund.groupBy({ by: ["requestedById"], where: inRange, _sum: { amount: true } }),
    // Alerts still open show from every outlet, like requests.
    listAlerts(user, shop.id, owner ? undefined : branch.id, f.from, f.to),
    shop.cashShifts ? listShifts(user, { from: f.from, to: f.to, branchId: all ? undefined : branch.id }) : [],
  ]);
  const sumOf = (status: "PAID" | "VOID") => bills.find((b) => b.status === status);
  const paid = sumOf("PAID")?._sum.total ?? 0;
  const cancelled = sumOf("VOID")?._sum.total ?? 0;
  const refunded = refunds._sum.amount ?? 0;

  const staffIds = [...new Set([...billsByStaff.map((x) => x.cashierId), ...byStaff.map((x) => x.staffId), ...refundsByStaff.map((x) => x.requestedById)])];
  const billIds = [...new Set(events.map((e) => e.billId).filter((x): x is string => !!x))];
  const [names, eventBills] = await Promise.all([
    db.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }),
    db.bill.findMany({ where: { id: { in: billIds } }, select: { id: true, businessDate: true, branchId: true } }),
  ]);
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? "Closed branch";
  const staff = staffIds
    .map((id) => {
      const ev = (types: string[]) => byStaff.filter((x) => x.staffId === id && types.includes(x.type)).reduce((s, x) => s + x._count, 0);
      const own = billsByStaff.filter((x) => x.cashierId === id);
      return {
        id,
        name: names.find((n) => n.id === id)?.name ?? "Staff",
        bills: own.reduce((s, x) => s + x._count, 0),
        billed: own.reduce((s, x) => s + (x._sum.total ?? 0), 0),
        discount: own.find((x) => x.status === "PAID")?._sum.discount ?? 0,
        /** Bills this person made that were cancelled later. */
        cancelled: own.find((x) => x.status === "VOID")?._sum.total ?? 0,
        refunds: refundsByStaff.find((x) => x.requestedById === id)?._sum.amount ?? 0,
        removed: ev(["ITEM_REMOVED", "ITEM_CANCELLED", "ORDER_CANCELLED", "TABLE_LOWER", "HELD_REMOVED", "CART_CLEARED", "BILL_DROPPED"]),
        reprints: ev(["REPRINT"]),
      };
    })
    .sort((a, b) => b.billed - a.billed || a.name.localeCompare(b.name));

  return {
    from: f.from,
    to: f.to,
    branch: branch.name,
    multi: branches.length > 1,
    owner,
    me: user.id,
    controls: { on: shop.billControls, limitBps: shop.discountLimitBps, managerLimit: shop.managerLimit, shifts: shop.cashShifts, alerts: shop.alertsOn, rules: alertRules(shop.alertRules) },
    alerts: alerts.map((a) => ({ ...a, branch: branches.length > 1 ? branchName(a.branchId) : null })),
    shifts: shifts.map((s) => ({ ...s, branch: branches.length > 1 ? branchName(s.branchId) : null })),
    pending: pending.map((r) => ({
      ...view(r),
      /** Set when this person can't answer it (their own, or above their limit). */
      blocked: whyNot(user, shop, r, r.bill?.total),
      reason: r.reason,
      by: r.requestedByName ?? "Staff",
      at: r.requestedAt.toISOString(),
      branch: branches.length > 1 ? branchName(r.branchId) : null,
      billNumber: r.bill?.number ?? null,
      cashier: r.bill?.cashierName ?? null,
      details: r.details as { items?: Line[]; discount?: number; table?: string | null; removed?: { name: string; ordered: number; billed: number; amount: number }[]; lines?: RefundLine[] | null; paymentMode?: string; restock?: boolean },
    })),
    /** Billed at first, what came off afterwards, and what's left. */
    totals: {
      billed: paid + cancelled,
      billCount: bills.reduce((s, b) => s + b._count, 0),
      cancelled,
      cancelledCount: sumOf("VOID")?._count ?? 0,
      refunded,
      refundCount: refunds._count,
      net: paid - refunded,
      discount: sumOf("PAID")?._sum.discount ?? 0,
    },
    types: byType.map((t) => ({ type: t.type, count: t._count, amount: t._sum.amount ?? 0 })).sort((a, b) => b.count - a.count),
    staff,
    branches:
      branches.length > 1
        ? branches.map((b) => {
            const rows = billsByBranch.filter((x) => x.branchId === b.id);
            return { name: b.name, billed: rows.reduce((s, x) => s + (x._sum.total ?? 0), 0), cancelled: rows.find((x) => x.status === "VOID")?._sum.total ?? 0, refunded: refundsByBranch.find((x) => x.branchId === b.id)?._sum.amount ?? 0 };
          })
        : [],
    /** Cash that should have been in the drawer against what was counted. */
    cash: closes.map((c) => ({ date: c.businessDate, branch: branches.length > 1 ? branchName(c.branchKey || null) : null, expected: c.expectedCash, counted: c.countedCash, difference: c.countedCash == null ? null : c.countedCash - c.expectedCash })),
    toCheck,
    eventCount,
    events: events.map((e) => {
      const b = eventBills.find((x) => x.id === e.billId);
      return {
        id: e.id,
        type: e.type,
        at: e.occurredAt.toISOString(),
        by: e.staffName ?? "Staff",
        /** Something a manager did is checked by someone else. */
        own: !owner && e.staffId === user.id,
        branch: branches.length > 1 ? branchName(e.branchId) : null,
        billId: e.billId,
        billNumber: e.billNumber,
        billDate: b?.businessDate ?? null,
        amount: e.amount,
        reason: e.reason,
        flagged: e.flagged,
        reviewedAt: e.reviewedAt?.toISOString() ?? null,
        reviewNote: e.reviewNote,
        details: (e.details ?? {}) as Record<string, unknown>,
      };
    }),
  };
}
type Line = { name: string; variant?: string | null; quantity: number; unitPrice: number };
export type BillChecks = Awaited<ReturnType<typeof billChecks>>;
