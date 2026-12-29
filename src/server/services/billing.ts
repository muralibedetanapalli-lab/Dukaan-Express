import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import { hashPassword, passwordPolicy, temporaryPassword } from "@/server/auth/password";
import type { SessionUser } from "@/server/auth/session";
import { zPhone } from "@/server/http";
import type { BillPayment, Prisma } from "@/generated/prisma/client";
import { billFingerprint, overDiscountLimit, removedFromOrder } from "@/lib/bill-checks";
import { unitLabel } from "@/lib/format";
import { holdCode, type HoldLine } from "@/lib/pos/hold";
import { audit } from "./audit";
import { recordBillEvents, type BillEventInput } from "./bill-events";
import { activeShopFor, createInventory, zInventoryInput } from "./inventory";
import { MAX_BILL_TOTAL, MAX_ITEM_PRICE } from "@/lib/pos/sync";
import { billingScope } from "./branches";
import { khataCollected, khataCustomers, postBillToKhata, resolveBillCustomer, reverseBillOnKhata } from "./khata";
import { zBillKhata } from "./khata-schema";
import { requireModule, requireStaffRoom } from "./plan";
import { nextKotNumber } from "./kot-number";
import { freeSeats } from "./seating";
import { cashBackForCancel, NO_SHIFT, shiftAt, shiftForCash, shiftsOfDay } from "./shifts";
import { raiseAlerts } from "./alerts";
import { alertRules, ALERT_KEYS, type AlertRules } from "@/lib/alerts";
import { ROLE_PERMISSIONS, STAFF_ACCESS, type StaffAccessKind } from "@/lib/staff-permissions";
import { requirePermissionModules, setStaffPermissions, toFlags, toPermissions } from "./shop-staff";
import { canManage, isOwner, requireBilling } from "./staff-access";
import { sendWelcome } from "./welcome";

