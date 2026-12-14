import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { zPhone } from "@/server/http";
import { audit } from "./audit";
import { billingShopFor } from "./billing";
import { requireModule, requireOutletRoom } from "./plan";
import { requireStock } from "./staff-access";

/**
 * Branches of a billing-only shop. Each branch has its own stock, counter, bills, cashiers, expenses and day close;
 * the menu and stock categories are shared. Stock moves between branches with transfers (send, then receive).
 * The shop's first branch has no ShopBranch row: rows with branchId null belong to it, so a one-branch shop is
 * exactly what it was before branches existed. Its name is Shop.mainBranchName.
 */

export const BRANCH_COOKIE = "dx_branch";
const MAIN = "main";
const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export type Branch = { id: string | null; key: string; name: string; address: string | null; phone: string | null };
type ShopLike = { id: string; mode: string; mainBranchName: string };

/** Every branch of the shop, the main one first. Shops that also sell online have only the main branch. */
export async function branchesOf(shop: ShopLike): Promise<Branch[]> {
  const main: Branch = { id: null, key: MAIN, name: shop.mainBranchName, address: null, phone: null };
  if (shop.mode !== "BILLING") return [main];
  const rows = await db.shopBranch.findMany({ where: { shopId: shop.id, deletedAt: null }, orderBy: { createdAt: "asc" } });
  return [main, ...rows.map((b) => ({ id: b.id, key: b.id, name: b.name, address: b.address, phone: b.phone }))];
}

/** The branch this person works at: a cashier's own branch, or the branch the owner picked last (main by default). */
export async function currentBranch(user: SessionUser, shop: ShopLike) {
  const branches = await branchesOf(shop);
  let key: string = MAIN;
  if (user.role === "CASHIER") key = user.cashierBranchId ?? MAIN;
  else key = (await cookies()).get(BRANCH_COOKIE)?.value ?? MAIN;
  const branch = branches.find((b) => b.key === key) ?? branches[0];
  return { branch, branches };
}

/** Shop + current branch, for every billing screen. */
export async function billingScope(user: SessionUser) {
  const shop = await billingShopFor(user);
  const { branch, branches } = await currentBranch(user, shop);
  return { shop, branch, branches, branchId: branch.id };
}

const keyToId = (key: string | null | undefined) => (!key || key === MAIN ? null : key);

/** A branch of this shop by key ("main" or an id), or 404. */
async function branchOf(shop: ShopLike, key: string | null | undefined) {
  const id = keyToId(key);
  const b = (await branchesOf(shop)).find((x) => x.id === id);
  if (!b) throw notFound("Branch");
  return b;
}

async function ownerScope(user: SessionUser) {
  if (user.role !== "SHOP_OWNER") throw forbidden("Only the shop owner can do this");
  const s = await billingScope(user);
  if (s.shop.mode !== "BILLING") throw forbidden("Branches are for billing-only shops");
  return s;
}

/** Any staff at their outlet: everyone can see and receive transfers sent to them. */
async function transferScope(user: SessionUser) {
  const s = await billingScope(user);
  if (s.shop.mode !== "BILLING") throw forbidden("Branches are for billing-only shops");
  requireModule(s.shop, "inventory");
  return s;
}

/** Owners, and outlet logins that include inventory (e.g. the central kitchen): they send and call back stock. */
async function stockScope(user: SessionUser) {
  requireStock(user);
  return transferScope(user);
}

// ───────────────────────────── Branches ─────────────────────────────

