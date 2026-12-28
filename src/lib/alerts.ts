/** Alerts: what the shop's owner can be warned about, and from what point. Shared by the server and the settings card. */

export const ALERT_RULES = {
  discounts: { label: "Discounts one person gives in a day", unit: "money", start: 100_000 },
  discountRate: { label: "Discounts as a share of one person's sales", unit: "percent", start: 10 },
  takenOff: { label: "Items and bills one person takes off in a day", unit: "count", start: 5 },
  refunds: { label: "Refunds and cancelled bills at an outlet in a day", unit: "money", start: 200_000 },
  reprints: { label: "The same bill printed again", unit: "count", start: 3 },
  approvals: { label: "Changes one manager approves in a day", unit: "count", start: 10 },
  cashDiff: { label: "Cash short or extra when a shift is counted", unit: "money", start: 10_000 },
  noShift: { label: "Bills made without an open shift", unit: "count", start: 1 },
} as const;
export type AlertRule = keyof typeof ALERT_RULES;
export const ALERT_KEYS = Object.keys(ALERT_RULES) as AlertRule[];

/** Money in paise, percent as a whole number, otherwise a count. null = this alert is off. */
export type AlertRules = Record<AlertRule, number | null>;

/** The shop's thresholds, with the starting value for any it hasn't set. */
export function alertRules(saved: unknown): AlertRules {
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<AlertRule, unknown>>;
  return Object.fromEntries(
    ALERT_KEYS.map((k) => {
      const v = s[k];
      return [k, v === null ? null : typeof v === "number" && v > 0 ? v : ALERT_RULES[k].start];
    }),
  ) as AlertRules;
}

/** 0 from the threshold, 1 from twice, 2 from four times…: raised again only when it has doubled. */
export const alertLevel = (value: number, threshold: number) => (value < threshold ? -1 : Math.floor(Math.log2(value / threshold) + 1e-9));

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const times = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** An alert in one line. `value` for cashDiff is signed: negative = short. */
export function alertText(a: { rule: string; value: number; staffName?: string | null; billNumber?: number | null }) {
  const who = a.staffName ?? "Someone";
  switch (a.rule as AlertRule) {
    case "discounts":
      return `${who} gave ${rupees(a.value)} of discounts in a day`;
    case "discountRate":
      return `${who}'s discounts came to ${a.value}% of their sales`;
    case "takenOff":
      return `${who} took off items or bills ${times(a.value, "time")} in a day`;
    case "refunds":
      return `${rupees(a.value)} of refunds and cancelled bills in a day`;
    case "reprints":
      return `Bill no. ${a.billNumber ?? "?"} was printed again ${times(a.value, "time")}`;
    case "approvals":
      return `${who} approved ${times(a.value, "change")} in a day`;
    case "cashDiff":
      return `${who}'s drawer was ${rupees(Math.abs(a.value))} ${a.value < 0 ? "short" : "over"}`;
    case "noShift":
      return `${who} made ${times(a.value, "bill")} without an open shift`;
    default:
      return a.rule;
  }
}
