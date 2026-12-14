import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { audit } from "./audit";
import { notifyShop } from "./notification";

/**
 * What a shop's plan lets it use.
 * - Shops set up by the team or a dealer are PAID with everything on (as before plans existed).
 * - Owners who sign up themselves start on FREE: counter billing with their own menu, one outlet.
 *   Inventory (stock), Accounts (P&L, expenses, reports), more outlets and online orders are paid add-ons the admin
 *   switches on per shop.
 */

type PlanShop = { plan: "FREE" | "PAID"; mode: string; moduleInventory: boolean; moduleAccounts: boolean; maxOutlets: number | null };
export type PlanModule = "inventory" | "accounts";

export function planOf(shop: PlanShop) {
  return {
    free: shop.plan === "FREE",
    inventory: shop.moduleInventory,
    accounts: shop.moduleAccounts,
    maxOutlets: shop.maxOutlets,
    online: shop.mode !== "BILLING",
  };
}
export type Plan = ReturnType<typeof planOf>;

export const MODULE_NAME: Record<PlanModule, string> = { inventory: "Inventory", accounts: "Accounts (profit & loss)" };

export function requireModule(shop: PlanShop, m: PlanModule) {
  const on = m === "inventory" ? shop.moduleInventory : shop.moduleAccounts;
  if (!on) throw forbidden(`${MODULE_NAME[m]} isn't included in your plan. Contact Dukaan Express to add it.`);
}

export function requireOutletRoom(shop: PlanShop, outlets: number) {
  if (shop.maxOutlets != null && outlets >= shop.maxOutlets) {
    throw forbidden(`Your plan includes ${shop.maxOutlets} outlet${shop.maxOutlets === 1 ? "" : "s"}. Contact Dukaan Express to add more.`);
  }
}

export const zShopPlan = z.object({
  plan: z.enum(["FREE", "PAID"]),
  moduleInventory: z.boolean(),
  moduleAccounts: z.boolean(),
  maxOutlets: z.number().int().min(1).max(50).nullable(),
});

/** Admin: change a shop's plan and which paid modules it has. */
export async function setShopPlan(actor: SessionUser, shopId: string, input: z.infer<typeof zShopPlan>) {
  const before = await db.shop.findFirst({ where: { id: shopId, deletedAt: null }, select: { plan: true, moduleInventory: true, moduleAccounts: true, maxOutlets: true, mode: true } });
  if (!before) throw notFound("Shop");
  const shop = await db.shop.update({ where: { id: shopId }, data: input, select: { id: true, name: true, ownerId: true } });
  await audit({ id: actor.id, role: actor.role }, "shop.plan", "Shop", shopId, { before, after: input });
  const turnedOn = [input.moduleInventory && !before.moduleInventory && "Inventory", input.moduleAccounts && !before.moduleAccounts && "Accounts"].filter(Boolean);
  if (turnedOn.length) {
    await notifyShop(shopId, { type: "SHOP", title: "New add-on switched on", body: `${turnedOn.join(" and ")} ${turnedOn.length > 1 ? "are" : "is"} now available for ${shop.name}.`, link: "/shop/plan" }).catch(() => undefined);
  }
  return { ok: true };
}
