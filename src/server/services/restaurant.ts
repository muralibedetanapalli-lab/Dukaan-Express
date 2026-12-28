import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { Prisma } from "@/generated/prisma/client";
import { audit } from "./audit";
import { recordBillEvents, type BillEventInput } from "./bill-events";
import { billingCatalog, istDate } from "./billing";
import { billingScope } from "./branches";
import { hasModule, requireModule } from "./plan";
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
  if (await db.tableOrder.count({ where: { tableId: id, status: "OPEN" } })) throw conflict(`${t.name} has an open order. Bill or move it first.`);
  await db.diningTable.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(actorOf(user), "table.remove", "DiningTable", id, { before: { name: t.name } });
  return { ok: true };
}

// ───────────────────────────── Orders ─────────────────────────────

const orderInclude = {
  items: { orderBy: { createdAt: "asc" } },
  kots: { orderBy: { number: "asc" }, select: { id: true, number: true, status: true, createdAt: true, readyAt: true } },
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
        kot: k ? { number: k.number, status: k.status } : null,
      };
    }),
    kots: o.kots.map((k) => ({ id: k.id, number: k.number, status: k.status, createdAt: k.createdAt.toISOString(), readyAt: k.readyAt?.toISOString() ?? null })),
  };
}
export type TableOrderView = ReturnType<typeof shapeOrder>;

