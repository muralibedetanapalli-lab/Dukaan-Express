import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { HeldBill, Prisma } from "@/generated/prisma/client";
import { billFingerprint, removedFromOrder } from "@/lib/bill-checks";
import { holdCode, type HoldLine } from "@/lib/pos/hold";
import { raiseAlerts } from "./alerts";
import { recordBillEvents } from "./bill-events";
import { heldLower } from "./billing";
import { billingScope } from "./branches";
import { requireModule } from "./plan";
import { requireBilling, requireWaiter } from "./staff-access";

/**
 * Bills on hold. Every hold has a number (H001…) and a name, and any counter at the outlet can find it and carry on.
 * Two kinds: a counter bill (its lines are kept here), and a table's order (the order itself stays as it is: items,
 * kitchen tickets and seats; the hold is a name to find it by). `version` goes up with each change; a counter that
 * looks at an older one is told so instead of overwriting it, and a hold can be billed once.
 */

const zLine = z.object({
  key: z.string().max(100),
  inventoryId: z.string().max(40).nullable(),
  source: z.enum(["inv", "menu", "stock"]).nullable(),
  name: z.string().trim().min(1).max(120),
  variant: z.string().max(60).nullable(),
  unitPrice: z.number().int().min(0).max(100_000_000),
  quantity: z.number().positive().max(100_000),
  trackStock: z.boolean(),
  stock: z.number(),
  measure: z.enum(["kg", "g", "l", "ml"]).nullable().optional(),
});

export const zHold = z.object({
  /** Made on the device, so sending it twice keeps one hold. */
  clientId: z.string().min(8).max(64),
  /** Putting a resumed bill back: the hold it came from, as the counter last saw it. */
  id: z.string().max(40).nullable().optional(),
  version: z.number().int().optional(),
  branchId: z.string().max(40).nullable().optional(),
  name: z.string().trim().max(60).nullable().optional(),
  customerName: z.string().trim().max(80).nullable().optional(),
  customerPhone: z.string().trim().max(15).nullable().optional(),
  tableOrderId: z.string().max(40).nullable().optional(),
  lines: z.array(zLine).max(300).default([]),
  discount: z.number().int().min(0).max(100_000_000).default(0),
  heldAt: z.coerce.date().optional(),
});
export type HoldInput = z.input<typeof zHold>;

const valueOf = (lines: { quantity: number; unitPrice: number }[]) => lines.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice), 0);
const ACTIVE = ["HELD", "OPEN"] as const;
const isActive = (h: { status: string }) => h.status === "HELD" || h.status === "OPEN";
const changed = (h: HeldBill) =>
  conflict(
    h.status === "BILLED" ? `${holdCode(h.number)} ${h.name} is already billed` : h.status === "REMOVED" ? `${holdCode(h.number)} ${h.name} was removed` : `${holdCode(h.number)} ${h.name} was changed on another counter. Open it again to see the latest`,
  );

const tableInclude = { tableOrder: { select: { id: true, tableName: true, status: true, items: { where: { cancelled: false }, select: { name: true, quantity: true, unitPrice: true } } } } } satisfies Prisma.HeldBillInclude;
type HoldRow = Prisma.HeldBillGetPayload<{ include: typeof tableInclude }>;

function shape(h: HoldRow) {
  const items = h.tableOrder ? h.tableOrder.items : (h.lines as HoldLine[]);
  return {
    id: h.id,
    clientId: h.clientId,
    code: holdCode(h.number),
    name: h.name,
    customerName: h.customerName,
    customerPhone: h.customerPhone,
    table: h.tableOrder?.tableName ?? null,
    tableOrderId: h.tableOrderId,
    lines: h.lines as HoldLine[],
    discount: h.discount,
    itemCount: items.length,
    amount: Math.max(0, valueOf(items) - h.discount),
    open: h.status === "OPEN",
    openedById: h.status === "OPEN" ? h.openedById : null,
    openedByName: h.status === "OPEN" ? h.openedByName : null,
    heldById: h.heldById,
    heldByName: h.heldByName,
    heldAt: h.heldAt.toISOString(),
    version: h.version,
  };
}
export type HoldView = ReturnType<typeof shape>;

