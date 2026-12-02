import { z } from "zod";

/**
 * Seller agreement templates.
 * A template is plain text: a line starting with "#" begins a section (its title), every other line is a clause
 * ("- " in front is optional). {{placeholders}} are filled from the shop and from the details the admin enters
 * before sending (term, start date, fee…). A clause whose placeholders all come out empty is left out, so optional
 * clauses such as {{dealer_clause}} can sit on their own line.
 */

export const AGREEMENT_PLACEHOLDERS = {
  platform_name: "Brand, e.g. Dukaan Express",
  platform_entity: "Registered business name",
  platform_address: "Registered address",
  shop_name: "Shop name",
  shop_address: "Shop address",
  shop_gstin: "Shop GSTIN",
  owner_name: "Authorised person (the shop owner)",
  owner_email: "Owner email",
  owner_phone: "Owner mobile",
  agreement_no: "Agreement number",
  term: "Term, e.g. 2 years",
  start_date: "Start date",
  end_date: "End date",
  notice_days: "Notice period in days",
  fee: "Fee, e.g. ₹499 per month (or No fee)",
  fee_clause: "Payment terms sentence when there is a fee (empty when free)",
  commission: "Commission %, e.g. 10%",
  payout_days: "Payout working days",
  accept_minutes: "Minutes to accept an order",
  delivery_mode: "Delivery mode",
  delivery_terms: "Who delivers, as a sentence",
  delivery_fee_terms: "Delivery fee sentence",
  delivery_service: "“ and delivery” when riders deliver, else empty",
  cod_clause: "Cash on delivery sentence (empty if not applicable)",
  dealer_name: "Dealer who onboarded the shop",
  dealer_clause: "Dealer sentence (empty without a dealer)",
  jurisdiction: "Courts city",
  legal_url: "Link to the published terms",
  support_email: "Support email",
  support_phone: "Support phone",
} as const;
export type AgreementVar = keyof typeof AGREEMENT_PLACEHOLDERS;

const PH = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

export function unknownPlaceholders(template: string) {
  return [...new Set([...template.matchAll(PH)].map((m) => m[1]).filter((k) => !(k in AGREEMENT_PLACEHOLDERS)))];
}

