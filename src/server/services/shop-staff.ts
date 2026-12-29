import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { badRequest, forbidden, notFound } from "@/server/errors";
import { hasAnyPermission, normalizePermissions, PERMISSIONS, permissionsLabel, ROLE_PERMISSIONS, roleOf, samePermissions, type StaffAccessKind, type StaffPermissions } from "@/lib/staff-permissions";
import { audit } from "./audit";
import { recordBillEvents } from "./bill-events";
import { billingShopFor } from "./billing";
import { branchesOf } from "./branches";
import { hasModule, requireModule } from "./plan";

/** Staff of a shop: what each login can do, for the shop's owner and the platform admin. */

export const zPermissions = z.object({ bill: z.boolean(), stock: z.boolean(), wait: z.boolean(), kitchen: z.boolean(), manage: z.boolean() });

type Flags = { canBill: boolean; canStock: boolean; canWait: boolean; canKitchen: boolean; canManage: boolean };
export const toFlags = (p: StaffPermissions): Flags => ({ canBill: p.bill, canStock: p.stock, canWait: p.wait, canKitchen: p.kitchen, canManage: p.manage });
export const toPermissions = (s: Flags): StaffPermissions => ({ bill: s.canBill, stock: s.canStock, wait: s.canWait, kitchen: s.canKitchen, manage: s.canManage });

/** New permissions need their module. A manager is given inventory either way and gets it if the shop has it. */
export function requirePermissionModules(shop: Parameters<typeof requireModule>[0], next: StaffPermissions, had?: StaffPermissions) {
  for (const p of PERMISSIONS) {
    if (!p.module || !next[p.key] || had?.[p.key]) continue;
    if (p.key === "stock" && next.manage) continue;
    requireModule(shop, p.module);
  }
}

/** The owner's own shop, or (admin) the shop named. */
async function staffShop(user: SessionUser, shopId: string | null) {
  if (user.role === "SHOP_OWNER") return billingShopFor(user);
  if (user.role !== "SUPER_ADMIN" || !shopId) throw forbidden("Only the shop owner can do this");
  const shop = await db.shop.findFirst({ where: { id: shopId, deletedAt: null } });
  if (!shop) throw notFound("Shop");
  return shop;
}

async function staffAt(user: SessionUser, shopId: string | null, staffUserId: string) {
  const shop = await staffShop(user, shopId);
  const staff = await db.shopStaff.findFirst({
    where: { userId: staffUserId, shopId: shop.id, user: { deletedAt: null } },
    include: { user: { select: { id: true, name: true, email: true, phone: true, status: true, lastLoginAt: true } } },
  });
  if (!staff) throw notFound("Staff member");
  return { shop, staff };
}

/** Every staff login of a shop (admin's shop page). */
export async function listShopStaff(user: SessionUser, shopId: string) {
  const shop = await staffShop(user, shopId);
  const [rows, branches] = await Promise.all([
    db.shopStaff.findMany({
      where: { shopId: shop.id, user: { deletedAt: null } },
      include: { user: { select: { id: true, name: true, email: true, phone: true, status: true, lastLoginAt: true } } },
      orderBy: { createdAt: "asc" },
    }),
    branchesOf(shop),
  ]);
  return rows.map((r) => ({
    ...r.user,
    outlet: (branches.find((b) => b.id === r.branchId) ?? branches[0]).name,
    role: permissionsLabel(toPermissions(r)),
  }));
}

const HISTORY: Record<string, string> = {
  "cashier.create": "Login added",
  "cashier.activate": "Login switched on",
  "cashier.deactivate": "Login switched off",
  "cashier.password_reset": "Password reset",
  "cashier.move": "Moved to another outlet",
  "cashier.access": "Role changed",
};
type Json = Record<string, unknown> | null;
const accessLabel = (v: unknown) => (typeof v === "string" && v in ROLE_PERMISSIONS ? permissionsLabel(ROLE_PERMISSIONS[v as StaffAccessKind]) : typeof v === "string" ? v : null);

/** One staff member: who they are, where they work, what they can do, and what was changed. */
export async function staffDetails(user: SessionUser, shopId: string | null, staffUserId: string) {
  const { shop, staff } = await staffAt(user, shopId, staffUserId);
  const [branches, bills, lastBill, logs] = await Promise.all([
    branchesOf(shop),
    db.bill.aggregate({ where: { shopId: shop.id, cashierId: staffUserId, status: "PAID" }, _count: true, _sum: { total: true } }),
    db.bill.findFirst({ where: { shopId: shop.id, cashierId: staffUserId }, orderBy: { billedAt: "desc" }, select: { billedAt: true } }),
    db.auditLog.findMany({
      where: { entityType: "User", entityId: staffUserId, action: { in: Object.keys(HISTORY) } },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { actor: { select: { name: true } } },
    }),
  ]);
  return {
    ...staff.user,
    lastLoginAt: staff.user.lastLoginAt?.toISOString() ?? null,
    addedAt: staff.createdAt.toISOString(),
    shop: { id: shop.id, name: shop.name },
    outlet: (branches.find((b) => b.id === staff.branchId) ?? branches[0]).name,
    permissions: toPermissions(staff),
    modules: { inventory: hasModule(shop, "inventory"), waiters: hasModule(shop, "waiters"), kitchen: hasModule(shop, "kitchen") },
    bills: { count: bills._count, total: bills._sum.total ?? 0, lastAt: lastBill?.billedAt.toISOString() ?? null },
    history: logs.map((l) => {
      const [was, now] = [l.before as Json, l.after as Json];
      const detail = l.action === "cashier.access" ? [accessLabel(was?.access), accessLabel(now?.access)].filter(Boolean).join(" → ") : l.action === "cashier.move" ? String(now?.branch ?? "") : "";
      return { id: l.id, at: l.createdAt.toISOString(), what: HISTORY[l.action], detail, by: l.actorRole === "SUPER_ADMIN" ? "Dukaan Express" : (l.actor?.name ?? "Shop owner") };
    }),
  };
}
export type StaffDetails = Awaited<ReturnType<typeof staffDetails>>;

/** Change what a staff login can do. It takes effect on their next page load. */
export async function setStaffPermissions(user: SessionUser, shopId: string | null, staffUserId: string, input: StaffPermissions) {
  const { shop, staff } = await staffAt(user, shopId, staffUserId);
  const next = normalizePermissions(input);
  if (!hasAnyPermission(next)) throw badRequest("Choose at least one thing this person can do, or switch their login off");
  const had = toPermissions(staff);
  if (samePermissions(had, next)) return { ok: true };
  requirePermissionModules(shop, next, had);
  // Ready-made roles are recorded by code, a mix in words.
  const name = (p: StaffPermissions) => roleOf(p) ?? permissionsLabel(p);
  await db.shopStaff.update({ where: { id: staff.id }, data: toFlags(next) });
  await audit({ id: user.id, role: user.role }, "cashier.access", "User", staff.userId, { before: { access: name(had), ...had }, after: { access: name(next), ...next } });
  await recordBillEvents(db, user.role === "SUPER_ADMIN" ? { id: user.id, name: "Dukaan Express" } : user, [
    { shopId: shop.id, branchId: staff.branchId, type: "ACCESS_CHANGED", details: { person: staff.user.name, was: name(had), now: name(next) } },
  ]);
  return { ok: true };
}
