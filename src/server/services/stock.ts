import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { audit } from "./audit";
import { istDate } from "./billing";
import { billingScope, incomingCount } from "./branches";
import { requireModule } from "./plan";
import { requireStock } from "./staff-access";

/**
 * Billing-only shops' own inventory and menu (shops that also sell online keep using the shared online product list).
 * - Inventory starts empty: the shop creates categories (Grocery, Vegetables…) and adds items with a unit and quantity.
 *   Stock moves are recorded: purchase (+, with cost → also a "Stock purchase" expense so P&L includes it),
 *   used / wasted (−), count (set to what's on the shelf). Kiranas bill straight from inventory (items with a price).
 * - Menu (restaurants): what they sell, in sections, with prices. Independent of inventory.
 * - Branches: each branch has its own items and quantities (categories and the menu are shared). Screens work on the
 *   current branch; stock moves between branches with transfers (see branches.ts).
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
export const STOCK_UNITS = ["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box"] as const;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Inventory and menu screens are for billing-only shops; cashiers may record stock use but not change the setup. */
async function ownShop(user: SessionUser, opts: { owner?: boolean; manage?: boolean; inventory?: boolean } = {}) {
  const scope = await billingScope(user);
  if (scope.shop.mode !== "BILLING") throw forbidden("This shop uses the shared online product list. Manage it in Inventory.");
  if (opts.inventory) {
    requireModule(scope.shop, "inventory");
    // Outlet staff use inventory only if their login includes it (e.g. the central kitchen).
    requireStock(user);
  }
  if (opts.owner && user.role !== "SHOP_OWNER") throw forbidden("Only the shop owner can do this");
  return scope;
}

// ───────────────────────────── Inventory ─────────────────────────────

export async function stockOverview(user: SessionUser) {
  const { shop, branch, branches } = await ownShop(user, { inventory: true });
  const [categories, incoming] = await Promise.all([
    db.stockCategory.findMany({
      where: { shopId: shop.id },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { items: { where: { deletedAt: null, branchId: branch.id }, orderBy: { name: "asc" } } },
    }),
    incomingCount(shop.id, branch.id),
  ]);
  return { shop: { id: shop.id, style: shop.billingStyle }, branch, branches, incoming, categories };
}

export const zStockCategory = z.object({ name: z.string().trim().min(2).max(40) });

export async function addStockCategory(user: SessionUser, input: z.infer<typeof zStockCategory>) {
  const { shop, branchId } = await ownShop(user, { inventory: true });
  const clash = await db.stockCategory.findFirst({ where: { shopId: shop.id, name: { equals: input.name, mode: "insensitive" } } });
  if (clash) throw conflict(`You already have a “${clash.name}” category`);
  const count = await db.stockCategory.count({ where: { shopId: shop.id } });
  return db.stockCategory.create({ data: { shopId: shop.id, name: input.name, sortOrder: count } });
}

export async function renameStockCategory(user: SessionUser, id: string, input: z.infer<typeof zStockCategory>) {
  const { shop, branchId } = await ownShop(user, { inventory: true });
  const r = await db.stockCategory.updateMany({ where: { id, shopId: shop.id }, data: { name: input.name } });
  if (r.count !== 1) throw notFound("Category");
  return { ok: true };
}

export async function deleteStockCategory(user: SessionUser, id: string) {
  const { shop, branchId } = await ownShop(user, { owner: true, inventory: true });
  const items = await db.stockItem.count({ where: { categoryId: id, shopId: shop.id, deletedAt: null } });
  if (items) throw conflict("Move or delete the items in this category first");
  await db.stockItem.deleteMany({ where: { categoryId: id, shopId: shop.id, deletedAt: { not: null } } }).catch(() => undefined);
  const r = await db.stockCategory.deleteMany({ where: { id, shopId: shop.id } });
  if (r.count !== 1) throw notFound("Category");
  return { ok: true };
}

export const zStockItem = z.object({
  categoryId: z.string(),
  name: z.string().trim().min(1).max(80),
  unit: z.enum(STOCK_UNITS),
  quantity: z.number().min(0).max(1_000_000).default(0), // opening stock (new items only)
  unitCost: z.number().int().min(0).max(100_000_000).nullable().optional(), // paise per unit for the opening stock
  lowStockAt: z.number().min(0).max(1_000_000).nullable().optional(),
  sellPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  /** RAW material, or a MENU item sold from this stock (needs a selling price). */
  kind: z.enum(["RAW", "MENU"]).optional(),
});