/** The floor: every table with its open order (if any), takeaway orders, and who can be picked as waiter. */
export async function tableFloor(user: SessionUser) {
  const { shop, branch } = await tableScope(user);
  const [tables, open, waiters] = await Promise.all([
    db.diningTable.findMany({ where: { shopId: shop.id, branchId: branch.id, deletedAt: null }, orderBy: [{ area: "asc" }, { sortOrder: "asc" }, { name: "asc" }] }),
    db.tableOrder.findMany({ where: { shopId: shop.id, branchId: branch.id, status: "OPEN" }, include: orderInclude, orderBy: { openedAt: "asc" } }),
    waiterChoices(shop.id, branch.id),
  ]);
  const byTable = new Map(open.filter((o) => o.tableId).map((o) => [o.tableId!, o]));
  const summary = (o: OrderRow) => {
    const v = shapeOrder(o);
    return {
      id: v.id,
      tableName: v.tableName,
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
    tables: tables.map((t) => ({ id: t.id, name: t.name, area: t.area, seats: t.seats, order: byTable.has(t.id) ? summary(byTable.get(t.id)!) : null })),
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
  guests: z.number().int().min(1).max(99).nullable().optional(),
  /** Owners and the counter can assign a waiter; a waiter's own orders are theirs. */
  waiterId: z.string().max(40).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
});

export async function openOrder(user: SessionUser, input: z.infer<typeof zOpenOrder>) {
  const { shop, branch } = await tableScope(user);
  let tableName = "Takeaway";
  if (input.tableId) {
    const t = await db.diningTable.findFirst({ where: { id: input.tableId, shopId: shop.id, branchId: branch.id, deletedAt: null } });
    if (!t) throw notFound("Table");
    tableName = t.name;
  }
  const waiter = await resolveWaiter(user, shop.id, branch.id, input.waiterId);
  try {
    const o = await db.$transaction(
      async (tx) => {
        if (input.tableId) {
          const busy = await tx.tableOrder.findFirst({ where: { tableId: input.tableId, status: "OPEN" }, select: { id: true } });
          if (busy) throw conflict(`${tableName} already has an open order`);
        }
        return tx.tableOrder.create({
          data: {
            shopId: shop.id,
            branchId: branch.id,
            tableId: input.tableId,
            tableName,
            guests: input.guests ?? null,
            waiterId: waiter?.id ?? null,
            waiterName: waiter?.name ?? null,
            note: input.note || null,
            openedById: user.id,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
    return { id: o.id };
  } catch (e) {
    // Two phones opening the same table at once: one wins.
    if (e instanceof Error && /could not serialize|40001|write conflict/i.test(e.message)) throw conflict(`${tableName} was just opened on another device`);
    throw e;
  }
}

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
  await db.tableOrderItem.createMany({ data: rows });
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
  } else await db.tableOrderItem.update({ where: { id: itemId }, data: { ...(input.quantity ? { quantity: Math.round(input.quantity * 1000) / 1000 } : {}), ...(input.note !== undefined ? { note: input.note || null } : {}) } });
  return { ok: true };
}

export const zOrderUpdate = z.object({
  action: z.enum(["move", "waiter", "guests", "cancel"]),
  tableId: z.string().max(40).nullable().optional(),
  waiterId: z.string().max(40).nullable().optional(),
  guests: z.number().int().min(1).max(99).nullable().optional(),
  reason: z.string().trim().max(200).optional(),
});

export async function updateOrder(user: SessionUser, orderId: string, input: z.infer<typeof zOrderUpdate>) {
  const { shop, branch, order } = await ownOrder(user, orderId);
  requireOpen(order);
  if (input.action === "guests") {
    await db.tableOrder.update({ where: { id: orderId }, data: { guests: input.guests ?? null } });
    return { ok: true };
  }
  if (input.action === "waiter") {
    requireCounter(user);
    const w = await resolveWaiter(user, shop.id, branch.id, input.waiterId);
    await db.tableOrder.update({ where: { id: orderId }, data: { waiterId: w?.id ?? null, waiterName: w?.name ?? null } });
    return { ok: true };
  }
  if (input.action === "move") {
    if (!input.tableId) throw badRequest("Choose a table");
    const t = await db.diningTable.findFirst({ where: { id: input.tableId, shopId: shop.id, branchId: branch.id, deletedAt: null } });
    if (!t) throw notFound("Table");
    if (await db.tableOrder.count({ where: { tableId: t.id, status: "OPEN", id: { not: orderId } } })) throw conflict(`${t.name} already has an open order`);
    await db.$transaction([
      db.tableOrder.update({ where: { id: orderId }, data: { tableId: t.id, tableName: t.name } }),
      db.kot.updateMany({ where: { orderId, status: { in: ["NEW", "PREPARING", "READY"] } }, data: { tableName: t.name } }),
    ]);
    await audit(actorOf(user), "table_order.move", "TableOrder", orderId, { before: { table: order.tableName }, after: { table: t.name } });
    return { ok: true };
  }
  // cancel: guests left without eating, or opened by mistake.
  requireCounter(user);
  const sent = order.items.some((i) => i.kotId && !i.cancelled);
  if (sent && !input.reason) throw badRequest("Give a reason: some items already went to the kitchen");
  const live = order.items.filter((i) => !i.cancelled);
  await db.$transaction(async (tx) => {
    const r = await tx.tableOrder.updateMany({ where: { id: orderId, status: "OPEN" }, data: { status: "CANCELLED", closedAt: new Date(), cancelReason: input.reason || null } });
    if (r.count !== 1) throw conflict("This order was just billed or cancelled on another device");
    await tx.kot.updateMany({ where: { orderId, status: { in: ["NEW", "PREPARING"] } }, data: { status: "CANCELLED" } });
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
  return { ok: true };
}

// ───────────────────────────── Kitchen (KOT) ─────────────────────────────

/** Send the items not yet with the kitchen as one KOT. Returns the ticket to print. */
export async function sendKot(user: SessionUser, orderId: string) {
  const { shop, branch, order } = await ownOrder(user, orderId);
  requireModule(shop, "kitchen");
  requireOpen(order);
  const pending = order.items.filter((i) => !i.kotId && !i.cancelled);
  if (!pending.length) throw badRequest("Nothing new to send to the kitchen");
  const today = istDate();
  const branchKey = branch.id ?? "";
  for (let attempt = 0; ; attempt++) {
    try {
      const kot = await db.$transaction(async (tx) => {
        const last = await tx.kot.aggregate({ where: { shopId: shop.id, branchKey, businessDate: today }, _max: { number: true } });
        const k = await tx.kot.create({
          data: {
            shopId: shop.id,
            branchId: branch.id,
            branchKey,
            businessDate: today,
            number: (last._max.number ?? 0) + 1,
            orderId,
            tableName: order.tableName,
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

const kotTicket = (
  shopName: string,
  branchName: string,
  k: { number: number; tableName: string; createdAt: Date; sentByName: string | null },
  waiterName: string | null,
  items: { name: string; variant: string | null; quantity: number; note: string | null; cancelled?: boolean }[],
) => ({
  shopName,
  branchName,
  number: k.number,
  tableName: k.tableName,
  at: k.createdAt.toISOString(),
  by: waiterName ?? k.sentByName,
  items: items.map((i) => ({ name: i.variant ? `${i.name} (${i.variant})` : i.name, quantity: i.quantity, note: i.note, cancelled: !!i.cancelled })),
});
export type KotTicket = ReturnType<typeof kotTicket>;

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
      OR: [{ status: { in: ["NEW", "PREPARING", "READY"] } }, { status: "SERVED", servedAt: { gte: since } }],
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
      tableName: k.tableName,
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
      where: { shopId: shop.id, branchId: branch.id, openedAt: { gte: start, lt: end } },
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
