/** Bills on hold: shared by the server, the counter and the tables. */

export const holdCode = (n: number) => `H${String(n).padStart(3, "0")}`;

/** What the counter needs to put a bill back on screen. */
export type HoldLine = {
  key: string;
  inventoryId: string | null;
  source: "inv" | "menu" | "stock" | null;
  name: string;
  variant: string | null;
  unitPrice: number;
  quantity: number;
  trackStock: boolean;
  stock: number;
  measure?: "kg" | "g" | "l" | "ml" | null;
};

/** Does this hold match a search? By number (h3, H003, 3), name, customer, mobile or table. */
export function holdMatches(h: { code: string; name: string; customerName: string | null; customerPhone: string | null; table: string | null }, search: string) {
  const s = search.trim().toLowerCase();
  if (!s) return true;
  const m = /^h?0*(\d{1,6})$/.exec(s);
  if (m && Number(h.code.slice(1)) === Number(m[1])) return true;
  return [h.code, h.name, h.customerName, h.customerPhone, h.table].some((x) => x?.toLowerCase().includes(s));
}