export async function addStockItem(user: SessionUser, input: z.infer<typeof zStockItem>) {
  const { shop, branchId } = await ownShop(user, { inventory: true });
  const cat = await db.stockCategory.findFirst({ where: { id: input.categoryId, shopId: shop.id } });
  if (!cat) throw notFound("Category");
  const dup = await db.stockItem.findFirst({ where: { shopId: shop.id, branchId, deletedAt: null, name: { equals: input.name, mode: "insensitive" } } });
  if (dup) throw conflict(`“${dup.name}” is already in your inventory. Add stock to it instead.`);
  if (input.kind === "MENU" && !input.sellPrice) throw badRequest("Enter the selling price for a menu item");
  const qty = round3(input.quantity);
  const item = await db.stockItem.create({
    data: {
      shopId: shop.id,
      branchId,
      categoryId: cat.id,
      name: input.name,
      unit: input.unit,
      quantity: 0,
      lowStockAt: input.lowStockAt ?? null,
      sellPrice: input.sellPrice || null,
      kind: input.kind ?? "RAW",
      lastCost: input.unitCost || null,
    },
  });
  if (qty > 0) await moveStock(user, item.id, { type: "PURCHASE", quantity: qty, amount: input.unitCost ? Math.round(input.unitCost * qty) : null, note: "Opening stock", recordExpense: false, paymentMode: "CASH" });
  await audit(actorOf(user), "stock.item_add", "StockItem", item.id, { after: { name: input.name, category: cat.name, qty } });
  return db.stockItem.findUniqueOrThrow({ where: { id: item.id } });
}

export const zStockItemUpdate = z.object({
  categoryId: z.string().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  unit: z.enum(STOCK_UNITS).optional(),
  lowStockAt: z.number().min(0).max(1_000_000).nullable().optional(),
  sellPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  kind: z.enum(["RAW", "MENU"]).optional(),
});

export async function updateStockItem(user: SessionUser, id: string, input: z.infer<typeof zStockItemUpdate>) {
  const { shop, branchId } = await ownShop(user, { inventory: true });
  if (input.categoryId && !(await db.stockCategory.findFirst({ where: { id: input.categoryId, shopId: shop.id } }))) throw notFound("Category");
  if (input.kind === "MENU" || input.sellPrice === null || input.sellPrice === 0) {
    const cur = await db.stockItem.findFirst({ where: { id, shopId: shop.id, branchId, deletedAt: null }, select: { kind: true, sellPrice: true } });
    const kind = input.kind ?? cur?.kind;
    const price = input.sellPrice === undefined ? cur?.sellPrice : input.sellPrice;
    if (kind === "MENU" && !price) throw badRequest("Enter the selling price for a menu item");
  }
  const r = await db.stockItem.updateMany({
    where: { id, shopId: shop.id, branchId, deletedAt: null },
    data: { ...input, sellPrice: input.sellPrice === undefined ? undefined : input.sellPrice || null },
  });
  if (r.count !== 1) throw notFound("Item");
  return { ok: true };
}

export async function deleteStockItem(user: SessionUser, id: string) {
  const { shop, branchId } = await ownShop(user, { owner: true, inventory: true });
  const r = await db.stockItem.updateMany({ where: { id, shopId: shop.id, branchId, deletedAt: null }, data: { deletedAt: new Date() } });
  if (r.count !== 1) throw notFound("Item");
  await audit(actorOf(user), "stock.item_delete", "StockItem", id);
  return { ok: true };
}

export const zStockMove = z.object({
  type: z.enum(["PURCHASE", "USE", "WASTE", "ADJUST"]),
  /** PURCHASE/USE/WASTE: how much came in / went out. ADJUST: the quantity counted on the shelf. */
  quantity: z.number().min(0).max(1_000_000),
  /** PURCHASE: total paid (paise). Recorded as a "Stock purchase" expense when recordExpense is on. */
  amount: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  paymentMode: z.enum(["CASH", "UPI", "CARD", "OTHER"]).default("CASH"),
  recordExpense: z.boolean().default(true),
  note: z.string().trim().max(200).nullable().optional(),
});