/**
 * Counter billing (POS), merged from TENT.
 * - A shop's `mode` decides what it uses: ONLINE (orders only), BILLING (counter only, never listed) or BOTH.
 * - Owners and their cashiers bill from the shop's product list (PRODUCTS) or a menu (MENU, no stock counting).
 * - Bills are made on the device and may be made offline: each has a device `clientId`, and syncing the same bill
 *   twice returns the first copy. The server gives each bill a running number and takes stock off.
 * - Day close records the day's sales by payment mode, expenses and the cash counted in the drawer.
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });

/** YYYY-MM-DD in India time. */
export const istDate = (d: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
export const istDaysAgo = (n: number) => istDate(new Date(Date.now() - n * 86_400_000));

/** The shop this user bills for: a cashier's shop, or the owner's active shop. Billing must be switched on. */
export async function billingShopFor(user: SessionUser) {
  let shop;
  if (user.role === "CASHIER") {
    if (!user.cashierShopId) throw forbidden();
    shop = await db.shop.findFirst({ where: { id: user.cashierShopId, deletedAt: null }, include: { address: true } });
    if (!shop) throw notFound("Shop");
  } else if (user.role === "SHOP_OWNER") {
    shop = (await activeShopFor(user)).shop;
  } else throw forbidden();
  if (shop.mode === "ONLINE") throw forbidden("Billing isn't switched on for this shop. Ask your dealer or the admin to turn it on.");
  return shop;
}

const requireOwner = (user: SessionUser) => {
  if (user.role !== "SHOP_OWNER") throw forbidden("Only the shop owner can do this");
};

// ───────────────────────────── Catalogue & context ─────────────────────────────

export type CatalogSource = "inv" | "menu" | "stock";

/**
 * What the shop bills from:
 * - online + billing shops: the shared online product list (stock shared with online orders);
 * - billing-only restaurants: their menu; billing-only kiranas: their own inventory items that have a price.
 */
export type LooseUnit = "kg" | "g" | "l" | "ml";
const looseUnit = (u: string): LooseUnit | null => (["kg", "g", "l", "ml"].includes(u) ? (u as LooseUnit) : null);

export async function billingCatalog(shop: { id: string; mode: string; billingStyle: string }, branchId: string | null = null) {
  if (shop.mode === "BILLING" && shop.billingStyle === "MENU") {
    const [menu, ready] = await Promise.all([
      db.menuItem.findMany({ where: { shopId: shop.id, deletedAt: null, available: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }] }),
      // Ready items held in this outlet's stock (e.g. sent by the central kitchen): sold from stock, with the quantity left.
      db.stockItem.findMany({
        where: { shopId: shop.id, branchId, deletedAt: null, kind: "MENU", sellPrice: { not: null } },
        include: { category: { select: { name: true } } },
        orderBy: { name: "asc" },
      }),
    ]);
    const fromStock = ready.map((i) => ({
      id: i.id,
      source: "stock" as CatalogSource,
      name: i.name,
      variant: null as string | null,
      unit: "",
      category: i.category.name,
      categoryOrder: 0,
      price: i.sellPrice!,
      mrp: i.sellPrice!,
      stock: i.quantity,
      trackStock: true,
      image: null as string | null,
      barcode: null as string | null,
      sku: null as string | null,
      measure: looseUnit(i.unit),
    }));
    // A ready item replaces a menu item of the same name, so it isn't listed twice.
    const taken = new Set(fromStock.map((i) => i.name.toLowerCase()));
    const own = menu.filter((m) => !taken.has(m.name.toLowerCase())).map((m) => ({
      id: m.id,
      source: "menu" as CatalogSource,
      name: m.name,
      variant: null as string | null,
      unit: "",
      category: m.category,
      categoryOrder: 0,
      price: m.price,
      mrp: m.price,
      stock: 0,
      trackStock: false,
      image: null as string | null,
      barcode: null as string | null,
      sku: null as string | null,
      measure: null as LooseUnit | null,
    }));
    // Stable sort: menu items keep their own order within a category; ready items follow.
    return [...own, ...fromStock].sort((a, b) => a.category.localeCompare(b.category));
  }
  if (shop.mode === "BILLING") {
    const stock = await db.stockItem.findMany({
      where: { shopId: shop.id, branchId, deletedAt: null, sellPrice: { not: null } },
      include: { category: { select: { name: true, sortOrder: true } } },
    });
    return stock
      .map((i) => ({
        id: i.id,
        source: "stock" as CatalogSource,
        name: i.name,
        variant: null as string | null,
        unit: `per ${i.unit}`,
        category: i.category.name,
        categoryOrder: i.category.sortOrder,
        price: i.sellPrice!,
        mrp: i.sellPrice!,
        stock: i.quantity,
        trackStock: true,
        image: null as string | null,
        barcode: null as string | null,
        sku: null as string | null,
        /** Sold loose by weight or volume: the bill asks how much. */
        measure: looseUnit(i.unit),
      }))
      .sort((a, b) => a.categoryOrder - b.categoryOrder || a.name.localeCompare(b.name));
  }
  const shopId = shop.id;
  const items = await db.shopInventory.findMany({
    where: { shopId, deletedAt: null },
    include: {
      product: { include: { category: { select: { name: true, sortOrder: true } }, images: { orderBy: { sortOrder: "asc" }, take: 1 } } },
      variant: { select: { name: true } },
    },
  });
  return items
    .map((i) => ({
      id: i.id,
      source: "inv" as CatalogSource,
      name: i.product.name,
      variant: i.variant?.name ?? null,
      unit: unitLabel(i.product.unit, i.product.unitValue),
      category: i.product.category.name,
      categoryOrder: i.product.category.sortOrder,
      price: i.sellingPrice,
      mrp: i.mrp,
      stock: i.stock,
      trackStock: i.trackStock,
      image: i.product.images[0]?.url ?? null,
      barcode: i.product.barcode,
      sku: i.shopSku ?? i.product.sku,
      measure: null as LooseUnit | null,
    }))
    .sort((a, b) => a.categoryOrder - b.categoryOrder || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

export async function billingContext(user: SessionUser) {
  const { shop, branch, branches } = await billingScope(user);
  const today = istDate();
  const [catalog, lastToken, khata, shift] = await Promise.all([
    billingCatalog(shop, branch.id),
    db.bill.aggregate({ where: { shopId: shop.id, branchId: branch.id, businessDate: today }, _max: { token: true } }),
    khataCustomers(shop.id),
    shop.cashShifts ? db.cashShift.findFirst({ where: { shopId: shop.id, branchId: branch.id, staffId: user.id, closedAt: null }, select: { id: true, openedAt: true } }) : null,
  ]);
  const a = shop.address;
  return {
    shop: {
      id: shop.id,
      name: shop.name,
      phone: branch.phone || shop.contactPhone,
      gstin: shop.gstNumber,
      nonGst: shop.nonGst,
      address: branch.address || (a ? [a.line1, a.line2, `${a.city} ${a.pincode}`].filter(Boolean).join(", ") : ""),
      style: shop.billingStyle,
      tokensEnabled: shop.tokensEnabled,
      footer: shop.receiptFooter,
      mode: shop.mode,
      /** Pay-by-QR at checkout (null: not set up). */
      upiId: shop.billUpiId,
      logoUrl: shop.logoUrl,
      /** Owner approval for big discounts and lowered table bills. */
      controls: { on: shop.billControls, limitBps: shop.discountLimitBps },
    },
    /** Shown when the shop has more than one branch; bills, stock and tokens are per branch. */
    branch: { id: branch.id, name: branch.name, multi: branches.length > 1 },
    cashier: { id: user.id, name: user.name ?? "Cashier", isOwner: user.role === "SHOP_OWNER" },
    /** Cash shifts on: staff open one before billing (the owner may). null: not used here. */
    shift: shop.cashShifts ? { needed: !isOwner(user), openedAt: shift?.openedAt.toISOString() ?? null } : null,
    today,
    lastToken: lastToken._max.token ?? 0,
    catalog,
    /** Khata customers with what they owe (cached on the device for bills made offline). */
    khata: khata.map((c) => ({ id: c.id, name: c.name, phone: c.phone, balance: c.balance, creditLimit: c.creditLimit })),
    serverTime: new Date().toISOString(),
  };
}

// ───────────────────────────── Bills ─────────────────────────────

const PAYMENTS = ["CASH", "UPI", "CARD", "OTHER"] as const;
/** A bill can also go on the customer's khata. */
const BILL_PAYMENTS = [...PAYMENTS, "CREDIT"] as const;
export const PAYMENT_LABEL: Record<(typeof BILL_PAYMENTS)[number], string> = { CASH: "Cash", UPI: "UPI", CARD: "Card", OTHER: "Other", CREDIT: "Khata (credit)" };

export const zBill = z.object({
  clientId: z.string().min(8).max(64),
  /** Branch the bill was made at (sent by the device, so offline bills land where they were made). */
  branchId: z.string().max(40).nullable().optional(),
  billedAt: z.coerce.date(),
  token: z.number().int().min(1).max(100_000).nullable().optional(),
  items: z
    .array(
      z.object({
        inventoryId: z.string().max(40).nullable().optional(),
        menuItemId: z.string().max(40).nullable().optional(),
        stockItemId: z.string().max(40).nullable().optional(),
        name: z.string().trim().min(1).max(120),
        variant: z.string().trim().max(60).nullable().optional(),
        quantity: z.number().positive().max(100_000),
        unitPrice: z.number().int().min(0).max(MAX_ITEM_PRICE, "An item's price can't be more than ₹1,00,000"),
      }),
    )
    .min(1)
    .max(300),
  discount: z.number().int().min(0).max(100_000_000).default(0),
  paymentMode: z.enum(BILL_PAYMENTS),
  cashReceived: z.number().int().min(0).max(100_000_000).nullable().optional(),
  customerName: z.string().trim().max(80).nullable().optional(),
  customerPhone: z.string().trim().max(15).nullable().optional(),
  /** Required when paymentMode is CREDIT. */
  khata: zBillKhata.nullable().optional(),
  /** Billing a table's running order (Table management): the order closes when this bill is saved. */
  tableOrderId: z.string().max(40).nullable().optional(),
  /** It was on hold: the hold closes with this bill, and can't be billed again. */
  holdId: z.string().max(40).nullable().optional(),
  /** Why there's a discount, or why a table's bill is below its order. */
  adjustReason: z.string().trim().max(200).nullable().optional(),
  /** The owner's approval for it (see bill-control.ts). */
  approvalId: z.string().max(40).nullable().optional(),
  /** Made without internet, so nobody could be asked. Not sent by older app versions. */
  offline: z.boolean().optional(),
}).refine((b) => b.paymentMode !== "CREDIT" || !!b.khata, { message: "Choose the customer for a khata bill", path: ["khata"] })
  .refine((b) => b.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0) <= MAX_BILL_TOTAL, { message: "The bill amount is too large. Check the prices and quantities" });
export type BillInput = z.infer<typeof zBill>;
export const zBillSync = z.object({ bills: z.array(zBill).min(1).max(200) });

/** Save bills made on the device (idempotent by clientId). Returns the server number for each. */
export async function syncBills(user: SessionUser, bills: BillInput[]) {
  requireBilling(user);
  const scope = await billingScope(user);
  /** Outlets and days with something the shop may want an alert about. */
  const look = new Map<string | null, Set<string>>();
  try {
    return await saveBills(user, bills, scope, (br, day) => look.set(br, (look.get(br) ?? new Set()).add(day)));
  } finally {
    // Also when a later bill in the batch was refused: the ones before it are saved.
    for (const [br, days] of look) await raiseAlerts(scope.shop.id, br, [...days]);
  }
}

async function saveBills(user: SessionUser, bills: BillInput[], { shop, branch, branches }: Awaited<ReturnType<typeof billingScope>>, lookAt: (branchId: string | null, day: string) => void) {
  const out: { clientId: string; id: string; number: number; duplicate: boolean }[] = [];
  // A bill keeps the branch it was made at; an unknown or closed branch, or no branch sent (older app), means the current one.
  const branchOfBill = (b: BillInput) => (b.branchId !== undefined && branches.some((x) => x.id === b.branchId) ? b.branchId : branch.id);
  // Only the shop's own items can be linked (ids from another shop are dropped; the line still counts as sold).
  const idsOf = (k: "inventoryId" | "menuItemId" | "stockItemId") => [...new Set(bills.flatMap((b) => b.items.map((i) => i[k]).filter((x): x is string => !!x)))];
  const [invRows, menuRows, stockRows] = await Promise.all([
    db.shopInventory.findMany({ where: { shopId: shop.id, id: { in: idsOf("inventoryId") } }, select: { id: true } }),
    db.menuItem.findMany({ where: { shopId: shop.id, id: { in: idsOf("menuItemId") } }, select: { id: true } }),
    db.stockItem.findMany({ where: { shopId: shop.id, id: { in: idsOf("stockItemId") } }, select: { id: true, branchId: true } }),
  ]);
  const ownIds = new Set(invRows.map((i) => i.id));
  const ownMenu = new Set(menuRows.map((i) => i.id));
  const stockBranch = new Map(stockRows.map((i) => [i.id, i.branchId]));
  for (const b of bills) {
    const existing = await db.bill.findUnique({ where: { shopId_clientId: { shopId: shop.id, clientId: b.clientId } }, select: { id: true, number: true } });
    if (existing) {
      out.push({ clientId: b.clientId, ...existing, duplicate: true });
      continue;
    }
    const billBranch = branchOfBill(b);
    const lines = b.items.map((i) => ({
      inventoryId: i.inventoryId && ownIds.has(i.inventoryId) ? i.inventoryId : null,
      menuItemId: i.menuItemId && ownMenu.has(i.menuItemId) ? i.menuItemId : null,
      // Stock comes off the branch's own items only.
      stockItemId: i.stockItemId && stockBranch.has(i.stockItemId) && stockBranch.get(i.stockItemId) === billBranch ? i.stockItemId : null,
      name: i.name,
      variant: i.variant || null,
      quantity: Math.round(i.quantity * 1000) / 1000,
      unitPrice: i.unitPrice,
      lineTotal: Math.round(i.unitPrice * i.quantity),
    }));
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    if (b.discount > subtotal) throw badRequest("Discount can't be more than the bill amount");
    // A device clock far ahead can't push a bill into the future.
    const billedAt = b.billedAt.getTime() > Date.now() + 5 * 60_000 ? new Date() : b.billedAt;
    const table = b.tableOrderId ? await tableForBill(shop.id, b.tableOrderId) : null;
    if (table?.billedBy) {
      // The same table billed on two devices: the second bill isn't a sale. It stays on that device until someone removes it.
      await recordBillEvents(db, user, [
        { shopId: shop.id, branchId: billBranch, type: "TABLE_DUPLICATE", tableOrderId: table.id, billId: table.billedBy.id, billNumber: table.billedBy.number, amount: subtotal - b.discount, flagged: true, clientRef: `dup-${b.clientId}`, details: { table: table.tableName, lines } },
      ]);
      throw conflict(alreadyBilled(table.tableName, table.billedBy.number));
    }
    const hold = b.holdId ? await holdForBill(shop.id, b.holdId) : null;
    if (hold?.billedBy) {
      await recordBillEvents(db, user, [
        { shopId: shop.id, branchId: billBranch, type: "HOLD_DUPLICATE", billId: hold.billedBy.id, billNumber: hold.billedBy.number, amount: subtotal - b.discount, flagged: true, clientRef: `dup-${b.clientId}`, details: { hold: hold.code, name: hold.name, lines } },
      ]);
      throw conflict(alreadyBilled(`${hold.code} ${hold.name}`, hold.billedBy.number));
    }
    const check = await checkBill(user, shop, b, lines, subtotal, table);
    const lowered = hold && !hold.tableOrderId ? removedFromOrder(hold.lines, lines) : [];
    // Khata bills: find (or add) the customer first, so a new customer made offline is created once.
    const khata = b.paymentMode === "CREDIT" && b.khata ? b.khata : null;
    const kCustomer = khata ? await resolveBillCustomer(shop.id, khata) : null;
    try {
      const saved = await db.$transaction(async (tx) => {
        // A bill made online belongs to the shift open now; the device's clock only matters for one made without internet.
        const shift = await shiftAt(tx, { shopId: shop.id, branchId: billBranch, staffId: user.id, at: b.offline === false ? undefined : billedAt });
        const unshifted = shop.cashShifts && !shift && !isOwner(user);
        if (unshifted && b.offline === false) throw conflict(NO_SHIFT);
        const seq = await tx.shop.update({ where: { id: shop.id }, data: { billSeq: { increment: 1 } }, select: { billSeq: true } });
        const bill = await tx.bill.create({
          data: {
            shopId: shop.id,
            branchId: billBranch,
            number: seq.billSeq,
            clientId: b.clientId,
            token: shop.tokensEnabled ? (b.token ?? null) : null,
            businessDate: istDate(billedAt),
            itemCount: lines.reduce((s, l) => s + l.quantity, 0),
            subtotal,
            discount: b.discount,
            total: subtotal - b.discount,
            paymentMode: b.paymentMode,
            cashReceived: b.paymentMode === "CASH" ? (b.cashReceived ?? null) : null,
            khataCustomerId: kCustomer?.id ?? null,
            customerName: kCustomer?.name ?? (b.customerName || null),
            customerPhone: kCustomer ? kCustomer.phone : b.customerPhone || null,
            cashierId: user.id,
            cashierName: user.name,
            billedAt,
            adjustReason: check.reason,
            orderTotal: table?.total ?? null,
            madeOffline: b.offline ?? null,
            shiftId: shift?.id ?? null,
            syncedAt: new Date(), // after any wait for the shift, so it reads as late if the shift was counted meanwhile
            items: { create: lines },
          },
          select: { id: true, number: true, total: true, businessDate: true },
        });
        if (khata && kCustomer) {
          await postBillToKhata(tx, { shopId: shop.id, branchId: billBranch, customerId: kCustomer.id, bill, businessDate: bill.businessDate, paidNow: khata.paidNow, paidMode: khata.paidMode, user, shiftId: shift?.id ?? null });
        }
        // A table's order billed at the counter: close it (and its kitchen tickets).
        if (table) await closeTableOrder(tx, table, bill.id, shop.tableFreeOnBill);
        // A bill made at the counter (e.g. takeaway): the kitchen gets its items now. One synced long after isn't cooked again.
        else if (shop.kotOnBill && shop.moduleKitchen && !hold?.tableOrderId && billedAt.getTime() > Date.now() - 60 * 60_000) {
          await sendBillToKitchen(tx, user, { shopId: shop.id, branchId: billBranch, bill, token: shop.tokensEnabled ? (b.token ?? null) : null, lines });
        }
        if (hold && !hold.tableOrderId) {
          const closed = await tx.heldBill.updateMany({ where: { id: hold.id, billId: hold.billId }, data: { status: "BILLED", billId: bill.id, closedAt: new Date(), version: { increment: 1 } } });
          if (closed.count !== 1) throw conflict(`${hold.code} ${hold.name} was just billed on another device`);
          if (lowered.length) await recordBillEvents(tx, user, [heldLower({ ...hold, shopId: shop.id, branchId: billBranch }, lowered, { id: bill.id, number: bill.number })]);
        }
        const noted = unshifted ? [...check.events, { type: "NO_SHIFT" as const, amount: bill.total, flagged: true, details: { offline: b.offline ?? null } }] : check.events;
        if (noted.length || lowered.length) lookAt(billBranch, bill.businessDate);
        await recordBillEvents(tx, user, noted.map((e) => ({ ...e, shopId: shop.id, branchId: billBranch, billId: bill.id, billNumber: bill.number, tableOrderId: table?.id ?? null, occurredAt: billedAt })));
        if (check.approvalId) {
          const used = await tx.billRequest.updateMany({ where: { id: check.approvalId, usedAt: null }, data: { usedAt: new Date(), billId: bill.id } });
          if (used.count !== 1) throw conflict("That approval was already used. Ask again.");
        }
        // Take sold units off stock (never below zero). Menu items don't track stock.
        for (const l of lines) {
          if (l.stockItemId) {
            // Billing-only kiranas: exact quantities (0.5 kg too), with a history entry.
            const rows = await tx.$queryRaw<{ quantity: number }[]>`UPDATE "StockItem" SET "quantity" = GREATEST(ROUND(("quantity" - ${l.quantity})::numeric, 3), 0), "updatedAt" = NOW() WHERE "id" = ${l.stockItemId} RETURNING "quantity"`;
            if (rows[0]) {
              await tx.stockMovement.create({
                data: { itemId: l.stockItemId, type: "SALE", quantity: -l.quantity, balance: Number(rows[0].quantity), billId: bill.id, note: `Bill ${bill.number}`, createdById: user.id },
              });
            }
            continue;
          }
          if (!l.inventoryId) continue;
          const units = Math.round(l.quantity);
          if (units <= 0) continue;
          await tx.$executeRaw`UPDATE "ShopInventory" SET "stock" = GREATEST("stock" - ${units}, 0), "updatedAt" = NOW() WHERE "id" = ${l.inventoryId} AND "trackStock" = true`;
        }
        return { id: bill.id, number: bill.number };
      });
      out.push({ clientId: b.clientId, ...saved, duplicate: false });
    } catch (e) {
      // The same bill arriving twice at once: return the copy that won.
      if (e && typeof e === "object" && "code" in e && e.code === "P2002") {
        const again = await db.bill.findUnique({ where: { shopId_clientId: { shopId: shop.id, clientId: b.clientId } }, select: { id: true, number: true } });
        if (again) {
          out.push({ clientId: b.clientId, ...again, duplicate: true });
          continue;
        }
      }
      throw e;
    }
  }
  // The device learns here when the owner switches bill checks on or changes the limit.
  return { saved: out, controls: { on: shop.billControls, limitBps: shop.discountLimitBps } };
}

/** One kitchen ticket with everything on a counter bill, on an order that is already billed. */
async function sendBillToKitchen(
  tx: Prisma.TransactionClient,
  user: SessionUser,
  b: { shopId: string; branchId: string | null; bill: { id: string; number: number }; token: number | null; lines: { menuItemId: string | null; stockItemId: string | null; inventoryId: string | null; name: string; variant: string | null; quantity: number; unitPrice: number }[] },
) {
  const tableName = b.token ? `Takeaway #${b.token}` : `Takeaway bill ${b.bill.number}`;
  const base = { shopId: b.shopId, branchId: b.branchId, tableName };
  const order = await tx.tableOrder.create({ data: { ...base, status: "BILLED", billId: b.bill.id, closedAt: new Date(), openedById: user.id, counterBill: true } });
  const branchKey = b.branchId ?? "";
  const today = istDate();
  const number = await nextKotNumber(tx, b.shopId, branchKey, today);
  const kot = await tx.kot.create({ data: { ...base, branchKey, businessDate: today, number, orderId: order.id, sentById: user.id, sentByName: user.name ?? null } });
  await tx.tableOrderItem.createMany({
    data: b.lines.map((l) => ({
      orderId: order.id,
      kotId: kot.id,
      source: l.menuItemId ? "menu" : l.stockItemId ? "stock" : l.inventoryId ? "inv" : null,
      refId: l.menuItemId ?? l.stockItemId ?? l.inventoryId,
      name: l.name,
      variant: l.variant,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      addedById: user.id,
      addedByName: user.name ?? null,
    })),
  });
}

const alreadyBilled = (tableName: string, number: number) => `${tableName} is already billed (bill no. ${number}). Remove this one so it isn't counted twice`;

/** The table's order a bill is for, with what it came to, and the live bill it already has (if any). */
async function tableForBill(shopId: string, orderId: string) {
  const o = await db.tableOrder.findFirst({ where: { id: orderId, shopId }, include: { items: { where: { cancelled: false } } } });
  if (!o) return null;
  // Billed before, but that bill was cancelled: the table can be billed again.
  const billedBy = o.billId ? await db.bill.findFirst({ where: { id: o.billId, status: "PAID" }, select: { id: true, number: true } }) : null;
  return {
    id: o.id,
    tableName: o.tableName,
    status: o.status,
    billId: o.billId,
    billedBy,
    items: o.items,
    total: o.items.reduce((s, i) => s + Math.round(i.quantity * i.unitPrice), 0),
  };
}
type TableForBill = NonNullable<Awaited<ReturnType<typeof tableForBill>>>;

/** The hold a bill came from, and the live bill it already has (if any). */
async function holdForBill(shopId: string, id: string) {
  const h = await db.heldBill.findFirst({ where: { id, shopId } });
  if (!h) return null;
  const billedBy = h.billId ? await db.bill.findFirst({ where: { id: h.billId, status: "PAID" }, select: { id: true, number: true } }) : null;
  return { id: h.id, code: holdCode(h.number), name: h.name, tableOrderId: h.tableOrderId, billId: h.billId, billedBy, lines: h.lines as HoldLine[] };
}

/** Items taken off a bill that had been on hold, for the owner to see. */
export const heldLower = (h: { shopId: string; branchId: string | null; code: string; name: string }, removed: ReturnType<typeof removedFromOrder>, bill: { id: string; number: number } | null): BillEventInput => ({
  shopId: h.shopId,
  branchId: h.branchId,
  type: "HELD_LOWER",
  billId: bill?.id ?? null,
  billNumber: bill?.number ?? null,
  amount: removed.reduce((s, r) => s + r.amount, 0),
  details: { hold: h.code, name: h.name, removed },
});

async function closeTableOrder(tx: Prisma.TransactionClient, table: TableForBill, billId: string, freeTable: boolean) {
  // Matching on the bill it had before means only one of two devices billing at the same moment gets through.
  const closed = await tx.tableOrder.updateMany({ where: { id: table.id, status: table.status, billId: table.billId }, data: { status: "BILLED", billId, closedAt: new Date() } });
  if (closed.count !== 1) throw conflict(`${table.tableName} was just billed or changed on another device`);
  await tx.kot.updateMany({ where: { orderId: table.id, status: { in: ["NEW", "PREPARING", "READY"] } }, data: { status: "SERVED", servedAt: new Date() } });
  await tx.heldBill.updateMany({ where: { tableOrderId: table.id, status: { in: ["HELD", "OPEN"] } }, data: { status: "BILLED", billId, closedAt: new Date(), version: { increment: 1 } } });
  // Paying and leaving are two things: the shop decides whether the table waits for "Guests left".
  if (freeTable) await freeSeats(tx, table.id);
}

/**
 * The shop's rules for a bill that takes money off: what to record for the owner, and (bill checks on) whether it may
 * be saved at all. Bills made without internet, and bills from older app versions, are always saved and flagged:
 * the customer has already paid and left, and refusing would hide the sale.
 */
async function checkBill(
  user: SessionUser,
  shop: { id: string; billControls: boolean; discountLimitBps: number },
  b: BillInput,
  lines: { name: string; variant: string | null; quantity: number; unitPrice: number }[],
  subtotal: number,
  table: TableForBill | null,
) {
  const owner = user.role === "SHOP_OWNER";
  const over = overDiscountLimit(subtotal, b.discount, shop.discountLimitBps);
  const removed = table ? removedFromOrder(table.items, lines) : [];
  const enforce = shop.billControls && b.offline === false;
  const approval = b.approvalId
    ? await db.billRequest.findFirst({ where: { id: b.approvalId, shopId: shop.id, billClientId: b.clientId, status: "APPROVED", usedAt: null, kind: { in: ["DISCOUNT", "TABLE_LOWER"] } } })
    : null;
  // The approval is for this exact bill: same items, same total.
  // …and the order hasn't grown since (a waiter adding items the bill leaves out).
  const off = b.discount + removed.reduce((s, r) => s + r.amount, 0);
  const fits = !!approval && off <= approval.amount && approval.proposedTotal === subtotal - b.discount && (approval.details as { fingerprint?: string }).fingerprint === billFingerprint(lines);
  const reason = b.adjustReason || (fits ? approval.reason : null) || null;
  if (enforce && (b.discount > 0 || removed.length) && !reason) throw badRequest("Give a reason for the discount or the items taken off");
  if (enforce && !owner && (over || removed.length) && !fits) throw conflict(removed.length ? "This table's bill is below its order. It needs approval" : "This discount needs approval");
  const common = { reason, requestId: fits ? approval.id : null };
  const decided = { approvedBy: fits ? approval.decidedByName : null, byOwner: owner, offline: b.offline ?? null };
  const events: Omit<BillEventInput, "shopId" | "branchId">[] = [];
  if (b.discount > 0) {
    events.push({ ...common, type: "DISCOUNT", amount: b.discount, flagged: over && !owner && !fits, details: { ...decided, subtotal, limitBps: shop.discountLimitBps, over } });
  }
  if (table && removed.length) {
    events.push({ ...common, type: "TABLE_LOWER", amount: removed.reduce((s, r) => s + r.amount, 0), flagged: !owner && !fits, details: { ...decided, table: table.tableName, orderTotal: table.total, removed } });
  }
  if (table?.status === "CANCELLED") events.push({ ...common, type: "TABLE_CLOSED", amount: subtotal - b.discount, flagged: true, details: { table: table.tableName } });
  return { events, reason, approvalId: fits ? approval.id : null };
}

export async function listBills(user: SessionUser, date: string) {
  const { shop, branchId } = await billingScope(user);
  if (!isDay(date)) throw badRequest("Invalid date");
  return db.bill.findMany({ where: { shopId: shop.id, branchId, businessDate: date }, include: { items: true, refunds: true, requests: { where: { status: "PENDING" } } }, orderBy: { number: "desc" }, take: 500 });
}

/** Owner cancels a bill (wrong entry): it no longer counts in sales, and stock goes back. */
export async function voidBill(user: SessionUser, billId: string, reason: string) {
  requireOwner(user);
  const shop = await billingShopFor(user);
  const bill = await db.bill.findFirst({ where: { id: billId, shopId: shop.id }, include: { items: true } });
  if (!bill) throw notFound("Bill");
  await db.$transaction((tx) => voidBillIn(tx, user, bill, reason));
  await raiseAlerts(shop.id, bill.branchId);
  return { ok: true };
}

type BillWithItems = Prisma.BillGetPayload<{ include: { items: true } }>;

/** Cancel a bill inside a transaction: the owner directly, or by approving someone's request. */
export async function voidBillIn(tx: Prisma.TransactionClient, user: SessionUser, bill: BillWithItems, reason: string, request?: { id: string; requestedById: string; requestedByName: string | null }) {
  // One change to a bill at a time (a refund and a cancel can't both go through).
  await tx.$queryRaw`SELECT 1 FROM "Bill" WHERE "id" = ${bill.id} FOR UPDATE`;
  if (await tx.billRefund.count({ where: { billId: bill.id } })) throw conflict("Part of this bill was already refunded. Refund the rest instead of cancelling it.");
  const r = await tx.bill.updateMany({
    where: { id: bill.id, status: "PAID" },
    data: { status: "VOID", voidedAt: new Date(), voidReason: reason, voidedById: user.id },
  });
  if (r.count !== 1) throw conflict("This bill is already cancelled");
  // Its kitchen ticket, if the food isn't ready yet.
  await tx.kot.updateMany({ where: { order: { billId: bill.id, counterBill: true }, status: { in: ["NEW", "PREPARING"] } }, data: { status: "CANCELLED" } });
  await cashBackForCancel(tx, bill, request ? { id: request.requestedById, name: request.requestedByName } : { id: user.id, name: user.name });
  if (bill.khataCustomerId) await reverseBillOnKhata(tx, bill.id);
  for (const l of bill.items) {
    if (l.stockItemId) {
      const rows = await tx.$queryRaw<{ quantity: number }[]>`UPDATE "StockItem" SET "quantity" = ROUND(("quantity" + ${l.quantity})::numeric, 3), "updatedAt" = NOW() WHERE "id" = ${l.stockItemId} RETURNING "quantity"`;
      if (rows[0]) {
        await tx.stockMovement.create({
          data: { itemId: l.stockItemId, type: "RETURN", quantity: l.quantity, balance: Number(rows[0].quantity), billId: bill.id, note: `Bill ${bill.number} cancelled`, createdById: user.id },
        });
      }
      continue;
    }
    const units = Math.round(l.quantity);
    if (!l.inventoryId || units <= 0) continue;
    await tx.$executeRaw`UPDATE "ShopInventory" SET "stock" = "stock" + ${units}, "updatedAt" = NOW() WHERE "id" = ${l.inventoryId} AND "trackStock" = true`;
  }
  await recordBillEvents(tx, user, [
    { shopId: bill.shopId, branchId: bill.branchId, type: "BILL_CANCELLED", billId: bill.id, billNumber: bill.number, requestId: request?.id ?? null, amount: bill.total, reason, details: { askedBy: request?.requestedByName ?? null, byOwner: isOwner(user), cashier: bill.cashierName } },
  ]);
  await audit(actorOf(user), "bill.void", "Bill", bill.id, { before: { status: "PAID", total: bill.total }, after: { number: bill.number, reason, requestId: request?.id } }, tx);
}

/** Money given back on a day (or range), and the part taken out of the cash drawer. Khata corrections move no money. */
export async function refundsOn(shopId: string, dates: string | { gte: string; lte: string }, branchId?: string | null) {
  const rows = await db.billRefund.groupBy({ by: ["paymentMode"], where: { shopId, ...(branchId === undefined ? {} : { branchId }), businessDate: dates }, _sum: { amount: true } });
  return { total: rows.reduce((s, r) => s + (r._sum.amount ?? 0), 0), cash: rows.find((r) => r.paymentMode === "CASH")?._sum.amount ?? 0 };
}

// ───────────────────────────── Day summary & close ─────────────────────────────

/** One day at one branch (branchId null = main branch), or at all branches together (branchId undefined). */
export async function daySummary(shopId: string, date: string, branchId?: string | null) {
  if (!isDay(date)) throw badRequest("Invalid date");
  const br = branchId === undefined ? {} : { branchId };
  const [byMode, voided, expenses, cashExpenses, closed, items, collected, refunds] = await Promise.all([
    db.bill.groupBy({ by: ["paymentMode"], where: { shopId, ...br, businessDate: date, status: "PAID" }, _sum: { total: true, discount: true }, _count: true }),
    db.bill.count({ where: { shopId, ...br, businessDate: date, status: "VOID" } }),
    db.shopExpense.aggregate({ where: { shopId, ...br, date, deletedAt: null }, _sum: { amount: true } }),
    db.shopExpense.aggregate({ where: { shopId, ...br, date, deletedAt: null, paymentMode: "CASH" }, _sum: { amount: true } }),
    branchId === undefined ? null : db.dayClose.findUnique({ where: { shopId_branchKey_businessDate: { shopId, branchKey: branchId ?? "", businessDate: date } } }),
    db.billItem.groupBy({
      by: ["name"],
      where: { bill: { shopId, ...br, businessDate: date, status: "PAID" } },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { lineTotal: "desc" } },
      take: 10,
    }),
    khataCollected(shopId, date, branchId),
    refundsOn(shopId, date, branchId),
  ]);
  const mode = (m: BillPayment) => byMode.find((x) => x.paymentMode === m)?._sum.total ?? 0;
  const sales = byMode.reduce((s, x) => s + (x._sum.total ?? 0), 0);
  const exp = expenses._sum.amount ?? 0;
  const cashExp = cashExpenses._sum.amount ?? 0;
  return {
    date,
    billCount: byMode.reduce((s, x) => s + x._count, 0),
    voidedCount: voided,
    sales,
    discount: byMode.reduce((s, x) => s + (x._sum.discount ?? 0), 0),
    cash: mode("CASH"),
    upi: mode("UPI"),
    card: mode("CARD"),
    other: mode("OTHER"),
    /** Sold on khata (counted in sales, not yet received). */
    credit: mode("CREDIT"),
    /** Khata payments received this day, and the cash part of them (in the drawer). */
    collected: collected.total,
    collectedCash: collected.cash,
    expenses: exp,
    cashExpenses: cashExp,
    /** Given back this day (for bills of any day), and the cash part of it (out of the drawer). `sales` stays as billed. */
    refunds: refunds.total,
    cashRefunds: refunds.cash,
    expectedCash: mode("CASH") + collected.cash - cashExp - refunds.cash,
    profit: sales - refunds.total - exp,
    topItems: items.map((i) => ({ name: i.name, quantity: i._sum.quantity ?? 0, amount: i._sum.lineTotal ?? 0 })),
    closed,
  };
}

