import "server-only";
import { forbidden } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";

/**
 * Outlet staff logins (role CASHIER) get billing, stock, or both, at their one outlet:
 * e.g. a counter login that only bills from the menu, and a central-kitchen login that manages stock and sends it out.
 * Shop owners can do everything.
 */
type U = Pick<SessionUser, "role" | "staffCanBill" | "staffCanStock">;

export const canBill = (u: U) => u.role === "SHOP_OWNER" || (u.role === "CASHIER" && u.staffCanBill !== false);
export const canStock = (u: U) => u.role === "SHOP_OWNER" || (u.role === "CASHIER" && !!u.staffCanStock);

export function requireBilling(u: U) {
  if (!canBill(u)) throw forbidden("Your login doesn't include billing. Ask the shop owner.");
}
export function requireStock(u: U) {
  if (!canStock(u)) throw forbidden("Your login doesn't include inventory. Ask the shop owner.");
}

/** Where a staff login starts. */
export const staffHome = (u: U) => (canBill(u) ? "/shop/billing" : "/shop/stock");

/** The access choices the owner picks for a staff login. */
export const STAFF_ACCESS = ["BILLING", "STOCK", "BOTH"] as const;
export type StaffAccessKind = (typeof STAFF_ACCESS)[number];
