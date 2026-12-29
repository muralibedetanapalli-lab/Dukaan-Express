import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import { permissionsLabel, roleOf, type StaffPermissions } from "@/lib/staff-permissions";
import type { SessionUser } from "@/server/auth/session";
import { createCashier, setCashierAccess } from "@/server/services/billing";
import { listShopStaff, setStaffPermissions, staffDetails } from "@/server/services/shop-staff";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
const can = (p: Partial<StaffPermissions>): StaffPermissions => ({ bill: false, stock: false, wait: false, kitchen: false, manage: false, ...p });

async function setup() {
  const f = await fixture();
  await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "MENU", moduleInventory: false, moduleTables: true, moduleWaiters: true, moduleKitchen: true } });
  const owner = asUser({ ...f.owner, name: "Owner" });
  const u = await db.user.create({ data: { role: "SUPER_ADMIN", name: "Admin", email: "padmin@t.in", passwordHash: "x" } });
  const admin = asUser({ id: u.id, role: "SUPER_ADMIN", name: "Admin" });
  const { id } = await createCashier(owner, { name: "Ravi", email: "ravi@t.in", access: "WAITER" });
  return { shopId: f.shop.id, owner, admin, id };
}

describe("staff details and permissions", () => {
  beforeEach(resetDb);

  it("the owner sees the details and can give a mix of permissions", async () => {
    const { owner, id } = await setup();
    expect(await staffDetails(owner, null, id)).toMatchObject({ name: "Ravi", email: "ravi@t.in", permissions: can({ wait: true }), bills: { count: 0 } });

    await setStaffPermissions(owner, null, id, can({ wait: true, kitchen: true }));
    const d = await staffDetails(owner, null, id);
    expect(d.permissions).toEqual(can({ wait: true, kitchen: true }));
    expect(d.history.map((h) => [h.what, h.detail, h.by])).toEqual([
      ["Role changed", "Waiter → Waiter + Kitchen", "Owner"],
      ["Login added", "", "Owner"],
    ]);
    expect((await db.billEvent.findFirstOrThrow({ where: { type: "ACCESS_CHANGED" } })).details).toEqual({ person: "Ravi", was: "WAITER", now: "Waiter + Kitchen" });
  });

  it("the admin sees and changes staff of the shop named, and the owner can tell who did it", async () => {
    const { owner, admin, shopId, id } = await setup();
    expect(await listShopStaff(admin, shopId)).toMatchObject([{ id, name: "Ravi", role: "Waiter" }]);
    await setStaffPermissions(admin, shopId, id, can({ manage: true }));
    const d = await staffDetails(owner, null, id);
    expect(d.permissions).toEqual(can({ bill: true, manage: true })); // a manager always bills
    expect(d.history[0]).toMatchObject({ what: "Role changed", by: "Dukaan Express" });
  });

  it("keeps the plan's limits and needs at least one permission", async () => {
    const { owner, id, shopId } = await setup();
    await expect(setStaffPermissions(owner, null, id, can({ stock: true }))).rejects.toMatchObject({ status: 403 });
    await expect(setStaffPermissions(owner, null, id, can({}))).rejects.toMatchObject({ status: 400 });
    // What they already have stays when the module is switched off later.
    await db.shop.update({ where: { id: shopId }, data: { moduleWaiters: false } });
    await setStaffPermissions(owner, null, id, can({ wait: true, bill: true }));
    expect((await staffDetails(owner, null, id)).permissions).toEqual(can({ wait: true, bill: true }));
  });

  it("nobody else can look or change", async () => {
    const { owner, admin, id, shopId } = await setup();
    const staff = asUser({ id, role: "CASHIER", cashierShopId: shopId, staffCanManage: true });
    await expect(staffDetails(staff, null, id)).rejects.toMatchObject({ status: 403 });
    await expect(setStaffPermissions(staff, shopId, id, can({ manage: true }))).rejects.toMatchObject({ status: 403 });
    await expect(setCashierAccess(admin, id, "MANAGER")).rejects.toMatchObject({ status: 403 });
    // Another shop's owner can't reach this person, even by naming the shop.
    const o2 = await db.user.create({ data: { role: "SHOP_OWNER", name: "Two", email: "two@t.in", passwordHash: "x", shopOwner: { create: {} } }, include: { shopOwner: true } });
    const s = await db.shop.findUniqueOrThrow({ where: { id: shopId } });
    await db.shop.create({ data: { name: "Other", slug: "other", contactPhone: s.contactPhone, mode: "BILLING", ownerId: o2.shopOwner!.id } });
    const other = asUser({ id: o2.id, role: "SHOP_OWNER", name: "Two", shopOwnerId: o2.shopOwner!.id });
    await expect(staffDetails(other, shopId, id)).rejects.toMatchObject({ status: 404 });
    await expect(setStaffPermissions(other, shopId, id, can({ manage: true }))).rejects.toMatchObject({ status: 404 });
    await expect(staffDetails(admin, "nope", id)).rejects.toMatchObject({ status: 404 });
    expect((await staffDetails(owner, null, id)).permissions).toEqual(can({ wait: true }));
  });

  it("names roles and mixes", () => {
    expect(roleOf(can({ bill: true, stock: true, manage: true }))).toBe("MANAGER");
    expect(permissionsLabel(can({ bill: true, manage: true }))).toBe("Manager (no inventory)");
    expect(permissionsLabel(can({ bill: true, stock: true, manage: true, wait: true }))).toBe("Manager + Waiter");
    expect(permissionsLabel(can({ bill: true, kitchen: true }))).toBe("Billing + Kitchen");
  });
});
