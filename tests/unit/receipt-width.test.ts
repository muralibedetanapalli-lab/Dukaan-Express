import { describe, expect, it } from "vitest";
import { receiptEscPos, receiptLines } from "@/lib/pos/receipt";

const bill = (total: number) => ({
  number: 7, localRef: "ABCD1234", token: 7, billedAt: "2026-12-29T09:06:00.000Z", cashierName: "Balaji Owner",
  items: [{ name: "Andhra Kodi Kura (Boneless)", quantity: 1, unitPrice: total }],
  subtotal: total, discount: 0, total, paymentMode: "CASH", cashReceived: null,
});
const shop = { name: "Balaji Family Restaurant", address: "Address to be updated, Hyderabad 500001", phone: "9000000000", gstin: null, footer: null, nonGst: true };

describe("bill lines fit the paper", () => {
  for (const width of [32, 48])
    it(`${width} letters a line`, () => {
      const lines = receiptLines(shop, bill(12345600), width);
      for (const l of lines) expect(l.text.length * (l.big ? 2 : 1), l.text).toBeLessThanOrEqual(width);
      expect(lines.filter((l) => l.big).map((l) => l.text).join(" ")).toContain("Balaji Family Restaurant");
      expect(lines.find((l) => l.text.startsWith("TOTAL"))!.text).toHaveLength(width);
    });
  it("80 mm total is double height, not double width", () => {
    const total = receiptLines(shop, bill(30000), 48).filter((l) => l.text.startsWith("TOTAL"));
    expect([...receiptEscPos(total)].slice(8, 11)).toEqual([0x1d, 0x21, 0x01]);
  });
});
