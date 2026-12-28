import "server-only";
import { db } from "@/server/db";
import { conflict } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { ALERT_RULES, alertLevel, alertRules, alertText, type AlertRule } from "@/lib/alerts";
import { audit } from "./audit";
import { notifyUsers, shopOwnerUserIds } from "./notification";

/**
 * Alerts: after something is recorded, the day's figures at that outlet are compared with the shop's thresholds.
 * Each is raised once, and again only when the figure has doubled. An alert is a reason to look, nothing more.
 */

/** Figures that count as taking something off (see BILL_EVENTS). */
export const TAKEN_OFF = ["ITEM_REMOVED", "ITEM_CANCELLED", "ORDER_CANCELLED", "TABLE_LOWER", "HELD_REMOVED", "HELD_LOWER", "CART_CLEARED", "BILL_DROPPED"];
/** A share of sales means little on the first few bills of the day. */
const RATE_MIN_BILLS = 5;

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Managers who can sign in at an outlet (null = the main branch). */
export async function outletManagers(shopId: string, branchId: string | null) {
  const rows = await db.shopStaff.findMany({ where: { shopId, branchId, canManage: true, user: { status: "ACTIVE", deletedAt: null } }, select: { userId: true } });
  return rows.map((r) => r.userId);
}

type Found = { rule: AlertRule; value: number; staffId?: string | null; billId?: string; billNumber?: number | null; shiftId?: string; on?: string };

/** Never throws: a sale or a refund doesn't fail because an alert couldn't be worked out. */
export async function raiseAlerts(shopId: string, branchId: string | null, days: string[] = [today()]) {
  try {
    const shop = await db.shop.findUnique({ where: { id: shopId }, select: { alertsOn: true, alertRules: true, owner: { select: { userId: true } } } });
    if (!shop?.alertsOn) return;
    for (const day of new Set(days)) await raiseFor(shopId, branchId, day, alertRules(shop.alertRules), shop.owner?.userId ?? "");
  } catch (e) {
    console.error("[alerts]", e);
  }
}

