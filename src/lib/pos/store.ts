"use client";

/**
 * On-device storage for offline billing (per shop, in this browser / app):
 * - the last billing context (shop details + catalogue) so the screen works without internet,
 * - bills waiting to be sent to the server, and the last few receipts,
 * - the day's token counter.
 * Everything is best-effort: storage can be unavailable (private mode) and the screen still works online.
 */

export type QueuedBill = {
  clientId: string;
  /** Branch it was made at (absent on bills queued by an older version: the server uses the current branch). */
  branchId?: string | null;
  billedAt: string;
  token: number | null;
  items: { inventoryId: string | null; menuItemId?: string | null; stockItemId?: string | null; name: string; variant: string | null; quantity: number; unitPrice: number }[];
  discount: number;
  paymentMode: "CASH" | "UPI" | "CARD" | "OTHER" | "CREDIT";
  cashReceived: number | null;
  /** Khata bills: the customer (known id, or a new one by name/mobile) and anything paid now. */
  khata?: { customerId: string | null; name: string; phone: string | null; paidNow: number; paidMode: "CASH" | "UPI" } | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Billing a table's running order: the server closes the order when this bill syncs. */
  tableOrderId?: string | null;
  /** It was on hold: the server closes the hold with this bill. */
  holdId?: string | null;
  /** Why there's a discount or a table's bill is below its order, and the owner's approval for it. */
  adjustReason?: string | null;
  approvalId?: string | null;
  /** true: made without internet. false: the shop's bill checks were followed. Left out: bill checks are off here. */
  offline?: boolean;
  // local only
  subtotal: number;
  total: number;
  cashierName: string;
  error?: string;
};
export type RecentBill = QueuedBill & { number: number | null; id: string | null };

const k = (shopId: string, what: string) => `dx_pos_${what}_${shopId}`;
function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* full or unavailable */
  }
}

export const loadContext = <T>(shopId: string) => read<T | null>(k(shopId, "ctx"), null);
export const saveContext = (shopId: string, ctx: unknown) => write(k(shopId, "ctx"), ctx);
export const lastShopId = () => read<string | null>("dx_pos_last_shop", null);
export const rememberShop = (shopId: string) => write("dx_pos_last_shop", shopId);

export const loadQueue = (shopId: string) => read<QueuedBill[]>(k(shopId, "queue"), []);
export const saveQueue = (shopId: string, q: QueuedBill[]) => write(k(shopId, "queue"), q);

export const loadRecent = (shopId: string) => read<RecentBill[]>(k(shopId, "recent"), []);
export function pushRecent(shopId: string, b: RecentBill) {
  const list = [b, ...loadRecent(shopId).filter((x) => x.clientId !== b.clientId)].slice(0, 30);
  write(k(shopId, "recent"), list);
}
export function markRecentSynced(shopId: string, saved: { clientId: string; id: string; number: number }[]) {
  const map = new Map(saved.map((s) => [s.clientId, s]));
  write(
    k(shopId, "recent"),
    loadRecent(shopId).map((r) => (map.has(r.clientId) ? { ...r, id: map.get(r.clientId)!.id, number: map.get(r.clientId)!.number } : r)),
  );
}

/** Next token for today: continues from the higher of this device's count and the server's. */
export function nextToken(shopId: string, today: string, serverLast: number) {
  const t = read<{ date: string; n: number }>(k(shopId, "token"), { date: today, n: 0 });
  const n = Math.max(t.date === today ? t.n : 0, serverLast) + 1;
  write(k(shopId, "token"), { date: today, n });
  return n;
}

export const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export const newClientId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Bills put on hold here that the server doesn't have yet (no internet, or made by an older version of the app). They
 * move to the server as soon as they can, and get their number there. Per shop and branch.
 */
export type HeldBill<L = unknown> = {
  id: string;
  heldAt: string;
  lines: L[];
  discount: string;
  label: string;
  name?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  branchId?: string | null;
  /** Put back after being resumed: the hold on the server it belongs to. */
  serverId?: string | null;
  serverVersion?: number;
};
export const loadHeld = <L>(key: string) => read<HeldBill<L>[]>(k(key, "held"), []);
export const saveHeld = <L>(key: string, held: HeldBill<L>[]) => write(k(key, "held"), held);

/** The outlet's holds as last seen, so the ones made here can be billed without internet. */
export const loadServerHolds = <H>(key: string) => read<H[]>(k(key, "holds"), []);
export const saveServerHolds = <H>(key: string, holds: H[]) => write(k(key, "holds"), holds);
