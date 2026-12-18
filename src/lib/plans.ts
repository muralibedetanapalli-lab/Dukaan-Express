/**
 * The plans a shop can pick (shared by the server and the plan screen).
 * Prices are in paise, per year, before GST (18% is added at checkout). PAID is the custom plan the team sets up
 * for shops it onboards.
 */
export const PLAN_GST_BPS = 1800;
export type PlanKey = "FREE" | "STANDARD" | "PRO";
export type ShopPlanName = PlanKey | "PAID";

export interface PlanFeature {
  text: string;
  soon?: boolean; // listed, but not built yet
}

export interface PlanDef {
  key: PlanKey;
  name: string;
  tagline: string;
  pricePerYear: number; // paise, before GST
  inventory: boolean;
  accounts: boolean;
  /** Restaurant modules: tables, kitchen order tickets (KOT), waiter logins. */
  tables: boolean;
  kitchen: boolean;
  waiters: boolean;
  maxOutlets: number;
  maxStaff: number;
  features: PlanFeature[];
}

export const PLANS: Record<PlanKey, PlanDef> = {
  FREE: {
    key: "FREE",
    name: "Free",
    tagline: "Counter billing for one outlet",
    pricePerYear: 0,
    inventory: false,
    accounts: false,
    tables: false,
    kitchen: false,
    waiters: false,
    maxOutlets: 1,
    maxStaff: 1,
    features: [
      { text: "Counter billing: printed, WhatsApp and UPI QR bills" },
      { text: "Menu: your items and prices" },
      { text: "Khata (customer credit) and day close" },
      { text: "1 outlet and 1 staff login" },
    ],
  },
  STANDARD: {
    key: "STANDARD",
    name: "Standard",
    tagline: "Stock, profit & loss and a second outlet",
    pricePerYear: 6000_00,
    inventory: true,
    accounts: true,
    tables: false,
    kitchen: false,
    waiters: false,
    maxOutlets: 2,
    maxStaff: 5,
    features: [
      { text: "Everything in Free" },
      { text: "Inventory management: stock, purchases, wastage, transfers" },
      { text: "Accounts: profit & loss, expenses, Excel and PDF reports" },
      { text: "2 outlets and 5 staff logins" },
    ],
  },
  PRO: {
    key: "PRO",
    name: "Pro",
    tagline: "For restaurants",
    pricePerYear: 12000_00,
    inventory: true,
    accounts: true,
    tables: true,
    kitchen: true,
    waiters: true,
    maxOutlets: 5,
    maxStaff: 20,
    features: [
      { text: "Everything in Standard" },
      { text: "5 outlets and 20 staff logins" },
      { text: "Table management" },
      { text: "Kitchen KOT and kitchen screen" },
      { text: "Waiter management" },
      { text: "Live order updates", soon: true },
      { text: "Table QR ordering", soon: true },
      { text: "Automated WhatsApp bills", soon: true },
    ],
  },
};

/** What the owner pays for a year: price + 18% GST (paise). */
export function planCharge(key: PlanKey) {
  const base = PLANS[key].pricePerYear;
  const gst = Math.round((base * PLAN_GST_BPS) / 10_000);
  return { base, gst, total: base + gst };
}

export const PLAN_ORDER: PlanKey[] = ["FREE", "STANDARD", "PRO"];
export const isPlanKey = (p: string): p is PlanKey => p === "FREE" || p === "STANDARD" || p === "PRO";
export const planLabel = (p: ShopPlanName) => (p === "PAID" ? "Custom" : PLANS[p].name);
/** Higher number = more features. Custom plans sit above everything. */
export const planRank = (p: ShopPlanName) => (p === "PAID" ? 9 : PLAN_ORDER.indexOf(p));
