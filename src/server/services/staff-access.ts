import "server-only";
import { forbidden } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";

/**
 * Outlet staff logins (role CASHIER) work at their one outlet as one of:
 * - BILLING: counter billing (also takes table orders and sees the kitchen screen);
 * - STOCK: inventory and transfers (e.g. a central kitchen); BOTH: billing + inventory;
 * - WAITER: takes table orders and sends them to the kitchen (Waiter management module);
 * - MANAGER: runs the outlet: bills and inventory, approves changes within the owner's limit (never their own), checks
 *   shifts and alerts;
 * - KITCHEN: the kitchen screen, marks orders preparing / ready (Kitchen KOT module).
 * Shop owners can do everything.
 */
type U = Pick<SessionUser, "role" | "staffCanBill" | "staffCanStock"> & Partial<Pick<SessionUser, "staffCanWait" | "staffCanKitchen" | "staffCanManage">>;

export const canBill = (u: U) => u.role === "SHOP_OWNER" || (u.role === "CASHIER" && u.staffCanBill !== false);
export const canStock = (u: U) => u.role === "SHOP_OWNER" || (u.role === "CASHIER" && !!u.staffCanStock);

export const isOwner = (u: Pick<SessionUser, "role">) => u.role === "SHOP_OWNER";
/** The owner, or the manager of the outlet (what they see is always limited to that outlet). */
export const canManage = (u: U) => isOwner(u) || (u.role === "CASHIER" && !!u.staffCanManage);

export function requireManager(u: U) {
  if (!canManage(u)) throw forbidden("Only a manager or the shop owner can do this");
}

export function requireBilling(u: U) {
  if (!canBill(u)) throw forbidden("Your login doesn't include billing. Ask the shop owner.");
}
export function requireStock(u: U) {
  if (!canStock(u)) throw forbidden("Your login doesn't include inventory. Ask the shop owner.");
}

/** Table orders: owners, counter staff and waiters. */
export const canWait = (u: U) => canBill(u) || (u.role === "CASHIER" && !!u.staffCanWait);
/** Kitchen screen: owners, counter staff and kitchen logins. */
export const canKitchen = (u: U) => canBill(u) || (u.role === "CASHIER" && !!u.staffCanKitchen);

export function requireWaiter(u: U) {
  if (!canWait(u)) throw forbidden("Your login doesn't include table orders. Ask the shop owner.");
}
export function requireKitchen(u: U) {
  if (!canKitchen(u)) throw forbidden("Your login doesn't include the kitchen screen. Ask the shop owner.");
}

/** Where a staff login starts. */
export const staffHome = (u: U) =>
  canBill(u) ? "/shop/billing" : u.role === "CASHIER" && u.staffCanWait ? "/shop/tables" : u.role === "CASHIER" && u.staffCanKitchen ? "/shop/kitchen" : "/shop/stock";

/** The access choices the owner picks for a staff login. */
export const STAFF_ACCESS = ["BILLING", "STOCK", "BOTH", "WAITER", "KITCHEN", "MANAGER"] as const;
export type StaffAccessKind = (typeof STAFF_ACCESS)[number];
