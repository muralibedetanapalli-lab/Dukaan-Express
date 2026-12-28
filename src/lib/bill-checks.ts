/** Bill checks: the rules and words shared by the counter, the server and the owner's screen. */

/** What gets recorded for the owner. `label` is how it reads in the list. */
export const BILL_EVENTS = {
  DISCOUNT: "Discount given",
  TABLE_LOWER: "Table billed below its order",
  TABLE_DUPLICATE: "Tried to bill a table twice",
  TABLE_CLOSED: "Billed a cancelled table order",
  ITEM_REMOVED: "Item removed from a table's order",
  ITEM_CANCELLED: "Kitchen item cancelled",
  ORDER_CANCELLED: "Table order cancelled",
  KOT_PRINT: "Kitchen ticket printed by hand",
  HELD_REMOVED: "Bill on hold removed",
  HELD_LOWER: "Bill on hold lowered",
  HOLD_DUPLICATE: "Tried to bill a held bill twice",
  CART_CLEARED: "Bill cleared before saving",
  BILL_DROPPED: "Unsaved bill removed",
  REPRINT: "Bill printed again",
  BILL_CANCELLED: "Bill cancelled",
  REFUND: "Refund",
  REQUEST_REJECTED: "Request declined",
  DAY_RECLOSED: "Day close changed",
  NO_SHIFT: "Bill made without an open shift",
  SHIFT_DIFF: "Shift closed with a difference",
  CASH_IN: "Cash put in the drawer",
  CASH_OUT: "Cash taken out of the drawer",
  ACCESS_CHANGED: "Staff access changed",
  RULES_CHANGED: "Rules changed",
} as const;
export type BillEventType = keyof typeof BILL_EVENTS;

/** Events the counter reports itself (they happen only on the device). */
export const DEVICE_EVENTS = ["HELD_REMOVED", "CART_CLEARED", "BILL_DROPPED", "REPRINT", "KOT_PRINT"] as const;
export type DeviceEventType = (typeof DEVICE_EVENTS)[number];

/** Is this discount more than staff can give without asking? */
export const overDiscountLimit = (subtotal: number, discount: number, limitBps: number) => discount > 0 && discount * 10_000 > subtotal * limitBps;

type L = { name: string; variant?: string | null; quantity: number; unitPrice: number };
export type RemovedLine = { name: string; variant: string | null; ordered: number; billed: number; amount: number };

/**
 * What a table's bill leaves out of its order: items taken off, fewer of them, or a lower price. Other items added to
 * the bill don't make up for it.
 */
export function removedFromOrder(order: L[], bill: L[]): RemovedLine[] {
  const sum = (lines: L[]) => {
    const m = new Map<string, { name: string; variant: string | null; quantity: number; value: number }>();
    for (const l of lines) {
      const key = `${l.name}|${l.variant ?? ""}`;
      const x = m.get(key) ?? { name: l.name, variant: l.variant ?? null, quantity: 0, value: 0 };
      x.quantity += l.quantity;
      x.value += Math.round(l.quantity * l.unitPrice);
      m.set(key, x);
    }
    return m;
  };
  const billed = sum(bill);
  return [...sum(order)]
    .map(([key, o]) => ({ name: o.name, variant: o.variant, ordered: o.quantity, billed: billed.get(key)?.quantity ?? 0, amount: o.value - (billed.get(key)?.value ?? 0) }))
    .filter((x) => x.amount > 0);
}

/** One bill's items as a string, so an approval only fits the bill it was given for. */
export const billFingerprint = (lines: L[]) =>
  lines
    .map((l) => `${l.name}|${l.variant ?? ""}|${Math.round(l.quantity * 1000) / 1000}|${l.unitPrice}`)
    .sort()
    .join("\n");

/** The part of a bill given back for some of its items: their price, less their share of the bill's discount. */
export function refundForLines(bill: { subtotal: number; total: number }, lines: { lineTotal: number; quantity: number; refund: number }[]) {
  const gross = lines.reduce((s, l) => s + Math.round((l.lineTotal * l.refund) / l.quantity), 0);
  return bill.subtotal ? Math.round((gross * bill.total) / bill.subtotal) : 0;
}

export type BillDecision = "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";