async function raiseFor(shopId: string, branchId: string | null, businessDate: string, rules: ReturnType<typeof alertRules>, ownerId: string) {
  const at = { shopId, branchId, businessDate };
  const start = new Date(`${businessDate}T00:00:00+05:30`);
  const span = { gte: start, lt: new Date(start.getTime() + 86_400_000) };
  const [bills, events, reprints, refunds, approvals, shifts] = await Promise.all([
    db.bill.groupBy({ by: ["cashierId"], where: { ...at, status: "PAID" }, _sum: { discount: true, subtotal: true }, _count: true }),
    db.billEvent.groupBy({ by: ["staffId", "type"], where: { ...at, type: { in: [...TAKEN_OFF, "NO_SHIFT", "BILL_CANCELLED"] } }, _count: true, _sum: { amount: true } }),
    db.billEvent.groupBy({ by: ["billId", "billNumber"], where: { ...at, type: "REPRINT", billId: { not: null } }, _count: true }),
    db.billRefund.aggregate({ where: at, _sum: { amount: true } }),
    db.billRequest.groupBy({ by: ["decidedById"], where: { shopId, branchId, status: "APPROVED", decidedAt: span, decidedById: { not: ownerId } }, _count: true }),
    db.cashShift.findMany({ where: { shopId, branchId, closedAt: span, difference: { not: 0 } }, select: { id: true, staffId: true, difference: true } }),
  ]);
  const found: Found[] = [];
  // The owner's own discounts and changes need no alert to the owner.
  for (const b of bills.filter((x) => x.cashierId !== ownerId)) {
    const discount = b._sum.discount ?? 0;
    found.push({ rule: "discounts", value: discount, staffId: b.cashierId });
    if (b._count >= RATE_MIN_BILLS && b._sum.subtotal) found.push({ rule: "discountRate", value: Math.round((discount / b._sum.subtotal) * 100), staffId: b.cashierId });
  }
  const staff = [...new Set(events.map((e) => e.staffId))].filter((id) => id !== ownerId);
  for (const staffId of staff) {
    const count = (types: string[]) => events.filter((e) => e.staffId === staffId && types.includes(e.type)).reduce((s, e) => s + e._count, 0);
    found.push({ rule: "takenOff", value: count(TAKEN_OFF), staffId }, { rule: "noShift", value: count(["NO_SHIFT"]), staffId });
  }
  const cancelled = events.filter((e) => e.type === "BILL_CANCELLED").reduce((s, e) => s + (e._sum.amount ?? 0), 0);
  found.push({ rule: "refunds", value: (refunds._sum.amount ?? 0) + cancelled });
  for (const r of reprints) found.push({ rule: "reprints", value: r._count, billId: r.billId!, billNumber: r.billNumber, on: r.billId! });
  for (const a of approvals) if (a.decidedById) found.push({ rule: "approvals", value: a._count, staffId: a.decidedById });
  for (const s of shifts) found.push({ rule: "cashDiff", value: s.difference!, staffId: s.staffId, shiftId: s.id, on: s.id });

  const over = found.flatMap((f) => {
    const threshold = rules[f.rule];
    if (!threshold) return [];
    const level = alertLevel(Math.abs(f.value), threshold);
    // A shift is counted once, so it's raised once.
    return level < 0 ? [] : [{ ...f, threshold, key: [f.rule, businessDate, branchId ?? "main", f.on ?? f.staffId ?? "outlet", f.rule === "cashDiff" ? 0 : level].join(":") }];
  });
  if (!over.length) return;
  const known = new Set((await db.shopAlert.findMany({ where: { shopId, key: { in: over.map((o) => o.key) } }, select: { key: true } })).map((k) => k.key));
  const fresh = over.filter((o) => !known.has(o.key));
  if (!fresh.length) return;
  const names = new Map((await db.user.findMany({ where: { id: { in: fresh.flatMap((f) => (f.staffId ? [f.staffId] : [])) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  // Two devices at once: only the one whose row went in sends the notification.
  const rows = await db.shopAlert.createManyAndReturn({
    skipDuplicates: true,
    data: fresh.map(({ on: _on, ...f }) => ({ ...f, shopId, branchId, businessDate, staffName: f.staffId ? (names.get(f.staffId) ?? null) : null })),
  });
  if (!rows.length) return;
  const [owner, managers] = await Promise.all([shopOwnerUserIds(shopId), outletManagers(shopId, branchId)]);
  for (const a of rows) {
    // Nobody is told about an alert on themselves.
    await notifyUsers([...owner, ...managers].filter((id) => id !== a.staffId), { type: "SHOP", title: "Worth a look", body: alertText(a), link: "/shop/billing/checks" });
  }
}

/** Alerts still to look at, then the latest ones already checked. A manager doesn't see alerts about themselves. */
export async function listAlerts(user: SessionUser, shopId: string, branchId: string | null | undefined, from: string, to: string) {
  const mine = user.role === "SHOP_OWNER" ? {} : { NOT: { staffId: user.id } };
  const where = { shopId, ...(branchId === undefined ? {} : { branchId }), ...mine };
  const [open, checked] = await Promise.all([
    db.shopAlert.findMany({ where: { ...where, reviewedAt: null }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.shopAlert.findMany({ where: { ...where, reviewedAt: { not: null }, businessDate: { gte: from, lte: to } }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  return [...open, ...checked].map((a) => ({
    id: a.id,
    rule: a.rule,
    text: alertText(a),
    limit: a.threshold,
    unit: ALERT_RULES[a.rule as AlertRule]?.unit ?? "count",
    day: a.businessDate,
    branchId: a.branchId,
    staffId: a.staffId,
    billId: a.billId,
    shiftId: a.shiftId,
    at: a.createdAt.toISOString(),
    reviewedBy: a.reviewedAt ? (a.reviewedBy ?? "Someone") : null,
    note: a.reviewNote,
  }));
}

export async function reviewAlert(user: SessionUser, shopId: string, branchId: string | null | undefined, id: string, note: string | null) {
  const mine = user.role === "SHOP_OWNER" ? {} : { NOT: { staffId: user.id } };
  const r = await db.shopAlert.updateMany({
    where: { id, shopId, ...(branchId === undefined ? {} : { branchId }), ...mine, reviewedAt: null },
    data: { reviewedAt: new Date(), reviewedById: user.id, reviewedBy: user.name ?? null, reviewNote: note || null },
  });
  if (r.count !== 1) throw conflict("Already checked, or not yours to check");
  await audit({ id: user.id, role: user.role }, "alert.review", "ShopAlert", id, { after: { note } });
  return { ok: true };
}
