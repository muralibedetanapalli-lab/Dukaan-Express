import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { forbidden, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { PLANS, type PlanKey, type ShopPlanName } from "@/lib/plans";
import { audit } from "./audit";
import { notifyShop } from "./notification";

/**
 * What a shop's plan lets it use.
 * - FREE (self signup): counter billing with their own menu, 1 outlet, 1 staff login.
 * - STANDARD / PRO: bought yearly on the plan screen (see subscription.ts); limits come from PLANS.
 * - PAID: custom plan for shops set up by the team or a dealer; the admin sets modules and limits.
 * When a yearly plan ends without renewal the shop drops back to FREE (data is kept).
 */

type PlanShop = {
  plan: ShopPlanName;
  mode: string;
  moduleInventory: boolean;
  moduleAccounts: boolean;
  moduleTables?: boolean;
  moduleKitchen?: boolean;
  moduleWaiters?: boolean;
  maxOutlets: number | null;
  maxStaff?: number | null;
  planValidUntil?: Date | null;
};
/** On a free trial: the plan ends exactly when the trial does. Paying, or the admin setting a date, moves that end. */
export const onTrial = (s: { plan: ShopPlanName; planValidUntil: Date | null; trialEndsAt: Date | null }) =>
  (s.plan === "STANDARD" || s.plan === "PRO") && !!s.trialEndsAt && s.planValidUntil?.getTime() === s.trialEndsAt.getTime();

export type PlanModule = "inventory" | "accounts" | "tables" | "kitchen" | "waiters";

export function planOf(shop: PlanShop) {
  return {
    name: shop.plan,
    free: shop.plan === "FREE",
    inventory: shop.moduleInventory,
    accounts: shop.moduleAccounts,
    tables: !!shop.moduleTables,
    kitchen: !!shop.moduleKitchen,
    waiters: !!shop.moduleWaiters,
    maxOutlets: shop.maxOutlets,
    maxStaff: shop.maxStaff ?? null,
    validUntil: shop.planValidUntil ?? null,
    online: shop.mode !== "BILLING",
  };
}
export type Plan = ReturnType<typeof planOf>;

export const MODULE_NAME: Record<PlanModule, string> = {
  inventory: "Inventory",
  accounts: "Accounts (profit & loss)",
  tables: "Table management",
  kitchen: "Kitchen KOT",
  waiters: "Waiter management",
};

export const hasModule = (shop: PlanShop, m: PlanModule) =>
  ({ inventory: shop.moduleInventory, accounts: shop.moduleAccounts, tables: !!shop.moduleTables, kitchen: !!shop.moduleKitchen, waiters: !!shop.moduleWaiters })[m];

const upgradeHint = (shop: PlanShop) => (shop.plan === "PAID" ? "Contact Dukaan Express to add it." : "Upgrade your plan on the Your plan page.");

export function requireModule(shop: PlanShop, m: PlanModule) {
  if (!hasModule(shop, m)) throw forbidden(`${MODULE_NAME[m]} isn't included in your plan. ${upgradeHint(shop)}`);
}

export function requireOutletRoom(shop: PlanShop, outlets: number) {
  if (shop.maxOutlets != null && outlets >= shop.maxOutlets) {
    throw forbidden(`Your plan includes ${shop.maxOutlets} outlet${shop.maxOutlets === 1 ? "" : "s"}. ${shop.plan === "PAID" ? "Contact Dukaan Express to add more." : "Upgrade your plan for more."}`);
  }
}

/** `active` = staff logins that are switched on now. */
export function requireStaffRoom(shop: PlanShop, active: number) {
  if (shop.maxStaff != null && active >= shop.maxStaff) {
    throw forbidden(
      `Your plan includes ${shop.maxStaff} staff login${shop.maxStaff === 1 ? "" : "s"}. ${shop.plan === "PAID" ? "Contact Dukaan Express to add more." : "Upgrade your plan, or switch off a login you no longer use."}`,
    );
  }
}

/** The modules and limits a yearly plan sets. */
export function planSettings(plan: PlanKey) {
  const d = PLANS[plan];
  return {
    plan,
    moduleInventory: d.inventory,
    moduleAccounts: d.accounts,
    moduleTables: d.tables,
    moduleKitchen: d.kitchen,
    moduleWaiters: d.waiters,
    maxOutlets: d.maxOutlets,
    maxStaff: d.maxStaff,
  };
}

export const zShopPlan = z.object({
  plan: z.enum(["FREE", "STANDARD", "PRO", "PAID"]),
  moduleInventory: z.boolean(),
  moduleAccounts: z.boolean(),
  moduleTables: z.boolean().optional(),
  moduleKitchen: z.boolean().optional(),
  moduleWaiters: z.boolean().optional(),
  maxOutlets: z.number().int().min(1).max(50).nullable(),
  maxStaff: z.number().int().min(0).max(500).nullable().optional(),
  /** STANDARD / PRO: the last day of the plan (YYYY-MM-DD). Empty = one year from today. */
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

/** End of the given day, India time. */
export const endOfDayIST = (ymd: string) => new Date(`${ymd}T23:59:59.999+05:30`);
export const oneYearFrom = (d: Date) => {
  const x = new Date(d);
  x.setFullYear(x.getFullYear() + 1);
  return x;
};

/** Admin: change a shop's plan and which paid modules it has. */
export async function setShopPlan(actor: SessionUser, shopId: string, input: z.infer<typeof zShopPlan>) {
  const before = await db.shop.findFirst({
    where: { id: shopId, deletedAt: null },
    select: { plan: true, moduleInventory: true, moduleAccounts: true, moduleTables: true, moduleKitchen: true, moduleWaiters: true, maxOutlets: true, maxStaff: true, planValidUntil: true, mode: true },
  });
  if (!before) throw notFound("Shop");
  const yearly = input.plan === "STANDARD" || input.plan === "PRO";
  const planValidUntil = !yearly ? null : input.validUntil ? endOfDayIST(input.validUntil) : before.plan === input.plan && before.planValidUntil ? before.planValidUntil : oneYearFrom(new Date());
  const data = {
    plan: input.plan,
    moduleInventory: input.moduleInventory,
    moduleAccounts: input.moduleAccounts,
    moduleTables: input.moduleTables ?? before.moduleTables,
    moduleKitchen: input.moduleKitchen ?? before.moduleKitchen,
    // Waiters take table orders: no tables, no waiters.
    moduleWaiters: (input.moduleWaiters ?? before.moduleWaiters) && (input.moduleTables ?? before.moduleTables),
    maxOutlets: input.maxOutlets,
    maxStaff: input.maxStaff === undefined ? before.maxStaff : input.maxStaff,
    planValidUntil,
  };
  const shop = await db.shop.update({ where: { id: shopId }, data, select: { id: true, name: true, ownerId: true } });
  if (before.plan !== input.plan) await db.planChange.create({ data: { shopId, kind: "ADMIN", fromPlan: before.plan, toPlan: input.plan, validUntil: planValidUntil, byId: actor.id } });
  await audit({ id: actor.id, role: actor.role }, "shop.plan", "Shop", shopId, { before, after: data });
  const turnedOn = (
    [
      ["Inventory", data.moduleInventory, before.moduleInventory],
      ["Accounts", data.moduleAccounts, before.moduleAccounts],
      ["Table management", data.moduleTables, before.moduleTables],
      ["Kitchen KOT", data.moduleKitchen, before.moduleKitchen],
      ["Waiter management", data.moduleWaiters, before.moduleWaiters],
    ] as const
  )
    .filter(([, now, was]) => now && !was)
    .map(([n]) => n);
  if (turnedOn.length) {
    await notifyShop(shopId, { type: "SHOP", title: "New add-on switched on", body: `${turnedOn.join(" and ")} ${turnedOn.length > 1 ? "are" : "is"} now available for ${shop.name}.`, link: "/shop/plan" }).catch(() => undefined);
  }
  return { ok: true };
}
