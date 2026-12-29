import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined }) }));

import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { billingContext, updateBillingSettings, zBillingSettings } from "@/server/services/billing";
import { addStockCategory, addStockItem } from "@/server/services/stock";
import { rasterBytes, receiptEscPos } from "@/lib/pos/receipt";
import { kotEscPos } from "@/lib/pos/kot";
import { upiPayLink, UPI_ID_RE } from "@/lib/pos/upi";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;

describe("counter billing: UPI QR, loose items, logo", () => {
  beforeEach(resetDb);

  it("saves the shop's UPI ID (tidied) and logo, and hands them to the billing screen", async () => {
    const f = await fixture();
    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING" } });
    const owner = asUser({ ...f.owner, name: "Owner" });
    await updateBillingSettings(owner, zBillingSettings.parse({ billUpiId: "  SriLakshmi@OKAXIS ", logoUrl: "https://res.cloudinary.com/demo/image/upload/v1/dukaan-express/shops/logo.png" }));
    const ctx = await billingContext(owner);
    expect(ctx.shop.upiId).toBe("srilakshmi@okaxis");
    expect(ctx.shop.logoUrl).toContain("res.cloudinary.com");

    // Empty clears it; other fields are left alone.
    await updateBillingSettings(owner, zBillingSettings.parse({ billUpiId: "" }));
    expect((await db.shop.findUniqueOrThrow({ where: { id: f.shop.id } })).billUpiId).toBeNull();
    expect((await billingContext(owner)).shop.logoUrl).toContain("res.cloudinary.com");
  });

  it("rejects things that aren't UPI IDs or uploaded logos", () => {
    for (const bad of ["9845000001", "name@", "@okaxis", "x@1bank"]) expect(zBillingSettings.safeParse({ billUpiId: bad }).success).toBe(false);
    for (const good of ["9845000001@ybl", "sri.lakshmi-1@okhdfcbank", "shop_1@paytm"]) expect(zBillingSettings.safeParse({ billUpiId: good }).success).toBe(true);
    expect(zBillingSettings.safeParse({ logoUrl: "https://evil.example/logo.png" }).success).toBe(false);
    expect(zBillingSettings.safeParse({ logoUrl: "/uploads/shops/1f2e-3d.png" }).success).toBe(true);
    expect(zBillingSettings.safeParse({ logoUrl: "/uploads/products/1.png" }).success).toBe(false);
  });

  it("only the owner can change them", async () => {
    const f = await fixture();
    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING" } });
    const cashier = asUser({ id: f.owner.id, role: "CASHIER", name: "Cashier" });
    await expect(updateBillingSettings(cashier, { billUpiId: "a@ybl" })).rejects.toMatchObject({ status: 403 });
  });

  it("marks loose items (kg, g, l, ml) so the bill asks for the weight", async () => {
    const f = await fixture();
    await db.shop.update({ where: { id: f.shop.id }, data: { mode: "BILLING", billingStyle: "PRODUCTS", isActive: false } });
    const owner = asUser({ ...f.owner, name: "Owner" });
    const cat = await addStockCategory(owner, { name: "Vegetables" });
    await addStockItem(owner, { categoryId: cat.id, name: "Tomato", unit: "kg", quantity: 20, sellPrice: 4000 });
    await addStockItem(owner, { categoryId: cat.id, name: "Oil", unit: "l", quantity: 5, sellPrice: 15000 });
    await addStockItem(owner, { categoryId: cat.id, name: "Soap", unit: "pcs", quantity: 50, sellPrice: 3500 });
    const byName = Object.fromEntries((await billingContext(owner)).catalog.map((i) => [i.name, i.measure]));
    expect(byName).toEqual({ Oil: "l", Soap: null, Tomato: "kg" });
  });

  it("builds a UPI pay link for the exact amount", () => {
    const link = upiPayLink({ upiId: "srilakshmi@okaxis", payee: "Sri Lakshmi Kirana", amountPaise: 24250 });
    expect(link).toBe("upi://pay?pa=srilakshmi%40okaxis&pn=Sri%20Lakshmi%20Kirana&am=242.50&cu=INR");
    expect(UPI_ID_RE.test("srilakshmi@okaxis")).toBe(true);
  });

  it("turns a logo into a printer raster and puts it above the bill text", () => {
    // 10×2 image: first row black, second row white.
    const px = new Array(10 * 2 * 4).fill(255);
    for (let x = 0; x < 10; x++) px.splice(x * 4, 3, 0, 0, 0);
    const r = rasterBytes(px, 10, 2);
    expect([...r.slice(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 2, 0, 2, 0]);
    expect([...r.slice(8)]).toEqual([0xff, 0xc0, 0x00, 0x00]);
    const bytes = receiptEscPos([{ text: "SHOP" }], r);
    expect([...bytes.slice(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x61, 1]);
    expect([...bytes.slice(5, 9)]).toEqual([0x1d, 0x76, 0x30, 0x00]);
  });
});

it("kitchen tickets for a thermal printer: plain letters, notes and cancelled items", () => {
  const text = Buffer.from(
    kotEscPos({ shopName: "Balaji", branchName: "Main", number: 7, tableName: "T4", at: "2026-12-28T12:00:00Z", by: "Ravi", items: [{ name: "Masala Dosa", quantity: 2, note: "less spicy" }, { name: "Tea", quantity: 1, note: null, cancelled: true }] }),
  ).toString("latin1");
  for (const s of ["KOT 7", "T4", "05:30 pm - Ravi", "2 x Masala Dosa", "> less spicy", "1 x Tea (CANCELLED)", "Balaji - Main"]) expect(text).toContain(s);
});

describe("receipt lines for loose items", () => {
  it("prints the unit with the quantity", async () => {
    const { receiptLines } = await import("@/lib/pos/receipt");
    const bill = { number: 1, localRef: "x", token: null, billedAt: "2026-12-14T08:00:00Z", cashierName: "Lakshmi", items: [{ name: "Tomato", variant: "per kg", quantity: 0.75, unitPrice: 4000 }, { name: "Atta", variant: "5 kg", quantity: 1, unitPrice: 25000 }], subtotal: 28000, discount: 0, total: 28000, paymentMode: "UPI", cashReceived: null };
    const text = receiptLines({ name: "Shop", address: "", phone: "", gstin: null, footer: null }, bill).map((l) => l.text).join("\n");
    expect(text).toContain("0.75 kg x 40.00");
    expect(text).not.toContain("per kg");
    expect(text).toContain("Atta (5 kg)");
  });
});
