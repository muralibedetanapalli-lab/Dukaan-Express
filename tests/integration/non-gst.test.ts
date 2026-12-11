import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { addToCart, getCartView } from "@/server/services/cart";
import { placeOrder } from "@/server/services/order";
import { receiptLines } from "@/lib/pos/receipt";
import { fixture, resetDb } from "./helpers";

describe("shops billing without GST", () => {
  beforeEach(resetDb);

  it("adds no GST to online orders from a non-GST shop", async () => {
    const f = await fixture();
    await addToCart(f.customer.customerId, f.inv1.id, 2, false);
    const taxed = await placeOrder(f.customer, { addressId: f.customer.addressId, paymentMethod: "COD" });
    expect(taxed.taxAmount).toBeGreaterThan(0);

    await db.shop.update({ where: { id: f.shop.id }, data: { nonGst: true } });
    await addToCart(f.customer.customerId, f.inv1.id, 2, false);
    expect((await getCartView(f.customer.customerId, null)).quote?.taxAmount ?? 0).toBe(0);
    const order = await placeOrder(f.customer, { addressId: f.customer.addressId, paymentMethod: "COD" });
    expect(order.taxAmount).toBe(0);
    expect(order.total).toBe(taxed.total);
    const items = await db.orderItem.findMany({ where: { orderId: order.id } });
    expect(items.every((i) => i.taxRateBps === 0 && i.taxAmount === 0)).toBe(true);
  });

  it("prints a Bill of Supply without the GSTIN", () => {
    const bill = { number: 7, localRef: "x", token: null, billedAt: "2026-12-10T10:00:00Z", cashierName: "Ravi", items: [{ name: "Rice", quantity: 1, unitPrice: 5000 }], subtotal: 5000, discount: 0, total: 5000, paymentMode: "CASH", cashReceived: null, customerName: null, customerPhone: null };
    const shop = { name: "Corner Kirana", address: "Main Road", phone: "9845000001", gstin: "36ABCDE1234F1Z5", footer: null };
    const text = (nonGst: boolean) => receiptLines({ ...shop, nonGst }, bill as Parameters<typeof receiptLines>[1]).map((l) => l.text).join("\n");
    expect(text(false)).toContain("GSTIN: 36ABCDE1234F1Z5");
    expect(text(false)).not.toContain("BILL OF SUPPLY");
    expect(text(true)).not.toContain("GSTIN");
    expect(text(true)).toContain("BILL OF SUPPLY");
    expect(text(true)).toContain("No GST charged");
  });
});