export async function switchBranch(user: SessionUser, key: string) {
  if (user.role !== "SHOP_OWNER") throw forbidden();
  const shop = await billingShopFor(user);
  const b = await branchOf(shop, key);
  (await cookies()).set(BRANCH_COOKIE, b.key, { path: "/", httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  return { branch: b.key };
}

export async function listBranches(user: SessionUser) {
  const { shop, branches, branch } = await ownerScope(user);
  const [items, cashiers] = await Promise.all([
    db.stockItem.groupBy({ by: ["branchId"], where: { shopId: shop.id, deletedAt: null }, _count: true }),
    db.shopStaff.groupBy({ by: ["branchId"], where: { shopId: shop.id, user: { deletedAt: null, status: "ACTIVE" } }, _count: true }),
  ]);
  const a = shop.address;
  return {
    current: branch.key,
    branches: branches.map((b) => ({
      ...b,
      address: b.id ? b.address : a ? [a.line1, a.line2, `${a.city} ${a.pincode}`].filter(Boolean).join(", ") : null,
      phone: b.id ? b.phone : shop.contactPhone,
      main: !b.id,
      items: items.find((x) => x.branchId === b.id)?._count ?? 0,
      cashiers: cashiers.find((x) => x.branchId === b.id)?._count ?? 0,
    })),
  };
}

export const zBranch = z.object({
  name: z.string().trim().min(2).max(60),
  address: z.string().trim().max(200).nullable().optional(),
  phone: zPhone.nullable().optional(),
  /** Start the new branch with the same stock items (quantity 0) as this branch ("main" or an id). */
  copyItemsFrom: z.string().max(40).nullable().optional(),
});

export async function addBranch(user: SessionUser, input: z.infer<typeof zBranch>) {
  const { shop, branches } = await ownerScope(user);
  if (branches.some((b) => b.name.toLowerCase() === input.name.toLowerCase())) throw conflict(`You already have a branch called “${input.name}”`);
  requireOutletRoom(shop, branches.length);
  if (branches.length >= 50) throw badRequest("A shop can have up to 50 branches");
  const from = input.copyItemsFrom ? await branchOf(shop, input.copyItemsFrom) : null;
  const created = await db.$transaction(async (tx) => {
    const b = await tx.shopBranch.create({ data: { shopId: shop.id, name: input.name, address: input.address || null, phone: input.phone || null } });
    if (from) {
      const items = await tx.stockItem.findMany({ where: { shopId: shop.id, branchId: from.id, deletedAt: null } });
      if (items.length) {
        await tx.stockItem.createMany({
          data: items.map((i) => ({ shopId: shop.id, branchId: b.id, categoryId: i.categoryId, name: i.name, unit: i.unit, quantity: 0, lowStockAt: i.lowStockAt, lastCost: i.lastCost, sellPrice: i.sellPrice })),
        });
      }
    }
    return b;
  });
  await audit(actorOf(user), "branch.add", "ShopBranch", created.id, { after: { name: input.name, copyItemsFrom: from?.name ?? null } });
  return { id: created.id };
}

export const zBranchUpdate = zBranch.omit({ copyItemsFrom: true }).partial();

/** Rename a branch / change its address. The main branch's address and phone are the shop's, edited in Settings. */
export async function updateBranch(user: SessionUser, key: string, input: z.infer<typeof zBranchUpdate>) {
  const { shop, branches } = await ownerScope(user);
  const b = await branchOf(shop, key);
  if (input.name && branches.some((x) => x.key !== b.key && x.name.toLowerCase() === input.name!.toLowerCase())) {
    throw conflict(`You already have a branch called “${input.name}”`);
  }
  if (!b.id) {
    if (input.name) await db.shop.update({ where: { id: shop.id }, data: { mainBranchName: input.name } });
  } else {
    await db.shopBranch.update({
      where: { id: b.id },
      data: { name: input.name, address: input.address === undefined ? undefined : input.address || null, phone: input.phone === undefined ? undefined : input.phone || null },
    });
  }
  await audit(actorOf(user), "branch.update", "Shop", shop.id, { after: { branch: b.key, ...input } });
  return { ok: true };
}

/** Close a branch: only once its stock is zero or moved, nothing is on the way, and its cashiers are moved. */
export async function removeBranch(user: SessionUser, key: string) {
  const { shop } = await ownerScope(user);
  const b = await branchOf(shop, key);
  if (!b.id) throw badRequest("The main branch can't be removed");
  const [stocked, moving, cashiers] = await Promise.all([
    db.stockItem.count({ where: { branchId: b.id, deletedAt: null, quantity: { gt: 0 } } }),
    db.stockTransfer.count({ where: { shopId: shop.id, status: "SENT", OR: [{ fromBranchId: b.id }, { toBranchId: b.id }] } }),
    db.shopStaff.count({ where: { branchId: b.id, user: { deletedAt: null, status: "ACTIVE" } } }),
  ]);
  if (stocked) throw conflict(`${b.name} still has stock in ${stocked} item${stocked === 1 ? "" : "s"}. Transfer it to another branch first.`);
  if (moving) throw conflict("A stock transfer to or from this branch is still on the way. Receive or cancel it first.");
  if (cashiers) throw conflict("Move this branch's cashiers to another branch first");
  const now = new Date();
  await db.$transaction([
    db.stockItem.updateMany({ where: { branchId: b.id, deletedAt: null }, data: { deletedAt: now } }),
    db.shopBranch.update({ where: { id: b.id }, data: { deletedAt: now } }),
  ]);
  await audit(actorOf(user), "branch.remove", "ShopBranch", b.id, { after: { name: b.name } });
  return { ok: true };
}

/** Move a cashier to another branch. They are signed out so their next login bills at the new branch. */
export async function moveCashier(user: SessionUser, cashierId: string, key: string) {
  const { shop } = await ownerScope(user);
  const b = await branchOf(shop, key);
  const staff = await db.shopStaff.findFirst({ where: { userId: cashierId, shopId: shop.id } });
  if (!staff) throw notFound("Cashier");
  await db.$transaction([
    db.shopStaff.update({ where: { id: staff.id }, data: { branchId: b.id } }),
    db.user.update({ where: { id: cashierId }, data: { sessionVersion: { increment: 1 } } }),
  ]);
  await audit(actorOf(user), "cashier.move", "User", cashierId, { after: { branch: b.name } });
  return { ok: true };
}

// ───────────────────────────── Transfers ─────────────────────────────

const transferInclude = { items: { orderBy: { name: "asc" as const } }, fromBranch: { select: { name: true } }, toBranch: { select: { name: true } } };

export async function listTransfers(user: SessionUser) {
  const { shop, branch, branches } = await transferScope(user);
  const here = { OR: [{ fromBranchId: branch.id }, { toBranchId: branch.id }] };
  const rows = await db.stockTransfer.findMany({
    where: { shopId: shop.id, ...here },
    include: transferInclude,
    orderBy: [{ sentAt: "desc" }],
    take: 100,
  });
  const name = (id: string | null) => branches.find((b) => b.id === id)?.name ?? (id ? "Closed branch" : shop.mainBranchName);
  return {
    branch,
    branches,
    transfers: rows.map((t) => ({
      id: t.id,
      number: t.number,
      status: t.status,
      kind: t.kind,
      direction: t.toBranchId === branch.id ? ("in" as const) : ("out" as const),
      from: name(t.fromBranchId),
      to: name(t.toBranchId),
      note: t.note,
      sentByName: t.sentByName,
      sentAt: t.sentAt.toISOString(),
      receivedByName: t.receivedByName,
      receivedAt: t.receivedAt?.toISOString() ?? null,
      receiveNote: t.receiveNote,
      items: t.items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, sent: i.quantitySent, received: i.quantityReceived, sellPrice: i.sellPrice })),
    })),
  };
}

