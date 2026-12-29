import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { Prisma } from "@/generated/prisma/client";
import { audit } from "./audit";
import { raiseAlerts } from "./alerts";
import { recordBillEvents, type BillEventInput } from "./bill-events";
import { holdCode } from "@/lib/pos/hold";
import { billingCatalog, istDate } from "./billing";
import { nextKotNumber } from "./kot-number";
import { billingScope } from "./branches";
import { hasModule, requireModule } from "./plan";
import { freeSeats, joinTables, lockTables, resizeParty, seatParty, unjoinTable } from "./seating";
import { canBill, canKitchen, requireKitchen, requireWaiter } from "./staff-access";

/**
 * Restaurant modules (per shop, from the plan):
 * - Table management: the outlet's tables by area; a table's running order collects items until the guests leave,
 *   then the counter bills it (the counter bill links back to the order and closes it). Takeaway orders have no table.
 * - Kitchen KOT: items are sent to the kitchen as numbered tickets (per outlet per day); the kitchen screen moves them
 *   NEW → PREPARING → READY, and the waiter / counter marks them SERVED.
 * - Waiter management: waiter logins open tables and take orders on their phone; each order carries its waiter.
 * Orders live on the server (unlike counter bills, which can be made offline), so every device sees the same order.
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const isOwner = (u: SessionUser) => u.role === "SHOP_OWNER";

/** Outlet and shop for table work. */
async function tableScope(user: SessionUser) {
  requireWaiter(user);
  const s = await billingScope(user);
  requireModule(s.shop, "tables");
  return s;
}

/** Owners and counter staff can do everything on an order; waiters only take orders. */
const requireCounter = (u: SessionUser) => {
  if (!canBill(u)) throw forbidden("Only the counter or the owner can do this");
};

// ───────────────────────────── Tables ─────────────────────────────

export const zTable = z.object({
  name: z.string().trim().min(1, "Give the table a name").max(30),
  area: z.string().trim().max(40).default(""),
  seats: z.number().int().min(1).max(50).default(4),
});