export const zCloseDay = z.object({
  date: z.string().refine(isDay),
  countedCash: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

/** Close (or re-close) a day: freezes the totals as they are now, with the cash counted in the drawer. */
export async function closeDay(user: SessionUser, input: z.infer<typeof zCloseDay>) {
  const { shop, branch, branchId } = await billingScope(user);
  // With shifts, a cashier counts their own drawer; the day is closed by someone who checks them.
  if (shop.cashShifts && !canManage(user)) throw forbidden("A manager or the owner closes the day. Close your own shift instead.");
  if (input.date > istDate()) throw badRequest("You can't close a future day");
  const s = await daySummary(shop.id, input.date, branchId);
  // With shifts, every drawer was counted already: the day takes over how they came out instead of another count.
  const drawers = shop.cashShifts ? await shiftsOfDay(shop.id, branchId, input.date) : null;
  if (drawers?.open.length) throw conflict(`Close ${drawers.open.join(" and ")}'s shift first`);
  const countedCash = drawers ? (drawers.counted ? s.expectedCash + drawers.difference : null) : (input.countedCash ?? null);
  const data = {
    billCount: s.billCount,
    sales: s.sales,
    cash: s.cash,
    upi: s.upi,
    card: s.card,
    other: s.other,
    credit: s.credit,
    collected: s.collected,
    collectedCash: s.collectedCash,
    expenses: s.expenses,
    cashExpenses: s.cashExpenses,
    refunds: s.refunds,
    cashRefunds: s.cashRefunds,
    expectedCash: s.expectedCash,
    countedCash,
    note: input.note || null,
    closedById: user.id,
    closedAt: new Date(),
  };
  const key = { shopId_branchKey_businessDate: { shopId: shop.id, branchKey: branchId ?? "", businessDate: input.date } };
  const row = await db.$transaction(async (tx) => {
    const before = await tx.dayClose.findUnique({ where: key });
    // Counting again and changing the figure is recorded with both amounts.
    if (before && before.countedCash !== data.countedCash) {
      const diff = (c: number | null, e: number) => (c == null ? null : c - e);
      await recordBillEvents(tx, user, [
        { shopId: shop.id, branchId, type: "DAY_RECLOSED", reason: data.note, flagged: user.role !== "SHOP_OWNER", details: { date: input.date, before: { counted: before.countedCash, difference: diff(before.countedCash, before.expectedCash) }, after: { counted: data.countedCash, difference: diff(data.countedCash, data.expectedCash) } } },
      ]);
    }
    return tx.dayClose.upsert({ where: key, create: { shopId: shop.id, branchKey: branchId ?? "", businessDate: input.date, ...data }, update: data });
  });
  await audit(actorOf(user), "billing.close_day", "Shop", shop.id, { after: { date: input.date, branch: branch.name, sales: s.sales, countedCash } });
  return row;
}

// ───────────────────────────── Expenses ─────────────────────────────

export const EXPENSE_CATEGORIES = ["Stock purchase", "Rent", "Salary", "Electricity", "Gas", "Transport", "Repairs", "Packaging", "Other"] as const;

export const zExpense = z.object({
  date: z.string().refine(isDay, "Invalid date"),
  category: z.string().trim().min(2).max(40),
  amount: z.number().int().min(1).max(1_000_000_000),
  paymentMode: z.enum(PAYMENTS).default("CASH"),
  note: z.string().trim().max(200).nullable().optional(),
});

export async function addExpense(user: SessionUser, input: z.infer<typeof zExpense>) {
  const { shop, branchId } = await billingScope(user);
  requireModule(shop, "accounts");
  if (input.date > istDate()) throw badRequest("Expense date can't be in the future");
  const e = await db.$transaction(async (tx) => {
    // Only what's paid today comes out of the drawer now; an older expense is just being written down.
    const shiftId = input.paymentMode === "CASH" && input.date === istDate() ? await shiftForCash(tx, user, shop, branchId) : null;
    return tx.shopExpense.create({ data: { shopId: shop.id, branchId, ...input, note: input.note || null, createdById: user.id, shiftId } });
  });
  await audit(actorOf(user), "billing.expense_add", "ShopExpense", e.id, { after: input });
  return e;
}

export async function deleteExpense(user: SessionUser, id: string) {
  requireOwner(user);
  const shop = await billingShopFor(user);
  requireModule(shop, "accounts");
  const r = await db.shopExpense.updateMany({ where: { id, shopId: shop.id, deletedAt: null }, data: { deletedAt: new Date() } });
  if (r.count !== 1) throw notFound("Expense");
  await audit(actorOf(user), "billing.expense_delete", "ShopExpense", id);
  return { ok: true };
}

// ───────────────────────────── Reports ─────────────────────────────

/** Sales, expenses and profit for one branch (null = main), or the whole shop (branchId undefined). */
export async function billingReport(shopId: string, from: string, to: string, branchId?: string | null) {
  if (!isDay(from) || !isDay(to) || from > to) throw badRequest("Choose a valid date range");
  const range = { gte: from, lte: to };
  const br = branchId === undefined ? {} : { branchId };
  const [days, byMode, expenses, expByCat, items, bills, collected, refundDays] = await Promise.all([
    db.bill.groupBy({
      by: ["businessDate"],
      where: { shopId, ...br, businessDate: range, status: "PAID" },
      _sum: { total: true },
      _count: true,
      orderBy: { businessDate: "asc" },
    }),
    db.bill.groupBy({ by: ["paymentMode"], where: { shopId, ...br, businessDate: range, status: "PAID" }, _sum: { total: true }, _count: true }),
    db.shopExpense.groupBy({ by: ["date"], where: { shopId, ...br, date: range, deletedAt: null }, _sum: { amount: true } }),
    db.shopExpense.groupBy({
      by: ["category"],
      where: { shopId, ...br, date: range, deletedAt: null },
      _sum: { amount: true },
      orderBy: { _sum: { amount: "desc" } },
    }),
    db.billItem.groupBy({
      by: ["name"],
      where: { bill: { shopId, ...br, businessDate: range, status: "PAID" } },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { lineTotal: "desc" } },
      take: 20,
    }),
    db.bill.aggregate({ where: { shopId, ...br, businessDate: range, status: "PAID" }, _sum: { total: true, discount: true }, _count: true }),
    khataCollected(shopId, range, branchId),
    db.billRefund.groupBy({ by: ["businessDate"], where: { shopId, ...br, businessDate: range }, _sum: { amount: true } }),
  ]);
  const expByDay = new Map(expenses.map((e) => [e.date, e._sum.amount ?? 0]));
  const refByDay = new Map(refundDays.map((r) => [r.businessDate, r._sum.amount ?? 0]));
  const refunds = [...refByDay.values()].reduce((s, x) => s + x, 0);
  const allDays = [...new Set([...days.map((d) => d.businessDate), ...expenses.map((e) => e.date), ...refByDay.keys()])].sort();
  const sales = bills._sum.total ?? 0;
  const totalExpenses = expByCat.reduce((s, e) => s + (e._sum.amount ?? 0), 0);
  return {
    from,
    to,
    sales,
    billCount: bills._count,
    discount: bills._sum.discount ?? 0,
    avgBill: bills._count ? Math.round(sales / bills._count) : 0,
    expenses: totalExpenses,
    /** Given back to customers in the range (`sales` stays as billed; profit takes it off). */
    refunds,
    profit: sales - refunds - totalExpenses,
    /** Khata payments received in the range. */
    khataCollected: collected.total,
    byMode: BILL_PAYMENTS.filter((m) => m !== "CREDIT" || byMode.some((x) => x.paymentMode === m)).map((m) => ({
      mode: PAYMENT_LABEL[m],
      amount: byMode.find((x) => x.paymentMode === m)?._sum.total ?? 0,
      count: byMode.find((x) => x.paymentMode === m)?._count ?? 0,
    })),
    days: allDays.map((d) => {
      const s = days.find((x) => x.businessDate === d);
      const e = expByDay.get(d) ?? 0;
      const refund = refByDay.get(d) ?? 0;
      return { date: d, bills: s?._count ?? 0, sales: s?._sum.total ?? 0, refunds: refund, expenses: e, profit: (s?._sum.total ?? 0) - refund - e };
    }),
    expenseCategories: expByCat.map((e) => ({ category: e.category, amount: e._sum.amount ?? 0 })),
    topItems: items.map((i) => ({ name: i.name, quantity: i._sum.quantity ?? 0, amount: i._sum.lineTotal ?? 0 })),
  };
}

// ───────────────────────────── Settings & quick items ─────────────────────────────

export const zBillingSettings = z.object({
  billingStyle: z.enum(["PRODUCTS", "MENU"]).optional(),
  tokensEnabled: z.boolean().optional(),
  /** Counter bills go to the kitchen as a ticket. */
  kotOnBill: z.boolean().optional(),
  receiptFooter: z.string().trim().max(200).nullable().optional(),
  /** Bills without GST (Bill of Supply). */
  nonGst: z.boolean().optional(),
  /** UPI ID for the pay-by-QR screen at checkout; empty clears it. */
  billUpiId: z
    .string()
    .trim()
    .max(100)
    .transform((v) => v.replace(/\s+/g, "").toLowerCase())
    .refine((v) => v === "" || /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/.test(v), "Enter a UPI ID like shopname@okaxis")
    .nullable()
    .optional(),
  /** Shop logo, printed at the top of bills. Must be an image we uploaded. */
  logoUrl: z
    .string()
    .max(500)
    .refine((v) => /^https:\/\/res\.cloudinary\.com\//.test(v) || /^\/uploads\/shops\/[\w-]+\.\w+$/.test(v), "Upload the logo again")
    .nullable()
    .optional(),
  /** Bill checks: ask the owner before big discounts and lowered table bills. */
  billControls: z.boolean().optional(),
  discountLimitBps: z.number().int().min(0).max(10_000).optional(),
  /** The most a manager can approve off one bill (paise). */
  managerLimit: z.number().int().min(0).max(100_000_000).optional(),
  cashShifts: z.boolean().optional(),
  alertsOn: z.boolean().optional(),
  alertRules: z.object(Object.fromEntries(ALERT_KEYS.map((k) => [k, z.number().int().min(1).max(1_000_000_000).nullable()])) as Record<keyof AlertRules, z.ZodNullable<z.ZodNumber>>).optional(),
});
/** Settings that decide what staff may do: a change is also written to the shop's own record. */
const RULE_SETTINGS = ["billControls", "discountLimitBps", "managerLimit", "cashShifts", "alertsOn", "alertRules"] as const;

export async function updateBillingSettings(user: SessionUser, input: z.infer<typeof zBillingSettings>) {
  requireOwner(user);
  const shop = await billingShopFor(user);
  // Billing from a stock list needs Inventory; without it the shop bills from its menu.
  if (input.billingStyle === "PRODUCTS" && shop.mode === "BILLING" && shop.billingStyle !== "PRODUCTS") requireModule(shop, "inventory");
  await db.shop.update({
    where: { id: shop.id },
    data: {
      ...input,
      receiptFooter: input.receiptFooter === undefined ? undefined : input.receiptFooter || null,
      billUpiId: input.billUpiId === undefined ? undefined : input.billUpiId || null,
    },
  });
  const before = Object.fromEntries(Object.keys(input).map((k) => [k, shop[k as keyof typeof input]]));
  await audit(actorOf(user), "billing.settings", "Shop", shop.id, { before, after: input });
  const rules = (o: Record<string, unknown>) => Object.fromEntries(RULE_SETTINGS.filter((k) => input[k] !== undefined).map((k) => [k, k === "alertRules" ? alertRules(o[k]) : o[k]]));
  const [was, now] = [rules(before), rules(input)];
  if (JSON.stringify(was) !== JSON.stringify(now)) await recordBillEvents(db, user, [{ shopId: shop.id, branchId: null, type: "RULES_CHANGED", details: { was, now } }]);
  return { ok: true };
}

export const zQuickItem = z.object({
  name: z.string().trim().min(2).max(120),
  price: z.number().int().min(100).max(10_000_000),
  categoryId: z.string().optional().nullable(),
  stock: z.number().int().min(0).max(100_000).optional().nullable(),
});

/**
 * Add a menu item or product straight from billing (name + price). Menu items don't track stock.
 * The product is the shop's own, with a generated picture; it can be edited fully in Inventory later.
 */
export async function quickAddItem(user: SessionUser, input: z.infer<typeof zQuickItem>) {
  requireOwner(user);
  const shop = await billingShopFor(user);
  const menu = shop.billingStyle === "MENU";
  if (shop.mode === "BILLING") {
    if (!menu) throw badRequest("Add items in Inventory: create a category, then add the item with a selling price");
    const dup = await db.menuItem.findFirst({ where: { shopId: shop.id, deletedAt: null, name: { equals: input.name, mode: "insensitive" } } });
    if (dup) throw conflict(`“${dup.name}” is already on your menu`);
    const m = await db.menuItem.create({ data: { shopId: shop.id, name: input.name, price: input.price, category: "Menu" } });
    return { id: m.id };
  }
  const categoryId =
    input.categoryId ||
    shop.categoryId ||
    (await db.category.findFirst({ where: { isActive: true, deletedAt: null }, orderBy: { sortOrder: "asc" }, select: { id: true } }))?.id;
  if (!categoryId) throw badRequest("Create a category first");
  const inv = await createInventory(
    shop.id,
    user,
    zInventoryInput.parse({
      product: { name: input.name, categoryId, unit: "pcs", weightGrams: 250, lengthCm: 10, breadthCm: 10, heightCm: 5, images: [] },
      mrp: input.price,
      sellingPrice: input.price,
      // Menu items are made to order: keep them available online without counting stock.
      stock: menu ? 9999 : (input.stock ?? 0),
      isAvailable: true,
    }),
    { notify: false },
  );
  if (menu) await db.shopInventory.update({ where: { id: inv.id }, data: { trackStock: false } });
  return { id: inv.id };
}

// ───────────────────────────── Cashiers ─────────────────────────────

export const zCashier = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.email().transform((e) => e.toLowerCase()),
  phone: zPhone.optional().nullable(),
  password: z.string().max(100).optional().nullable(),
  /** Branch they work at ("main" or a branch id); the owner's current branch if left out. */
  branch: z.string().max(40).optional().nullable(),
  /** BILLING: counter only (sees the menu, bills). STOCK: inventory and transfers (e.g. a central kitchen). BOTH. */
  access: z.enum(STAFF_ACCESS).optional(),
});