export const zTransfer = z.object({
  to: z.string().min(1).max(40), // branch key
  /** RAW: raw materials, the outlet confirms what arrived. MENU: ready items that go straight onto the outlet's menu. */
  kind: z.enum(["RAW", "MENU"]).optional(),
  items: z
    .array(
      z.object({
        itemId: z.string().max(40),
        quantity: z.number().positive().max(1_000_000),
        /** Menu transfers: price per unit at the outlet (paise); the item's own selling price if left out. */
        sellPrice: z.number().int().min(1).max(100_000_000).nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
  note: z.string().trim().max(300).nullable().optional(),
});

/**
 * Send stock from the current branch. Raw materials leave this branch now and are "on the way" until the other
 * branch receives them. Menu items are added to the other branch's stock at once and show on its menu with the
 * quantity available, priced per unit.
 */
export async function sendTransfer(user: SessionUser, input: z.infer<typeof zTransfer>) {
  const { shop, branch } = await stockScope(user);
  const kind = input.kind ?? "RAW";
  const to = await branchOf(shop, input.to);
  if (to.id === branch.id) throw badRequest("Choose a different branch to send to");
  const ids = [...new Set(input.items.map((i) => i.itemId))];
  if (ids.length !== input.items.length) throw badRequest("Each item can be added once");
  const items = await db.stockItem.findMany({ where: { id: { in: ids }, shopId: shop.id, branchId: branch.id, deletedAt: null } });
  if (items.length !== ids.length) throw notFound("Item");
  const byId = new Map(items.map((i) => [i.id, i]));
  const priceOf = (l: (typeof input.items)[number]) => (kind === "MENU" ? (l.sellPrice ?? byId.get(l.itemId)!.sellPrice ?? null) : null);
  for (const l of input.items) if (kind === "MENU" && !priceOf(l)) throw badRequest(`Enter the selling price for ${byId.get(l.itemId)!.name}`);

  const t = await db.$transaction(async (tx) => {
    const seq = await tx.shop.update({ where: { id: shop.id }, data: { transferSeq: { increment: 1 } }, select: { transferSeq: true } });
    const transfer = await tx.stockTransfer.create({
      data: {
        shopId: shop.id,
        number: seq.transferSeq,
        fromBranchId: branch.id,
        toBranchId: to.id,
        kind,
        note: input.note || null,
        sentById: user.id,
        sentByName: user.name,
        items: {
          create: input.items.map((l) => {
            const i = byId.get(l.itemId)!;
            return { fromItemId: i.id, name: i.name, unit: i.unit, quantitySent: round3(l.quantity), sellPrice: priceOf(l) };
          }),
        },
      },
      include: { items: { include: { fromItem: true } } },
    });
    for (const l of input.items) {
      const i = byId.get(l.itemId)!;
      const q = round3(l.quantity);
      // Only take what is there (checked again inside the transaction, in case a bill sold some meanwhile).
      const rows = await tx.$queryRaw<{ quantity: number }[]>`UPDATE "StockItem" SET "quantity" = ROUND(("quantity" - ${q})::numeric, 3), "updatedAt" = NOW() WHERE "id" = ${i.id} AND "quantity" >= ${q - 1e-9} RETURNING "quantity"`;
      if (!rows[0]) throw badRequest(`Only ${round3(i.quantity)} ${i.unit} of ${i.name} in stock`);
      await tx.stockMovement.create({
        data: { itemId: i.id, type: "TRANSFER_OUT", quantity: -q, balance: Number(rows[0].quantity), transferId: transfer.id, note: `Transfer ${transfer.number} to ${to.name}`, createdById: user.id },
      });
    }
    // Ready items for the menu: on the outlet's menu straight away (no receiving step).
    if (kind === "MENU") {
      await tx.stockTransfer.update({ where: { id: transfer.id }, data: { status: "RECEIVED", receivedById: user.id, receivedByName: user.name, receivedAt: new Date() } });
      for (const line of transfer.items) {
        await addAtBranch(tx, { shopId: shop.id, branchId: to.id, transferId: transfer.id, line, quantity: line.quantitySent, kind: "MENU", note: `Transfer ${transfer.number} from ${branch.name}`, userId: user.id });
      }
    }
    return transfer;
  });
  await audit(actorOf(user), "transfer.send", "StockTransfer", t.id, { after: { number: t.number, kind, from: branch.name, to: to.name, lines: input.items.length } });
  return { id: t.id, number: t.number };
}

export const zReceive = z.object({
  lines: z.array(z.object({ id: z.string().max(40), received: z.number().min(0).max(1_000_000) })).max(200),
  note: z.string().trim().max(300).nullable().optional(),
});

/**
 * The receiving branch confirms what arrived. Each item is added to the same-named item at this branch (created if
 * the branch doesn't have it yet). Less than sent is recorded as short; it doesn't go back to the sender.
 */
export async function receiveTransfer(user: SessionUser, id: string, input: z.infer<typeof zReceive>) {
  const { shop, branch, branches } = await transferScope(user);
  const t = await db.stockTransfer.findFirst({ where: { id, shopId: shop.id }, include: { items: { include: { fromItem: true } } } });
  if (!t) throw notFound("Transfer");
  if (t.toBranchId !== branch.id) throw forbidden(user.role === "SHOP_OWNER" ? "Switch to the receiving branch to receive this transfer" : "This transfer is for another branch");
  if (t.status !== "SENT") throw conflict(t.status === "RECEIVED" ? "This transfer was already received" : "This transfer was cancelled");
  const got = new Map(input.lines.map((l) => [l.id, round3(l.received)]));
  for (const line of t.items) {
    const r = got.get(line.id);
    if (r !== undefined && r > line.quantitySent + 1e-9) throw badRequest(`${line.name}: received can't be more than the ${line.quantitySent} ${line.unit} sent`);
  }
  const short: string[] = [];
  const fromName = branches.find((b) => b.id === t.fromBranchId)?.name ?? "a closed branch";

  await db.$transaction(async (tx) => {
    const r = await tx.stockTransfer.updateMany({
      where: { id: t.id, status: "SENT" },
      data: { status: "RECEIVED", receivedById: user.id, receivedByName: user.name, receivedAt: new Date(), receiveNote: input.note || null },
    });
    if (r.count !== 1) throw conflict("This transfer was already received or cancelled");
    for (const line of t.items) {
      const q = got.get(line.id) ?? line.quantitySent;
      if (q < line.quantitySent) short.push(`${line.name} ${round3(line.quantitySent - q)} ${line.unit}`);
      await addAtBranch(tx, {
        shopId: shop.id,
        branchId: branch.id,
        transferId: t.id,
        line,
        quantity: q,
        kind: t.kind,
        note: `Transfer ${t.number} from ${fromName}${q < line.quantitySent ? ` · ${round3(line.quantitySent - q)} ${line.unit} short` : ""}`,
        userId: user.id,
      });
    }
  });
  await audit(actorOf(user), "transfer.receive", "StockTransfer", t.id, { after: { number: t.number, branch: branch.name, short } });
  return { ok: true, short };
}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
type Line = { id: string; name: string; unit: string; quantitySent: number; sellPrice: number | null; fromItem: { categoryId: string; name: string; unit: string; lowStockAt: number | null; lastCost: number | null; sellPrice: number | null } };

/**
 * Add a transfer line to the same-named item at the receiving branch (created if the branch doesn't have it yet).
 * Menu transfers mark the item as a menu item at the price sent, so it shows on that branch's menu.
 */
async function addAtBranch(tx: Tx, a: { shopId: string; branchId: string | null; transferId: string; line: Line; quantity: number; kind: "RAW" | "MENU"; note: string; userId: string }) {
  const { line } = a;
  let dest = await tx.stockItem.findFirst({ where: { shopId: a.shopId, branchId: a.branchId, deletedAt: null, name: { equals: line.name, mode: "insensitive" } } });
  if (dest && dest.unit !== line.unit) throw badRequest(`${line.name} is counted in ${dest.unit} at the other branch but was sent in ${line.unit}. Make the units match first.`);
  const menu = a.kind === "MENU" ? { kind: "MENU" as const, sellPrice: line.sellPrice ?? line.fromItem.sellPrice } : {};
  if (!dest) {
    const src = line.fromItem;
    dest = await tx.stockItem.create({
      data: { shopId: a.shopId, branchId: a.branchId, categoryId: src.categoryId, name: src.name, unit: src.unit, quantity: 0, lowStockAt: src.lowStockAt, lastCost: src.lastCost, sellPrice: src.sellPrice, ...menu },
    });
  } else if (a.kind === "MENU") {
    await tx.stockItem.update({ where: { id: dest.id }, data: menu });
  }
  await tx.stockTransferItem.update({ where: { id: line.id }, data: { quantityReceived: a.quantity, toItemId: dest.id } });
  if (a.quantity <= 0) return;
  const rows = await tx.$queryRaw<{ quantity: number }[]>`UPDATE "StockItem" SET "quantity" = ROUND(("quantity" + ${a.quantity})::numeric, 3), "updatedAt" = NOW() WHERE "id" = ${dest.id} RETURNING "quantity"`;
  await tx.stockMovement.create({
    data: { itemId: dest.id, type: "TRANSFER_IN", quantity: a.quantity, balance: Number(rows[0].quantity), transferId: a.transferId, note: a.note.slice(0, 200), createdById: a.userId },
  });
}

/** Calls a transfer back before it is received: everything goes back to the sending branch. */
export async function cancelTransfer(user: SessionUser, id: string) {
  const { shop, branch } = await stockScope(user);
  const t = await db.stockTransfer.findFirst({ where: { id, shopId: shop.id }, include: { items: true } });
  if (!t) throw notFound("Transfer");
  if (t.status !== "SENT") throw conflict(t.status === "RECEIVED" ? "This transfer was already received" : "This transfer was already cancelled");
  // Staff can call back only what their own outlet sent; the owner can call back any.
  if (user.role !== "SHOP_OWNER" && t.fromBranchId !== branch.id) throw forbidden("Only the sending outlet can cancel this transfer");
  await db.$transaction(async (tx) => {
    const r = await tx.stockTransfer.updateMany({ where: { id: t.id, status: "SENT" }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    if (r.count !== 1) throw conflict("This transfer was already received or cancelled");
    for (const line of t.items) {
      const rows = await tx.$queryRaw<{ quantity: number }[]>`UPDATE "StockItem" SET "quantity" = ROUND(("quantity" + ${line.quantitySent})::numeric, 3), "deletedAt" = NULL, "updatedAt" = NOW() WHERE "id" = ${line.fromItemId} RETURNING "quantity"`;
      if (!rows[0]) continue;
      await tx.stockMovement.create({
        data: { itemId: line.fromItemId, type: "TRANSFER_IN", quantity: line.quantitySent, balance: Number(rows[0].quantity), transferId: t.id, note: `Transfer ${t.number} cancelled`, createdById: user.id },
      });
    }
  });
  await audit(actorOf(user), "transfer.cancel", "StockTransfer", t.id, { after: { number: t.number } });
  return { ok: true };
}

/** Transfers waiting to be received at this branch (for the badge on the Stock screen). */
export async function incomingCount(shopId: string, branchId: string | null) {
  return db.stockTransfer.count({ where: { shopId, toBranchId: branchId, status: "SENT" } });
}

export type TransferList = Awaited<ReturnType<typeof listTransfers>>;
export type BranchList = Awaited<ReturnType<typeof listBranches>>;