export function renderAgreementTemplate(template: string, vars: Record<AgreementVar, string>) {
  const sections: { title: string; items: string[] }[] = [];
  let cur: { title: string; items: string[] } | null = null;
  for (const raw of template.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const filled = line.replace(PH, (_, k: string) => (k in vars ? vars[k as AgreementVar] : `{{${k}}}`)).trim();
    if (line.startsWith("#")) {
      cur = { title: filled.replace(/^#+\s*/, ""), items: [] };
      sections.push(cur);
      continue;
    }
    const item = filled.replace(/^[-*•]\s*/, "").trim();
    if (!item || /^[.,;:]*$/.test(item)) continue;
    if (!cur) sections.push((cur = { title: "Terms", items: [] }));
    cur.items.push(item);
  }
  return sections.filter((s) => s.items.length);
}

/** What the admin decides per shop before the agreement goes out. */
export const zAgreementDetails = z.object({
  termMonths: z.number().int().min(1).max(120),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a start date"),
  feeAmount: z.number().int().min(0).max(100_000_000), // paise; 0 = no fee
  feePeriod: z.enum(["MONTH", "QUARTER", "YEAR", "ONE_TIME"]),
  noticeDays: z.number().int().min(0).max(365),
  payoutDays: z.number().int().min(1).max(30),
  extraTerms: z.string().trim().max(5000),
});
export type AgreementDetails = z.infer<typeof zAgreementDetails>;

export const FEE_PERIOD_LABEL: Record<AgreementDetails["feePeriod"], string> = {
  MONTH: "per month",
  QUARTER: "per quarter",
  YEAR: "per year",
  ONE_TIME: "one-time",
};

export const termLabel = (months: number) =>
  months % 12 === 0 ? `${months / 12} year${months === 12 ? "" : "s"}` : `${months} month${months === 1 ? "" : "s"}`;

/** Last day of a term that starts on `start` (YYYY-MM-DD) and runs `months` months. */
export function termEnd(start: string, months: number) {
  const [y, m, d] = start.split("-").map(Number);
  const end = new Date(Date.UTC(y, m - 1 + months, d) - 86_400_000);
  return end.toISOString().slice(0, 10);
}

export const DEFAULT_ONLINE_TEMPLATE = `# 1. Parties and purpose
- This agreement is between {{platform_entity}} ("the Platform"), which operates {{platform_name}}, and the shop "{{shop_name}}" ("the Seller"), represented by its owner and authorised person, {{owner_name}}.
- The Seller lists and sells their goods to customers through {{platform_name}}. The Seller is the seller of record of those goods; the Platform provides the marketplace, payments{{delivery_service}}.
- {{dealer_clause}}

# 2. Term
- This agreement runs for {{term}}, from {{start_date}} to {{end_date}}. It renews for the same period unless either party gives {{notice_days}} days' written notice before it ends.

# 3. Seller obligations
- Give accurate business, contact, address and GST details and keep them up to date.
- Hold and keep valid every licence the business needs (for example GST, FSSAI for food, drug licence for medicines) and show them on request.
- List only genuine, safe, unexpired products with correct quantity, MRP and images. Never charge above the MRP. Do not list prohibited or counterfeit goods.
- Keep stock, prices and opening hours up to date in the Dukaan Partner app.
- Use customer details only to fulfil that order. Never use them for marketing or share them with anyone.

# 4. Orders and delivery
- Accept or reject each new order within {{accept_minutes}} minutes, otherwise it is rejected automatically. Frequent rejections may lead to the shop being paused.
- Prepare and pack orders promptly with the correct items. If an item is unavailable, propose a modification in the app instead of substituting without consent.
- Delivery mode: {{delivery_mode}}. {{delivery_terms}}
- {{delivery_fee_terms}}

# 5. Commission, fees and earnings
- For each delivered order the Platform keeps a commission of {{commission}} of the item value after coupons. The rest is the Seller's earning.
- {{cod_clause}}
- Earnings from cancelled, rejected or fully refunded orders are not payable. A refund after delivery caused by the Seller may be recovered from future earnings.
- The Platform may change the commission rate with 15 days' notice in the shop panel.
- {{fee_clause}}

# 6. Payouts
- The Seller adds a bank account in their own or their business's name. It is stored encrypted.
- The Seller can request a payout of the available balance at any time. Approved payouts are transferred within {{payout_days}} working days by IMPS, NEFT, RTGS or UPI, with the reference (UTR) recorded.
- Payouts may be held if bank details do not match, fraud is suspected, or customer complaints are unresolved; the reason is shared.
- The Seller is responsible for their own income tax and GST filings. TCS/TDS is collected or deducted where the law requires.

# 7. Suspension and termination
- The Platform may pause or remove the shop for breach of this agreement, poor service, customer safety concerns or legal requirements.
- The Seller may stop selling at any time by telling the Platform. Earnings for delivered orders remain payable, less amounts owed to customers or the Platform.

# 8. General
- This agreement is in addition to the {{platform_name}} Terms of Use and Seller Terms published at {{legal_url}}, which the Seller also accepts.
- It is signed electronically by the authorised person, who confirms with a one-time code sent to {{owner_email}}. The date, time and IP address of signing are recorded.
- It is governed by Indian law, and the courts at {{jurisdiction}} have jurisdiction.
- Seller support: {{support_email}}, {{support_phone}}.
`;

export const DEFAULT_BILLING_TEMPLATE = `# 1. Parties and purpose
- This agreement is between {{platform_entity}} ("the Platform"), which operates {{platform_name}}, and the shop "{{shop_name}}" ("the Shop"), represented by its owner and authorised person, {{owner_name}}.
- The Platform provides the Shop with {{platform_name}} counter billing: billing and receipts, printing, inventory, expenses and reports, in the Dukaan Partner app and on the web.
- {{dealer_clause}}

# 2. Term
- This agreement runs for {{term}}, from {{start_date}} to {{end_date}}. It renews for the same period unless either party gives {{notice_days}} days' written notice before it ends.

# 3. Fees
- Software fee: {{fee}}.
- {{fee_clause}}

# 4. Shop responsibilities
- The Shop is responsible for the prices, taxes (such as GST) and details on its bills, and for keeping its own registrations valid.
- Keep login details and cashier accounts secure. The Shop is responsible for what is done with its accounts.
- Bills made without internet are saved on the device and sent when it reconnects. Connect regularly so bills are not lost if a device is lost or reset.
- Use the software lawfully and do not issue false bills.

# 5. Data
- The Shop's bills, items, stock and expenses belong to the Shop. The Platform stores them securely and uses them only to provide the service.
- The Shop can download its reports at any time. On request after this agreement ends, the Platform shares an export of the Shop's data.

# 6. Service
- The Platform keeps the software available and fixes problems within a reasonable time, but does not promise it will never be interrupted. Billing keeps working without internet on a device where it was opened before.
- The Platform is not liable for indirect losses.

# 7. Suspension and termination
- The Platform may suspend access for unpaid fees, misuse or legal requirements.
- Either party may end this agreement with {{notice_days}} days' written notice.

# 8. General
- This agreement is in addition to the {{platform_name}} Terms of Use published at {{legal_url}}, which the Shop also accepts.
- It is signed electronically by the authorised person, who confirms with a one-time code sent to {{owner_email}}. The date, time and IP address of signing are recorded.
- It is governed by Indian law, and the courts at {{jurisdiction}} have jurisdiction.
- Support: {{support_email}}, {{support_phone}}.
`;
