import { describe, expect, it } from "vitest";
import { billErrorText, sendBills } from "@/lib/pos/sync";

const fail = (status: number, message = "no") => Object.assign(new Error(message), { status });
const bills = ["a", "bad", "c"].map((clientId) => ({ clientId }));
const ok = (bs: { clientId: string }[]) => bs.map((b, i) => ({ clientId: b.clientId, id: b.clientId, number: i + 1 }));

describe("sending bills", () => {
  it("sets aside only the refused bill and saves the others", async () => {
    const r = await sendBills(bills, async (bs) => {
      if (bs.some((b) => b.clientId === "bad")) throw fail(400, "too big");
      return ok(bs);
    });
    expect(r.saved.map((s) => s.clientId)).toEqual(["a", "c"]);
    expect([...r.refused]).toEqual([["bad", "too big"]]);
    expect(r.error).toBeNull();
  });
  it.each([401, 403, 429, 500, undefined])("refuses nothing on a login, server or connection problem (%s)", async (status) => {
    const r = await sendBills(bills, async () => {
      throw status ? fail(status) : new TypeError("Failed to fetch");
    });
    expect(r.saved).toEqual([]);
    expect(r.refused.size).toBe(0);
    expect(r.error).toBeTruthy();
  });
  it("keeps what was saved when the connection drops halfway", async () => {
    let n = 0;
    const r = await sendBills(bills, async (bs) => {
      if (n++ === 0) throw fail(400);
      if (bs[0].clientId === "bad") throw new TypeError("Failed to fetch");
      return ok(bs);
    });
    expect(r.saved.map((s) => s.clientId)).toEqual(["a"]);
    expect(r.refused.size).toBe(0);
  });
  it("explains errors in plain words", () => {
    expect(billErrorText("bills.0.items.0.unitPrice: Too big: expected number to be <=10000000")).toBe("An item's price is more than ₹1,00,000");
    expect(billErrorText("bills.0: The bill amount is too large")).toBe("The bill amount is too large");
    expect(billErrorText("Discount can't be more than the bill amount")).toBe("Discount can't be more than the bill amount");
  });
});