export async function saveTable(user: SessionUser, id: string | null, input: z.infer<typeof zTable>) {
  if (!isOwner(user)) throw forbidden("Only the shop owner can change tables");
  const { shop, branch } = await tableScope(user);
  const clash = await db.diningTable.findFirst({
    where: { shopId: shop.id, branchId: branch.id, deletedAt: null, name: { equals: input.name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) },
  });
  if (clash) throw conflict(`There's already a table called ${input.name}`);
  if (id) {
    const t = await db.diningTable.findFirst({ where: { id, shopId: shop.id, deletedAt: null } });
    if (!t) throw notFound("Table");
    await db.diningTable.update({ where: { id }, data: input });
    return { id };
  }
  const last = await db.diningTable.aggregate({ where: { shopId: shop.id, branchId: branch.id, deletedAt: null }, _max: { sortOrder: true } });
  const t = await db.diningTable.create({ data: { ...input, shopId: shop.id, branchId: branch.id, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
  await audit(actorOf(user), "table.create", "DiningTable", t.id, { after: input });
  return { id: t.id };
}

/** Add tables T1…Tn (or a prefix) in one go: handy when setting up. */
export const zTableBatch = z.object({
  prefix: z.string().trim().min(1).max(20).default("T"),
  from: z.number().int().min(1).max(999).default(1),
  count: z.number().int().min(1).max(60),
  area: z.string().trim().max(40).default(""),
  seats: z.number().int().min(1).max(50).default(4),
});

export async function addTables(user: SessionUser, input: z.infer<typeof zTableBatch>) {
  if (!isOwner(user)) throw forbidden("Only the shop owner can change tables");
  const { shop, branch } = await tableScope(user);
  const existing = new Set(
    (await db.diningTable.findMany({ where: { shopId: shop.id, branchId: branch.id, deletedAt: null }, select: { name: true } })).map((t) => t.name.toLowerCase()),
  );
  const last = (await db.diningTable.aggregate({ where: { shopId: shop.id, branchId: branch.id, deletedAt: null }, _max: { sortOrder: true } }))._max.sortOrder ?? 0;
  const names = Array.from({ length: input.count }, (_, i) => `${input.prefix}${input.from + i}`).filter((n) => !existing.has(n.toLowerCase()));
  await db.diningTable.createMany({
    data: names.map((name, i) => ({ shopId: shop.id, branchId: branch.id, name, area: input.area, seats: input.seats, sortOrder: last + 1 + i })),
  });
  return { added: names.length };
}

export async function removeTable(user: SessionUser, id: string) {
  if (!isOwner(user)) throw forbidden("Only the shop owner can change tables");
  const { shop } = await tableScope(user);
  const t = await db.diningTable.findFirst({ where: { id, shopId: shop.id, deletedAt: null } });
  if (!t) throw notFound("Table");
  await db.$transaction(async (tx) => {
    await lockTables(tx, { shopId: shop.id, branchId: t.branchId }, [id]);
    if (await tx.tableSeating.count({ where: { tableId: id, endedAt: null } })) throw conflict(`${t.name} has guests. Bill or move them first.`);
    await tx.diningTable.update({ where: { id }, data: { deletedAt: new Date() } });
  });
  await audit(actorOf(user), "table.remove", "DiningTable", id, { before: { name: t.name } });
  return { ok: true };
}

export const zTableRules = z.object({ freeOnBill: z.boolean() });

/** Owner: is a table free as soon as it's billed, or only when someone taps "Guests left"? */
export async function setTableRules(user: SessionUser, input: z.infer<typeof zTableRules>) {
  if (!isOwner(user)) throw forbidden("Only the shop owner can change this");
  const { shop } = await tableScope(user);
  await db.shop.update({ where: { id: shop.id }, data: { tableFreeOnBill: input.freeOnBill } });
  await audit(actorOf(user), "table.rules", "Shop", shop.id, { before: { freeOnBill: shop.tableFreeOnBill }, after: input });
  return { ok: true };
}

// ───────────────────────────── Orders ─────────────────────────────

const orderInclude = {
  items: { orderBy: { createdAt: "asc" } },
  kots: { orderBy: { number: "asc" }, select: { id: true, number: true, status: true, createdAt: true, readyAt: true, printedAt: true } },
  seatings: { where: { endedAt: null }, orderBy: [{ main: "desc" }, { startedAt: "asc" }, { tableName: "asc" }], select: { tableId: true, tableName: true, seats: true } },
  holds: { where: { status: { in: ["HELD", "OPEN"] } }, select: { id: true, number: true, name: true } },
} satisfies Prisma.TableOrderInclude;
type OrderRow = Prisma.TableOrderGetPayload<{ include: typeof orderInclude }>;

const lineTotal = (i: { quantity: number; unitPrice: number }) => Math.round(i.quantity * i.unitPrice);

function shapeOrder(o: OrderRow) {
  const live = o.items.filter((i) => !i.cancelled);
  const kotOf = new Map(o.kots.map((k) => [k.id, k]));
  return {
    id: o.id,
    tableId: o.tableId,
    tableName: o.tableName,
    tables: o.seatings.map((s) => ({ id: s.tableId, name: s.tableName, seats: s.seats })),
    hold: o.holds[0] ? { id: o.holds[0].id, code: holdCode(o.holds[0].number), name: o.holds[0].name } : null,
    guests: o.guests,
    waiterId: o.waiterId,
    waiterName: o.waiterName,
    status: o.status,
    note: o.note,
    openedAt: o.openedAt.toISOString(),
    billId: o.billId,
    total: live.reduce((s, i) => s + lineTotal(i), 0),
    items: o.items.map((i) => {
      const k = i.kotId ? kotOf.get(i.kotId) : null;
      return {
        id: i.id,
        source: i.source,
        refId: i.refId,
        name: i.name,
        variant: i.variant,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        note: i.note,
        cancelled: i.cancelled,
        addedByName: i.addedByName,
        kot: k ? { number: k.number, status: k.status, printed: !!k.printedAt } : null,
      };
    }),
    kots: o.kots.map((k) => ({ id: k.id, number: k.number, status: k.status, createdAt: k.createdAt.toISOString(), readyAt: k.readyAt?.toISOString() ?? null })),
  };
}
export type TableOrderView = ReturnType<typeof shapeOrder>;

/** The floor: every table with its open order (if any), takeaway orders, and who can be picked as waiter. */
export async function tableFloor(user: SessionUser) {
  const { shop, branch } = await tableScope(user);
  const load = () => Promise.all([
    db.diningTable.findMany({ where: { shopId: shop.id, branchId: branch.id, deletedAt: null }, orderBy: [{ area: "asc" }, { sortOrder: "asc" }, { name: "asc" }] }),
    // Billed parties that are still sitting there keep their seats too.
    db.tableOrder.findMany({
      where: { shopId: shop.id, branchId: branch.id, OR: [{ status: "OPEN" }, { status: "BILLED", seatings: { some: { endedAt: null } } }] },
      include: orderInclude,
      orderBy: { openedAt: "asc" },
    }),
    waiterChoices(shop.id, branch.id),
  ]);
  let [tables, open, waiters] = await load();
  // Opened by the app's previous version while it was being updated: such an order has no seats yet.
  const unseated = open.filter((o) => o.status === "OPEN" && o.tableId && !o.seatings.length && tables.some((t) => t.id === o.tableId));
  if (unseated.length) {
    await db.tableSeating.createMany({
      skipDuplicates: true,
      data: unseated.map((o) => ({ id: `seat_${o.id}`, shopId: shop.id, orderId: o.id, tableId: o.tableId, tableName: o.tableName, seats: o.guests ?? tables.find((t) => t.id === o.tableId)!.seats, startedAt: o.openedAt })),
    });
    [tables, open, waiters] = await load();
  }
  const at = (tableId: string) => open.filter((o) => o.seatings.some((s) => s.tableId === tableId));
  const summary = (o: OrderRow) => {
    const v = shapeOrder(o);
    return {
      id: v.id,
      tableName: v.tableName,
      tables: v.tables,
      hold: v.hold,
      /** Billed, but the guests haven't left. */
      paid: v.status === "BILLED",
      guests: v.guests,
      waiterId: v.waiterId,
      waiterName: v.waiterName,
      openedAt: v.openedAt,
      total: v.total,
      itemCount: v.items.filter((i) => !i.cancelled).length,
      unsent: v.items.filter((i) => !i.cancelled && !i.kot).length,
      ready: v.kots.some((k) => k.status === "READY"),
      cooking: v.kots.some((k) => k.status === "NEW" || k.status === "PREPARING"),
    };
  };
  return {
    shop: { id: shop.id, name: shop.name },
    branch: { id: branch.id, name: branch.name },
    modules: { kitchen: hasModule(shop, "kitchen"), waiters: hasModule(shop, "waiters") },
    me: { id: user.id, name: user.name ?? "", owner: isOwner(user), counter: canBill(user), waiter: !canBill(user) },
    freeOnBill: shop.tableFreeOnBill,
    tables: tables.map((t) => {
      const parties = at(t.id).map(summary);
      const used = parties.reduce((s, p) => s + (p.tables.find((x) => x.id === t.id)?.seats ?? 0), 0);
      return { id: t.id, name: t.name, area: t.area, seats: t.seats, free: Math.max(0, t.seats - used), parties, order: parties[0] ?? null };
    }),
    takeaway: open.filter((o) => !o.tableId).map(summary),
    waiters,
  };
}
export type TableFloor = Awaited<ReturnType<typeof tableFloor>>;

/** Waiter logins at this outlet (and the owner), for the "Waiter" picker. */
async function waiterChoices(shopId: string, branchId: string | null) {
  const staff = await db.shopStaff.findMany({
    where: { shopId, branchId, canWait: true, user: { deletedAt: null, status: "ACTIVE" } },
    select: { userId: true, user: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return staff.map((s) => ({ id: s.userId, name: s.user.name ?? "Waiter" }));
}

async function ownOrder(user: SessionUser, id: string) {
  const s = await tableScope(user);
  const o = await db.tableOrder.findFirst({ where: { id, shopId: s.shop.id }, include: orderInclude });
  if (!o) throw notFound("Order");
  return { ...s, order: o };
}
const requireOpen = (o: { status: string }) => {
  if (o.status !== "OPEN") throw conflict(o.status === "BILLED" ? "This order is already billed" : "This order was cancelled");
};

const lockOrder = async (tx: Prisma.TransactionClient, id: string) =>
  (await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS "status" FROM "TableOrder" WHERE "id" = ${id} FOR UPDATE`)[0];

export async function getOrder(user: SessionUser, id: string) {
  const { shop, branch, order } = await ownOrder(user, id);
  const [catalog, waiters] = await Promise.all([billingCatalog(shop, branch.id), waiterChoices(shop.id, branch.id)]);
  return {
    shopId: shop.id,
    order: shapeOrder(order),
    modules: { kitchen: hasModule(shop, "kitchen"), waiters: hasModule(shop, "waiters") },
    me: { id: user.id, owner: isOwner(user), counter: canBill(user) },
    catalog: catalog.map((i) => ({ id: i.id, source: i.source, name: i.name, variant: i.variant ?? null, price: i.price, category: i.category })),
    waiters,
  };
}
export type OrderScreen = Awaited<ReturnType<typeof getOrder>>;

export const zOpenOrder = z.object({
  /** null = takeaway (no table). */
  tableId: z.string().max(40).nullable(),
  /** Sit next to the guests already at this table. Without it a taken table is refused, so two people opening it for the same guests make one order. */
  share: z.boolean().optional(),
  /** More tables for a big party, joined to the first. */
  joinIds: z.array(z.string().max(40)).max(20).optional(),
  /** Counter or owner: seat more guests than there are seats (extra chairs). */
  extra: z.boolean().optional(),
  guests: z.number().int().min(1).max(99).nullable().optional(),
  /** Owners and the counter can assign a waiter; a waiter's own orders are theirs. */
  waiterId: z.string().max(40).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
});

export async function openOrder(user: SessionUser, input: z.infer<typeof zOpenOrder>) {
  const { shop, branch } = await tableScope(user);
  const extra = extraSeats(user, input.extra);
  const waiter = await resolveWaiter(user, shop.id, branch.id, input.waiterId);
  const id = await db.$transaction(async (tx) => {
    // Two phones wanting the same seats: the second waits here, then sees what's left.
    const tables = input.tableId ? await lockTables(tx, { shopId: shop.id, branchId: branch.id }, [input.tableId, ...(input.joinIds ?? [])]) : [];
    const o = await tx.tableOrder.create({
      data: {
        shopId: shop.id,
        branchId: branch.id,
        tableId: input.tableId,
        tableName: tables[0]?.name ?? "Takeaway",
        guests: input.guests ?? null,
        waiterId: waiter?.id ?? null,
        waiterName: waiter?.name ?? null,
        note: input.note || null,
        openedById: user.id,
      },
    });
    if (tables.length && !input.share && (await tx.tableSeating.count({ where: { tableId: tables[0].id, endedAt: null } }))) throw conflict(`${tables[0].name} already has an open order`);
    if (tables.length) await seatParty(tx, { shopId: shop.id, orderId: o.id, tables, guests: input.guests ?? null, extra });
    if (tables.length > 1 || extra) await audit(actorOf(user), "table_order.open", "TableOrder", o.id, { after: { tables: tables.map((t) => t.name), guests: input.guests ?? null, extraChairs: extra } }, tx);
    return o.id;
  });
  return { id };
}

const extraSeats = (user: SessionUser, wanted: boolean | undefined) => {
  if (wanted && !canBill(user)) throw forbidden("Ask the counter or the owner to add chairs");
  return !!wanted;
};

async function resolveWaiter(user: SessionUser, shopId: string, branchId: string | null, waiterId: string | null | undefined) {
  if (!canBill(user)) return { id: user.id, name: user.name ?? "Waiter" }; // a waiter takes their own orders
  if (!waiterId) return null;
  if (waiterId === user.id) return { id: user.id, name: user.name ?? "" };
  const s = await db.shopStaff.findFirst({ where: { userId: waiterId, shopId, branchId, user: { deletedAt: null } }, select: { userId: true, user: { select: { name: true } } } });
  if (!s) throw notFound("Waiter");
  return { id: s.userId, name: s.user.name ?? "Waiter" };
}

export const zOrderItems = z.object({
  items: z
    .array(
      z.object({
        source: z.enum(["menu", "stock", "inv"]),
        refId: z.string().min(1).max(40),
        quantity: z.number().positive().max(999),
        note: z.string().trim().max(120).nullable().optional(),
      }),
    )
    .min(1)
    .max(100),
});

/** Add items from the shop's menu. Prices come from the menu, not the device. */
export async function addOrderItems(user: SessionUser, orderId: string, input: z.infer<typeof zOrderItems>) {
  const { shop, branch, order } = await ownOrder(user, orderId);
  requireOpen(order);
  const catalog = await billingCatalog(shop, branch.id);
  const byKey = new Map(catalog.map((i) => [`${i.source}:${i.id}`, i]));
  const rows = input.items.map((x) => {
    const c = byKey.get(`${x.source}:${x.refId}`);
    if (!c) throw badRequest("An item isn't on the menu any more. Refresh and try again.");
    return {
      orderId,
      source: x.source,
      refId: x.refId,
      name: c.name,
      variant: c.variant ?? null,
      quantity: Math.round(x.quantity * 1000) / 1000,
      unitPrice: c.price,
      note: x.note || null,
      addedById: user.id,
      addedByName: user.name ?? null,
    };
  });
  await db.$transaction(async (tx) => {
    // The table may be closing right now because nothing was ordered: one of the two wins, and items never land on a closed order.
    requireOpen(await lockOrder(tx, orderId));
    await tx.tableOrderItem.createMany({ data: rows });
  });
  return { ok: true };
}

export const zOrderItemChange = z.object({
  quantity: z.number().min(0).max(999).optional(),
  note: z.string().trim().max(120).nullable().optional(),
  /** Needed to cancel an item the kitchen already has. */
  reason: z.string().trim().max(200).optional(),
});

/**
 * Change an item. Before it goes to the kitchen anyone taking the order can change or remove it; after that only the
 * counter or the owner can cancel it, with a reason (the kitchen screen shows it struck out). Taking items off is recorded.
 */
export async function changeOrderItem(user: SessionUser, orderId: string, itemId: string, input: z.infer<typeof zOrderItemChange>) {
  const { order } = await ownOrder(user, orderId);
  requireOpen(order);
  const item = order.items.find((i) => i.id === itemId);
  if (!item || item.cancelled) throw notFound("Item");
  const left = input.quantity === undefined ? item.quantity : Math.round(input.quantity * 1000) / 1000;
  const takenOff = (type: "ITEM_REMOVED" | "ITEM_CANCELLED"): BillEventInput => ({
    shopId: order.shopId,
    branchId: order.branchId,
    type,
    tableOrderId: orderId,
    amount: Math.round((item.quantity - left) * item.unitPrice),
    reason: input.reason || null,
    details: { table: order.tableName, item: item.name, before: item.quantity, after: left, addedBy: item.addedByName },
  });
  if (item.kotId) {
    if (input.quantity !== 0) throw conflict("This item is already with the kitchen. Add a new line for more.");
    requireCounter(user);
    if (!input.reason || input.reason.length < 3) throw badRequest("Give a reason: this item already went to the kitchen");
    await db.$transaction(async (tx) => {
      const r = await tx.tableOrderItem.updateMany({ where: { id: itemId, cancelled: false }, data: { cancelled: true } });
      if (r.count !== 1) throw conflict("Already cancelled");
      await recordBillEvents(tx, user, [takenOff("ITEM_CANCELLED")]);
      await audit(actorOf(user), "table_order.item_cancel", "TableOrder", orderId, { before: { item: item.name, quantity: item.quantity }, after: { reason: input.reason } }, tx);
    });
    await raiseAlerts(order.shopId, order.branchId);
    return { ok: true };
  }
  if (left < item.quantity) {
    await db.$transaction(async (tx) => {
      // Only while it's still not with the kitchen (it may have been sent from another phone just now).
      const where = { id: itemId, kotId: null };
      const r = left === 0 ? await tx.tableOrderItem.deleteMany({ where }) : await tx.tableOrderItem.updateMany({ where, data: { quantity: left, ...(input.note !== undefined ? { note: input.note || null } : {}) } });
      if (r.count !== 1) throw conflict("This item just went to the kitchen. Refresh and try again.");
      await recordBillEvents(tx, user, [takenOff("ITEM_REMOVED")]);
    });
    await raiseAlerts(order.shopId, order.branchId);
  } else await db.tableOrderItem.update({ where: { id: itemId }, data: { ...(input.quantity ? { quantity: Math.round(input.quantity * 1000) / 1000 } : {}), ...(input.note !== undefined ? { note: input.note || null } : {}) } });
  return { ok: true };
}

export const zOrderUpdate = z.object({
  /**
   * move: to another table (all of the party). join / unjoin: add or give back a table. left: billed guests got up.
   * close: nothing was ordered, so free the table. leave: the same when someone just goes back from the order screen.
   */
  action: z.enum(["move", "join", "unjoin", "waiter", "guests", "left", "close", "leave", "cancel"]),
  tableId: z.string().max(40).nullable().optional(),
  tableIds: z.array(z.string().max(40)).min(1).max(20).optional(),
  extra: z.boolean().optional(),
  waiterId: z.string().max(40).nullable().optional(),
  guests: z.number().int().min(1).max(99).nullable().optional(),
  reason: z.string().trim().max(200).optional(),
});

export async function updateOrder(user: SessionUser, orderId: string, input: z.infer<typeof zOrderUpdate>) {
  const { shop, branch, order } = await ownOrder(user, orderId);
  if (input.action === "left") {
    if (order.status === "OPEN") throw conflict("This order isn't billed yet. Bill or cancel it first.");
    await freeSeats(db, orderId);
    await audit(actorOf(user), "table_order.left", "TableOrder", orderId, { after: { table: order.tableName } });
    return { ok: true };
  }
  if (input.action === "leave") {
    // Only whoever opened it, and only if it's still theirs: looking into a table a waiter just opened, or one handed to a
    // waiter or put on hold, must not free it.
    const theirs = order.openedById === user.id && (!order.waiterId || order.waiterId === user.id);
    if (order.status !== "OPEN" || !theirs || order.holds.length || order.items.length) return { ok: true, closed: false };
    return { ok: true, closed: await closeEmpty(user, order) };
  }
  requireOpen(order);
  if (input.action === "close") {
    if (!(await closeEmpty(user, order))) throw conflict("This table has an order. Bill it, or cancel the order first.");
    return { ok: true, closed: true };
  }
  const extra = extraSeats(user, input.extra);
  /**
   * Change where a party sits. Tables are locked first (always before the order, so two changes can't block each
   * other), then the order, which may have been billed or moved meanwhile.
   */
  const reseat = (more: string[], change: (tx: Prisma.TransactionClient, tables: Awaited<ReturnType<typeof lockTables>>) => Promise<unknown>, what: string, after: object) =>
    db.$transaction(async (tx) => {
      const mine = order.seatings.map((s) => s.tableId).filter((x): x is string => !!x);
      const tables = await lockTables(tx, { shopId: shop.id, branchId: order.branchId }, [...mine, ...more]);
      requireOpen(await lockOrder(tx, orderId));
      const seats = await tx.tableSeating.findMany({ where: { orderId, endedAt: null }, select: { tableId: true } });
      if (seats.length !== order.seatings.length || seats.some((s) => s.tableId && !mine.includes(s.tableId))) throw conflict("This party was just moved on another device. Refresh and try again.");
      await change(tx, tables);
      const { tableName } = await tx.tableOrder.findUniqueOrThrow({ where: { id: orderId }, select: { tableName: true } });
      await audit(actorOf(user), `table_order.${what}`, "TableOrder", orderId, { before: { table: order.tableName, guests: order.guests }, after: { table: tableName, extraChairs: extra, ...after } }, tx);
      return { ok: true, tableName };
    });
  if (input.action === "guests") {
    const guests = input.guests ?? null;
    return reseat([], async (tx, tables) => {
      await resizeParty(tx, { orderId, tables, guests, extra });
      await tx.tableOrder.update({ where: { id: orderId }, data: { guests } });
    }, "guests", { guests });
  }
  if (input.action === "join") {
    const ids = input.tableIds ?? (input.tableId ? [input.tableId] : []);
    if (!ids.length) throw badRequest("Choose a table");
    if (!order.seatings.length) throw badRequest("Move this order to a table first");
    return reseat(ids, (tx, tables) => joinTables(tx, { shopId: shop.id, orderId, tables: tables.filter((t) => ids.includes(t.id)) }), "join", {});
  }
  if (input.action === "unjoin") {
    if (!input.tableId) throw badRequest("Choose a table");
    const tableId = input.tableId;
    return reseat([], (tx) => unjoinTable(tx, { orderId, tableId, guests: order.guests, extra }), "unjoin", {});
  }
  if (input.action === "waiter") {
    requireCounter(user);
    const w = await resolveWaiter(user, shop.id, branch.id, input.waiterId);
    await db.tableOrder.update({ where: { id: orderId }, data: { waiterId: w?.id ?? null, waiterName: w?.name ?? null } });
    await audit(actorOf(user), "table_order.waiter", "TableOrder", orderId, { before: { waiter: order.waiterName }, after: { waiter: w?.name ?? null } });
    return { ok: true };
  }
  if (input.action === "move") {
    if (!input.tableId) throw badRequest("Choose a table");
    const tableId = input.tableId;
    if (order.seatings.length === 1 && order.seatings[0].tableId === tableId) throw badRequest("The party is already at this table");
    return reseat([tableId], async (tx, tables) => {
      await freeSeats(tx, orderId);
      await seatParty(tx, { shopId: shop.id, orderId, tables: tables.filter((t) => t.id === tableId), guests: order.guests, extra });
    }, "move", {});
  }
  // cancel: guests left without eating, or opened by mistake.
  requireCounter(user);
  const sent = order.items.some((i) => i.kotId && !i.cancelled);
  if (sent && !input.reason) throw badRequest("Give a reason: some items already went to the kitchen");
  const live = order.items.filter((i) => !i.cancelled);
  await db.$transaction(async (tx) => {
    const r = await tx.tableOrder.updateMany({ where: { id: orderId, status: "OPEN" }, data: { status: "CANCELLED", closedAt: new Date(), cancelReason: input.reason || null } });
    if (r.count !== 1) throw conflict("This order was just billed or cancelled on another device");
    await releaseOrder(tx, orderId);
    if (live.length) {
      await recordBillEvents(tx, user, [
        {
          shopId: order.shopId,
          branchId: order.branchId,
          type: "ORDER_CANCELLED",
          tableOrderId: orderId,
          amount: live.reduce((s, i) => s + Math.round(i.quantity * i.unitPrice), 0),
          reason: input.reason || null,
          // Food was made and nothing was billed.
          flagged: sent && !isOwner(user),
          details: { table: order.tableName, waiter: order.waiterName, items: live.map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, sent: !!i.kotId })) },
        },
      ]);
    }
    await audit(actorOf(user), "table_order.cancel", "TableOrder", orderId, { before: { table: order.tableName, items: order.items.length }, after: { reason: input.reason ?? null } }, tx);
  });
  if (live.length) await raiseAlerts(order.shopId, order.branchId);
  return { ok: true };
}

/** A cancelled order gives back its seats, its kitchen tickets and its hold. */
async function releaseOrder(tx: Prisma.TransactionClient, orderId: string) {
  await tx.kot.updateMany({ where: { orderId, status: { in: ["NEW", "PREPARING"] } }, data: { status: "CANCELLED" } });
  await freeSeats(tx, orderId);
  await tx.heldBill.updateMany({ where: { tableOrderId: orderId, status: { in: ["HELD", "OPEN"] } }, data: { status: "REMOVED", closedAt: new Date(), version: { increment: 1 } } });
}

/** Free a table with nothing on its order (waiters can too). False if something was ordered meanwhile. */
async function closeEmpty(user: SessionUser, order: { id: string; tableName: string }) {
  return db.$transaction(async (tx) => {
    requireOpen(await lockOrder(tx, order.id));
    if (await tx.tableOrderItem.count({ where: { orderId: order.id, cancelled: false } })) return false;
    await tx.tableOrder.update({ where: { id: order.id }, data: { status: "CANCELLED", closedAt: new Date(), cancelReason: "Nothing ordered" } });
    await releaseOrder(tx, order.id);
    await audit(actorOf(user), "table_order.close_empty", "TableOrder", order.id, { before: { table: order.tableName } }, tx);
    return true;
  });
}

// ───────────────────────────── Kitchen (KOT) ─────────────────────────────

export const zSendKot = z.object({
  /** Joined tables: the one these items go to. */
  tableId: z.string().max(40).nullable().optional(),
});

/** Send the items not yet with the kitchen as one KOT. Returns the ticket to print. */
export async function sendKot(user: SessionUser, orderId: string, input: z.infer<typeof zSendKot> = {}) {
  const { shop, branch, order } = await ownOrder(user, orderId);
  requireModule(shop, "kitchen");
  requireOpen(order);
  const pending = order.items.filter((i) => !i.kotId && !i.cancelled);
  if (!pending.length) throw badRequest("Nothing new to send to the kitchen");
  const serveAt = input.tableId ? order.seatings.find((s) => s.tableId === input.tableId)?.tableName : null;
  if (input.tableId && !serveAt) throw badRequest("That table isn't part of this order any more. Refresh and try again.");
  const today = istDate();
  const branchKey = branch.id ?? "";
  for (let attempt = 0; ; attempt++) {
    try {
      const kot = await db.$transaction(async (tx) => {
        const k = await tx.kot.create({
          data: {
            shopId: shop.id,
            branchId: branch.id,
            branchKey,
            businessDate: today,
            number: await nextKotNumber(tx, shop.id, branchKey, today),
            orderId,
            tableName: order.tableName,
            serveAt: order.seatings.length > 1 ? serveAt : null,
            sentById: user.id,
            sentByName: user.name ?? null,
          },
        });
        const n = await tx.tableOrderItem.updateMany({ where: { id: { in: pending.map((i) => i.id) }, kotId: null }, data: { kotId: k.id } });
        if (n.count !== pending.length) throw conflict("The order changed on another device. Refresh and send again.");
        return k;
      });
      return { kot: kotTicket(shop.name, branch.name, kot, order.waiterName, pending) };
    } catch (e) {
      // Two KOTs at the same moment can pick the same number: try again.
      if (attempt < 3 && e instanceof Error && /Unique constraint|P2002/.test(e.message)) continue;
      throw e;
    }
  }
}

/** "T3 (T2+T3+T4)" when the items go to one of several joined tables. */
const kotPlace = (k: { tableName: string; serveAt: string | null }) => (k.serveAt ? `${k.serveAt} (${k.tableName})` : k.tableName);
const kotTicket = (
  shopName: string,
  branchName: string,
  k: { number: number; tableName: string; serveAt: string | null; createdAt: Date; sentByName: string | null },
  waiterName: string | null,
  items: { name: string; variant: string | null; quantity: number; note: string | null; cancelled?: boolean }[],
) => ({
  shopName,
  branchName,
  number: k.number,
  tableName: kotPlace(k),
  at: k.createdAt.toISOString(),
  by: waiterName ?? k.sentByName,
  items: items.map((i) => ({ name: i.variant ? `${i.name} (${i.variant})` : i.name, quantity: i.quantity, note: i.note, cancelled: !!i.cancelled })),
});
export type KotTicket = ReturnType<typeof kotTicket>;

/** Longer than any print attempt takes, so two PCs never print the same ticket at once. */
const PRINT_CLAIM_MS = 60_000;

/** The PC with the kitchen printer is often a counter or waiter login. */
async function printScope(user: SessionUser) {
  if (!canKitchen(user)) requireWaiter(user);
  const s = await billingScope(user);
  requireModule(s.shop, "kitchen");
  return s;
}

/**
 * Take this outlet's oldest ticket that hasn't printed yet, for the PC asking. Tickets too old to still matter are left
 * out, so a PC switched on late doesn't print the whole day: an hour, or 10 minutes once ready or served (a takeaway can
 * be billed, and so served, seconds after it's sent).
 */
export async function nextKotToPrint(user: SessionUser) {
  const { shop, branch } = await printScope(user);
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now();
    const free = { OR: [{ printClaimedAt: null }, { printClaimedAt: { lt: new Date(now - PRINT_CLAIM_MS) } }] };
    const k = await db.kot.findFirst({
      where: {
        shopId: shop.id,
        branchId: branch.id,
        printedAt: null,
        AND: [
          free,
          {
            OR: [
              { status: { in: ["NEW", "PREPARING"] }, createdAt: { gte: new Date(now - 60 * 60_000) } },
              { status: { in: ["READY", "SERVED"] }, createdAt: { gte: new Date(now - 10 * 60_000) } },
            ],
          },
        ],
      },
      include: { items: { orderBy: { createdAt: "asc" } }, order: { select: { waiterName: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (!k) return null;
    const mine = await db.kot.updateMany({ where: { id: k.id, printedAt: null, ...free }, data: { printClaimedAt: new Date(now) } });
    if (mine.count) return { id: k.id, ticket: kotTicket(shop.name, branch.name, k, k.order.waiterName, k.items) };
  }
  return null;
}

/** It printed, or it didn't and can be tried again. */
export async function finishKotPrint(user: SessionUser, kotId: string, printed: boolean) {
  const { shop, branch } = await printScope(user);
  await db.kot.updateMany({
    where: { id: kotId, shopId: shop.id, branchId: branch.id, printedAt: null },
    data: printed ? { printedAt: new Date() } : { printClaimedAt: null },
  });
}

/** The kitchen screen: today's open tickets at this outlet, oldest first, plus the ones served in the last 30 minutes. */
export async function kitchenBoard(user: SessionUser) {
  requireKitchen(user);
  const { shop, branch } = await billingScope(user);
  requireModule(shop, "kitchen");
  const since = new Date(Date.now() - 30 * 60_000);
  const rows = await db.kot.findMany({
    where: {
      shopId: shop.id,
      branchId: branch.id,
      OR: [
        { status: { in: ["NEW", "PREPARING", "READY"] }, order: { counterBill: false } },
        // Nothing closes a counter bill's ticket when the kitchen only uses paper, so it leaves the screen by itself.
        { status: { in: ["NEW", "PREPARING", "READY"] }, createdAt: { gte: new Date(Date.now() - 3 * 60 * 60_000) } },
        { status: "SERVED", servedAt: { gte: since } },
      ],
    },
    include: { items: { orderBy: { createdAt: "asc" } }, order: { select: { waiterName: true } } },
    orderBy: [{ createdAt: "asc" }],
  });
  return {
    shop: { id: shop.id, name: shop.name },
    branch: { name: branch.name },
    me: { counter: canBill(user), kitchen: canKitchen(user) },
    serverTime: new Date().toISOString(),
    kots: rows.map((k) => ({
      id: k.id,
      number: k.number,
      tableName: kotPlace(k),
      status: k.status,
      waiterName: k.order.waiterName ?? k.sentByName,
      createdAt: k.createdAt.toISOString(),
      startedAt: k.startedAt?.toISOString() ?? null,
      readyAt: k.readyAt?.toISOString() ?? null,
      items: k.items.map((i) => ({ id: i.id, name: i.variant ? `${i.name} (${i.variant})` : i.name, quantity: i.quantity, note: i.note, cancelled: i.cancelled })),
      ticket: kotTicket(shop.name, branch.name, k, k.order.waiterName, k.items),
    })),
  };
}
export type KitchenBoard = Awaited<ReturnType<typeof kitchenBoard>>;

const NEXT: Record<string, string[]> = { NEW: ["PREPARING", "READY"], PREPARING: ["READY"], READY: ["SERVED"], SERVED: [] };

/** Kitchen: NEW → PREPARING → READY. Waiters / counter: READY → SERVED. A step back (e.g. READY by mistake) is allowed once to PREPARING. */
export async function setKotStatus(user: SessionUser, kotId: string, status: "PREPARING" | "READY" | "SERVED") {
  const { shop } = await billingScope(user);
  requireModule(shop, "kitchen");
  const k = await db.kot.findFirst({ where: { id: kotId, shopId: shop.id } });
  if (!k) throw notFound("KOT");
  if (status === "SERVED") requireWaiter(user);
  else requireKitchen(user);
  const allowed = NEXT[k.status]?.includes(status) || (k.status === "READY" && status === "PREPARING");
  if (!allowed) throw conflict(`KOT ${k.number} is ${k.status.toLowerCase()}`);
  const now = new Date();
  await db.kot.update({
    where: { id: kotId },
    data: {
      status,
      ...(status === "PREPARING" && !k.startedAt ? { startedAt: now } : {}),
      ...(status === "READY" ? { readyAt: now } : {}),
      ...(status === "SERVED" ? { servedAt: now } : {}),
    },
  });
  return { ok: true };
}

// ───────────────────────────── Billing a table ─────────────────────────────

/** The order's items in the counter screen's shape, to bill it there. */
export async function orderForBill(user: SessionUser, orderId: string) {
  requireCounter(user);
  const { order } = await ownOrder(user, orderId);
  requireOpen(order);
  const live = order.items.filter((i) => !i.cancelled);
  if (!live.length) throw badRequest("This order has no items yet");
  return {
    id: order.id,
    tableName: order.tableName,
    waiterName: order.waiterName,
    hold: order.holds[0] ? { code: holdCode(order.holds[0].number), name: order.holds[0].name } : null,
    items: live.map((i) => ({ source: i.source, refId: i.refId, name: i.name, variant: i.variant, quantity: i.quantity, unitPrice: i.unitPrice })),
  };
}

// ───────────────────────────── Waiters ─────────────────────────────

/** Owner: today's tables and sales by waiter at this outlet. */
export async function waiterSummary(user: SessionUser, date = istDate()) {
  if (!isOwner(user)) throw forbidden("Only the shop owner can see this");
  const { shop, branch } = await tableScope(user);
  requireModule(shop, "waiters");
  const start = new Date(`${date}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 86_400_000);
  const [orders, waiters] = await Promise.all([
    db.tableOrder.findMany({
      where: { shopId: shop.id, branchId: branch.id, openedAt: { gte: start, lt: end }, counterBill: false },
      select: { waiterId: true, waiterName: true, status: true, billId: true, guests: true },
    }),
    db.shopStaff.findMany({ where: { shopId: shop.id, branchId: branch.id, canWait: true, user: { deletedAt: null } }, select: { userId: true, user: { select: { name: true, status: true } } } }),
  ]);
  const bills = await db.bill.findMany({ where: { id: { in: orders.map((o) => o.billId).filter((x): x is string => !!x) }, status: "PAID" }, select: { id: true, total: true } });
  const billTotal = new Map(bills.map((b) => [b.id, b.total]));
  const rows = new Map<string, { id: string | null; name: string; active: boolean; tables: number; open: number; guests: number; sales: number }>();
  for (const w of waiters) rows.set(w.userId, { id: w.userId, name: w.user.name ?? "Waiter", active: w.user.status === "ACTIVE", tables: 0, open: 0, guests: 0, sales: 0 });
  for (const o of orders) {
    if (o.status === "CANCELLED") continue;
    const key = o.waiterId ?? "";
    const r = rows.get(key) ?? { id: o.waiterId, name: o.waiterName ?? "No waiter", active: true, tables: 0, open: 0, guests: 0, sales: 0 };
    r.tables++;
    if (o.status === "OPEN") r.open++;
    r.guests += o.guests ?? 0;
    r.sales += o.billId ? (billTotal.get(o.billId) ?? 0) : 0;
    rows.set(key, r);
  }
  return { date, branch: branch.name, rows: [...rows.values()].sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name)) };
}