/** Stock in / out / count, with history. A paid purchase also becomes an expense (so P&L includes it). */
export async function moveStock(user: SessionUser, itemId: string, input: z.infer<typeof zStockMove>) {
  const { shop, branchId } = await ownShop(user, { inventory: true });
  // Stock in: the owner, or a kitchen / store login (e.g. the central kitchen adding what it made).
  const item = await db.stockItem.findFirst({ where: { id: itemId, shopId: shop.id, branchId, deletedAt: null } });
  if (!item) throw notFound("Item");
  const qty = round3(input.quantity);
  if (input.type !== "ADJUST" && qty <= 0) throw badRequest("Enter a quantity");
  if ((input.type === "USE" || input.type === "WASTE") && qty > item.quantity + 1e-9) {
    throw badRequest(`Only ${round3(item.quantity)} ${item.unit} of ${item.name} in stock`);
  }
  const delta = input.type === "PURCHASE" ? qty : input.type === "ADJUST" ? round3(qty - item.quantity) : -qty;
  const amount = input.type === "PURCHASE" && input.amount ? input.amount : null;

  return db.$transaction(async (tx) => {
    let expenseId: string | null = null;
    // Paid purchases go into expenses only when the shop has Accounts.
    if (amount && input.recordExpense && shop.moduleAccounts) {
      const e = await tx.shopExpense.create({
        data: {
          shopId: shop.id,
          branchId,
          date: istDate(),
          category: "Stock purchase",
          amount,
          paymentMode: input.paymentMode,
          note: `${qty} ${item.unit} ${item.name}${input.note ? ` · ${input.note}` : ""}`.slice(0, 200),
          createdById: user.id,
        },
      });
      expenseId = e.id;
    }
    const updated = await tx.stockItem.update({
      where: { id: item.id },
      data: {
        quantity: { increment: delta },
        ...(amount && qty > 0 ? { lastCost: Math.round(amount / qty) } : {}),
      },
    });
    const balance = round3(updated.quantity);
    if (balance !== updated.quantity) await tx.stockItem.update({ where: { id: item.id }, data: { quantity: balance } });
    await tx.stockMovement.create({
      data: { itemId: item.id, type: input.type, quantity: delta, balance, amount, note: input.note || null, expenseId, createdById: user.id },
    });
    return { quantity: balance, expenseId };
  });
}

export async function stockHistory(user: SessionUser, itemId: string) {
  const { shop, branchId } = await ownShop(user, { inventory: true });
  const item = await db.stockItem.findFirst({ where: { id: itemId, shopId: shop.id, branchId } });
  if (!item) throw notFound("Item");
  return db.stockMovement.findMany({ where: { itemId }, orderBy: { createdAt: "desc" }, take: 30 });
}

// ───────────────────────────── Menu ─────────────────────────────

export async function menuItems(shopId: string) {
  return db.menuItem.findMany({ where: { shopId, deletedAt: null }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }] });
}

export const zMenuItem = z.object({
  name: z.string().trim().min(2).max(80),
  price: z.number().int().min(100).max(10_000_000),
  category: z.string().trim().min(1).max(40).default("Menu"),
  available: z.boolean().default(true),
});

export async function addMenuItem(user: SessionUser, input: z.infer<typeof zMenuItem>) {
  const { shop, branchId } = await ownShop(user, { owner: true });
  if (shop.billingStyle !== "MENU") throw badRequest("This shop bills from its inventory, not a menu");
  const dup = await db.menuItem.findFirst({ where: { shopId: shop.id, deletedAt: null, name: { equals: input.name, mode: "insensitive" } } });
  if (dup) throw conflict(`“${dup.name}” is already on your menu`);
  const m = await db.menuItem.create({ data: { shopId: shop.id, ...input } });
  await audit(actorOf(user), "menu.add", "MenuItem", m.id, { after: input });
  return m;
}

export const zMenuItemUpdate = zMenuItem.partial();

export async function updateMenuItem(user: SessionUser, id: string, input: z.infer<typeof zMenuItemUpdate>) {
  const { shop, branchId } = await ownShop(user, { owner: true });
  const r = await db.menuItem.updateMany({ where: { id, shopId: shop.id, deletedAt: null }, data: input });
  if (r.count !== 1) throw notFound("Menu item");
  return { ok: true };
}

export async function deleteMenuItem(user: SessionUser, id: string) {
  const { shop, branchId } = await ownShop(user, { owner: true });
  const r = await db.menuItem.updateMany({ where: { id, shopId: shop.id, deletedAt: null }, data: { deletedAt: new Date() } });
  if (r.count !== 1) throw notFound("Menu item");
  return { ok: true };
}