/** This outlet's bills on hold, oldest first. */
export async function listHolds(user: SessionUser) {
  requireBilling(user);
  const { shop, branch } = await billingScope(user);
  const rows = await db.heldBill.findMany({ where: { shopId: shop.id, branchId: branch.id, status: { in: [...ACTIVE] } }, include: tableInclude, orderBy: { heldAt: "asc" }, take: 300 });
  return { holds: rows.map(shape) };
}

const one = async (id: string) => shape(await db.heldBill.findUniqueOrThrow({ where: { id }, include: tableInclude }));

export async function saveHold(user: SessionUser, raw: HoldInput): Promise<HoldView> {
  const input = zHold.parse(raw);
  if (input.tableOrderId) requireWaiter(user);
  else requireBilling(user);
  const { shop, branch, branches } = await billingScope(user);
  const sent = await db.heldBill.findUnique({ where: { shopId_clientId: { shopId: shop.id, clientId: input.clientId } } });
  if (sent && !input.id) return one(sent.id);

  if (input.tableOrderId) return holdTable(user, shop, input as z.infer<typeof zHold> & { tableOrderId: string });

  if (!input.lines.length) throw badRequest("There's nothing on this bill to hold");
  const amount = Math.max(0, valueOf(input.lines) - input.discount);
  if (input.id) {
    const h = await db.heldBill.findFirst({ where: { id: input.id, shopId: shop.id } });
    if (!h) throw notFound("Bill on hold");
    if (h.tableOrderId) throw badRequest("This hold belongs to a table's order");
    // Sent twice because the first answer got lost: it's already back on hold.
    if (h.status === "HELD" && h.version === (input.version ?? -1) + 1 && billFingerprint(h.lines as HoldLine[]) === billFingerprint(input.lines)) return one(h.id);
    const removed = removedFromOrder(h.lines as HoldLine[], input.lines);
    await db.$transaction(async (tx) => {
      const r = await tx.heldBill.updateMany({
        where: { id: h.id, version: input.version ?? -1, status: { in: [...ACTIVE] } },
        data: {
          status: "HELD",
          version: { increment: 1 },
          lines: input.lines as unknown as Prisma.InputJsonValue,
          discount: input.discount,
          amount,
          name: input.name || h.name,
          customerName: input.customerName || h.customerName,
          customerPhone: input.customerPhone || h.customerPhone,
          openedById: null,
          openedByName: null,
          openedAt: null,
        },
      });
      if (r.count !== 1) throw changed(await tx.heldBill.findUniqueOrThrow({ where: { id: h.id } }));
      if (removed.length) await recordBillEvents(tx, user, [heldLower({ shopId: h.shopId, branchId: h.branchId, code: holdCode(h.number), name: h.name }, removed, null)]);
    });
    if (removed.length) await raiseAlerts(h.shopId, h.branchId);
    return one(h.id);
  }
  // Kept on the device without internet: it belongs to the outlet it was made at.
  const branchId = input.branchId !== undefined && branches.some((b) => b.id === input.branchId) ? input.branchId : branch.id;
  const id = await create(user, {
    shopId: shop.id,
    branchId,
    clientId: input.clientId,
    name: input.name || input.customerName || "Walk-in",
    customerName: input.customerName || null,
    customerPhone: input.customerPhone || null,
    lines: input.lines as unknown as Prisma.InputJsonValue,
    discount: input.discount,
    amount,
    heldAt: input.heldAt && input.heldAt.getTime() < Date.now() ? input.heldAt : new Date(),
  });
  return one(id);
}