export async function listCashiers(user: SessionUser) {
  requireOwner(user);
  const { shop, branches } = await billingScope(user);
  const rows = await db.shopStaff.findMany({
    where: { shopId: shop.id, user: { deletedAt: null } },
    include: { user: { select: { id: true, name: true, email: true, phone: true, status: true, lastLoginAt: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => {
    const b = branches.find((x) => x.id === r.branchId) ?? branches[0];
    return { ...r.user, branch: b.key, branchName: b.name, permissions: toPermissions(r) };
  });
}

export async function createCashier(user: SessionUser, input: z.infer<typeof zCashier>) {
  requireOwner(user);
  const { shop, branch, branches } = await billingScope(user);
  const at = input.branch ? branches.find((b) => b.key === input.branch) : branch;
  if (!at) throw notFound("Branch");
  const permissions = ROLE_PERMISSIONS[input.access ?? "BILLING"];
  requirePermissionModules(shop, permissions);
  requireStaffRoom(shop, await activeStaffCount(shop.id));
  const password = input.password || temporaryPassword();
  if (!passwordPolicy.test(password)) throw badRequest(passwordPolicy.message);
  const clash = await db.user.findFirst({ where: { OR: [{ email: input.email }, ...(input.phone ? [{ phone: input.phone }] : [])] } });
  if (clash) throw conflict("A user with this email or mobile number already exists");
  const u = await db.user.create({
    data: {
      role: "CASHIER",
      name: input.name,
      email: input.email,
      phone: input.phone || null,
      passwordHash: await hashPassword(password),
      shopStaff: { create: { shopId: shop.id, branchId: at.id, createdById: user.id, ...toFlags(permissions) } },
    },
  });
  await audit(actorOf(user), "cashier.create", "User", u.id, { after: { name: input.name, email: input.email, shopId: shop.id, branch: at.name, access: input.access ?? "BILLING" } });
  await sendWelcome(u.id, password);
  return { id: u.id, temporaryPassword: input.password ? null : password };
}

/** Staff logins that are switched on (the plan limits these). */
const activeStaffCount = (shopId: string) => db.shopStaff.count({ where: { shopId, user: { deletedAt: null, status: "ACTIVE" } } });

async function ownCashier(user: SessionUser, cashierId: string) {
  requireOwner(user);
  const shop = await billingShopFor(user);
  const staff = await db.shopStaff.findFirst({ where: { userId: cashierId, shopId: shop.id }, include: { user: true } });
  if (!staff || staff.user.deletedAt) throw notFound("Cashier");
  return staff;
}

export async function setCashierActive(user: SessionUser, cashierId: string, active: boolean) {
  const staff = await ownCashier(user, cashierId);
  if (active && staff.user.status !== "ACTIVE") requireStaffRoom(await billingShopFor(user), await activeStaffCount(staff.shopId));
  await db.user.update({ where: { id: staff.userId }, data: { status: active ? "ACTIVE" : "INACTIVE", sessionVersion: { increment: 1 } } });
  await audit(actorOf(user), active ? "cashier.activate" : "cashier.deactivate", "User", staff.userId);
  return { ok: true };
}

/** Give a staff login one of the ready-made roles. */
export async function setCashierAccess(user: SessionUser, cashierId: string, access: StaffAccessKind) {
  requireOwner(user);
  requirePermissionModules(await billingShopFor(user), ROLE_PERMISSIONS[access]);
  return setStaffPermissions(user, null, cashierId, ROLE_PERMISSIONS[access]);
}

export async function resetCashierPassword(user: SessionUser, cashierId: string) {
  const staff = await ownCashier(user, cashierId);
  const password = temporaryPassword();
  await db.user.update({ where: { id: staff.userId }, data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 } } });
  await audit(actorOf(user), "cashier.password_reset", "User", staff.userId);
  return { temporaryPassword: password };
}

export type BillingContext = Awaited<ReturnType<typeof billingContext>>;
export type DaySummary = Awaited<ReturnType<typeof daySummary>>;
export type BillingReport = Awaited<ReturnType<typeof billingReport>>;
