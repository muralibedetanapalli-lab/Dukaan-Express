import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { sendSignupCode, verifySignupCode } from "@/server/services/auth";
import { addExpense, billingContext, syncBills, updateBillingSettings, zBill } from "@/server/services/billing";
import { addBranch } from "@/server/services/branches";
import { signupPartner, zPartnerSignup } from "@/server/services/partner-signup";
import { setShopPlan } from "@/server/services/plan";
import { addMenuItem, addStockCategory, stockOverview } from "@/server/services/stock";
import { resetDb } from "./helpers";

const verifiedToken = async (email: string) => (await verifySignupCode(email, (await sendSignupCode(email)).devCode!)).verificationToken;
const input = async (over: Record<string, unknown> = {}) =>
  zPartnerSignup.parse({
    name: "Lakshmi Devi",
    phone: "9845011111",
    email: "lakshmi@tiffins.in",
    password: "Lakshmi@123",
    verificationToken: await verifiedToken((over.email as string) ?? "lakshmi@tiffins.in"),
    shop: { name: "Sri Lakshmi Tiffins", address: "12, 4th Cross, Jayanagar", city: "Bengaluru", pincode: "560041" },
    ...over,
  });

async function signUp() {
  const { user, shop } = await signupPartner(await input(), "1.2.3.4");
  const owner = { id: user.id, role: "SHOP_OWNER", name: user.name, shopOwnerId: (await db.shopOwner.findUniqueOrThrow({ where: { userId: user.id } })).id } as unknown as SessionUser;
  return { user, shop, owner };
}

describe("Dukaan Partner self-signup (Free plan)", () => {
  beforeEach(resetDb);

  it("creates the owner and a billing-only shop on the Free plan", async () => {
    const { user, shop } = await signUp();
    expect(user).toMatchObject({ role: "SHOP_OWNER", email: "lakshmi@tiffins.in", phone: "9845011111" });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(shop).toMatchObject({
      name: "Sri Lakshmi Tiffins",
      mode: "BILLING",
      billingStyle: "MENU",
      plan: "FREE",
      moduleInventory: false,
      moduleAccounts: false,
      maxOutlets: 1,
      selfSignup: true,
      isActive: false, // never listed online
    });
    expect(await db.shopAddress.findUniqueOrThrow({ where: { shopId: shop.id } })).toMatchObject({ line1: "12, 4th Cross, Jayanagar", city: "Bengaluru", pincode: "560041" });
  });

  it("needs a verified email and a fresh email and mobile", async () => {
    await expect(signupPartner({ ...(await input()), verificationToken: "not-a-token" }, "ip")).rejects.toMatchObject({ status: 400 });
    await db.emailCode.deleteMany(); // codes are throttled per email
    await signUp();
    await db.emailCode.deleteMany();
    // Same email: refused as soon as a code is asked for.
    await expect((async () => signupPartner(await input({ phone: "9845022222" }), "ip"))()).rejects.toMatchObject({ message: expect.stringContaining("already exists") });
    await expect(signupPartner(await input({ email: "other@tiffins.in" }), "ip")).rejects.toMatchObject({ status: 409 }); // same mobile
  });

  it("free shops bill from their menu; inventory, accounts and a second outlet are locked", async () => {
    const { owner } = await signUp();
    const item = await addMenuItem(owner, { name: "Masala Dosa", price: 6000, category: "Tiffin", available: true });
    const ctx = await billingContext(owner);
    expect(ctx.catalog.map((c) => c.name)).toEqual(["Masala Dosa"]);
    await syncBills(owner, [zBill.parse({ clientId: "dev-free-0001", billedAt: new Date(), items: [{ menuItemId: item.id, name: "Masala Dosa", quantity: 2, unitPrice: 6000 }], paymentMode: "CASH" })]);

    await expect(stockOverview(owner)).rejects.toMatchObject({ status: 403 });
    await expect(addStockCategory(owner, { name: "Rice" })).rejects.toMatchObject({ status: 403 });
    await expect(updateBillingSettings(owner, { billingStyle: "PRODUCTS" })).rejects.toMatchObject({ status: 403 });
    await expect(addExpense(owner, { date: ctx.today, category: "Rent", amount: 100000, paymentMode: "CASH" })).rejects.toMatchObject({ status: 403 });
    await expect(addBranch(owner, { name: "Second outlet" })).rejects.toMatchObject({ status: 403, message: expect.stringContaining("1 outlet") });
  });

  it("the admin switches add-ons on per shop", async () => {
    const { shop, owner } = await signUp();
    const admin = { id: "admin", role: "SUPER_ADMIN" } as unknown as SessionUser;
    await setShopPlan(admin, shop.id, { plan: "PAID", moduleInventory: true, moduleAccounts: true, maxOutlets: 2 });
    await expect(addStockCategory(owner, { name: "Rice" })).resolves.toMatchObject({ name: "Rice" });
    await expect(addBranch(owner, { name: "Second outlet" })).resolves.toBeTruthy();
    await expect(addBranch(owner, { name: "Third outlet" })).rejects.toMatchObject({ status: 403 });
    // The owner hears about it.
    expect(await db.notification.count({ where: { title: "New add-on switched on" } })).toBe(1);
  });

  it("shops set up by the team keep everything (no limits)", async () => {
    const { shop } = await signUp();
    const team = await db.shop.create({ data: { name: "Team Shop", slug: "team-shop", contactPhone: "9845033333", mode: "BILLING", ownerId: shop.ownerId } });
    expect(team).toMatchObject({ plan: "PAID", moduleInventory: true, moduleAccounts: true, maxOutlets: null, selfSignup: false });
  });
});