/** Hold a table's order under a name. Holding it again renames it and puts it back in the list. */
async function holdTable(user: SessionUser, shop: Awaited<ReturnType<typeof billingScope>>["shop"], input: z.infer<typeof zHold> & { tableOrderId: string }) {
  requireModule(shop, "tables");
  const id = await db.$transaction(async (tx) => {
    // One hold per order, and none for an order being billed right now.
    const [o] = await tx.$queryRaw<{ status: string; branchId: string | null; tableName: string }[]>`SELECT "status"::text AS "status", "branchId", "tableName" FROM "TableOrder" WHERE "id" = ${input.tableOrderId} AND "shopId" = ${shop.id} FOR UPDATE`;
    if (!o) throw notFound("Order");
    if (o.status !== "OPEN") throw conflict(o.status === "BILLED" ? "This order is already billed" : "This order was cancelled");
    const now = await tx.heldBill.findFirst({ where: { tableOrderId: input.tableOrderId, status: { in: [...ACTIVE] } } });
    const named = { ...(input.customerName ? { customerName: input.customerName } : {}), ...(input.customerPhone ? { customerPhone: input.customerPhone } : {}) };
    if (now) {
      await tx.heldBill.update({ where: { id: now.id }, data: { status: "HELD", version: { increment: 1 }, name: input.name || input.customerName || now.name, ...named, openedById: null, openedByName: null, openedAt: null } });
      return now.id;
    }
    return create(user, { shopId: shop.id, branchId: o.branchId, clientId: input.clientId, tableOrderId: input.tableOrderId, name: input.name || input.customerName || o.tableName, ...named, lines: [], heldAt: new Date() }, tx);
  });
  return one(id);
}

async function create(user: SessionUser, data: Omit<Prisma.HeldBillUncheckedCreateInput, "number" | "branchKey" | "heldById" | "heldByName">, outer?: Prisma.TransactionClient) {
  const branchKey = data.branchId ?? "";
  const run = async (tx: Prisma.TransactionClient) => {
    // One number at a time per outlet: two counters holding at the same moment get H004 and H005.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hold:${data.shopId}:${branchKey}`}))`;
    const again = await tx.heldBill.findUnique({ where: { shopId_clientId: { shopId: data.shopId, clientId: data.clientId } }, select: { id: true } });
    if (again) return again.id;
    const last = await tx.heldBill.aggregate({ where: { shopId: data.shopId, branchKey }, _max: { number: true } });
    return (await tx.heldBill.create({ data: { ...data, branchKey, number: (last._max.number ?? 0) + 1, heldById: user.id, heldByName: user.name ?? null } })).id;
  };
  return outer ? run(outer) : db.$transaction(run);
}

export const zHoldAction = z.object({
  /** resume: bill it on this counter. back: put it back unchanged. remove: it won't be billed. */
  action: z.enum(["resume", "back", "remove"]),
  version: z.number().int(),
  /** It's open on another counter: carry on here instead. */
  takeOver: z.boolean().optional(),
});

export async function changeHold(user: SessionUser, id: string, input: z.infer<typeof zHoldAction>): Promise<HoldView> {
  requireBilling(user);
  const { shop } = await billingScope(user);
  const h = await db.heldBill.findFirst({ where: { id, shopId: shop.id }, include: tableInclude });
  if (!h) throw notFound("Bill on hold");
  if (!isActive(h) || h.version !== input.version) throw changed(h);
  if (h.tableOrderId && input.action !== "remove") return shape(h); // the order is shared: nobody claims it
  if (h.status === "OPEN" && input.action !== "back" && !input.takeOver) throw conflict(`${holdCode(h.number)} ${h.name} is open at ${h.openedByName ?? "another counter"}`);
  await db.$transaction(async (tx) => {
    const r = await tx.heldBill.updateMany({
      where: { id, version: input.version, status: h.status },
      data: {
        version: { increment: 1 },
        ...(input.action === "resume"
          ? { status: "OPEN", openedById: user.id, openedByName: user.name ?? null, openedAt: new Date() }
          : input.action === "back"
            ? { status: "HELD", openedById: null, openedByName: null, openedAt: null }
            : { status: "REMOVED", closedAt: new Date() }),
      },
    });
    if (r.count !== 1) throw changed(await tx.heldBill.findUniqueOrThrow({ where: { id } }));
    // A table's order stays on its table: only the name goes, so there's nothing for the owner to check.
    if (input.action === "remove" && !h.tableOrderId) {
      const lines = h.lines as HoldLine[];
      await recordBillEvents(tx, user, [
        { shopId: h.shopId, branchId: h.branchId, type: "HELD_REMOVED", amount: valueOf(lines), details: { hold: holdCode(h.number), name: h.name, heldBy: h.heldByName, items: lines.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice })) } },
      ]);
    }
  });
  if (input.action === "remove" && !h.tableOrderId) await raiseAlerts(h.shopId, h.branchId);
  return one(id);
}
