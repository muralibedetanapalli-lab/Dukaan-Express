import { bpsToPercent, formatINR } from "@/lib/money";

import type { Tone } from "@/components/shared/status-badge";

/** Display metadata for payout (ShopSettlement) statuses — shared by shop and admin screens. */
export const PAYOUT_STATUS: Record<string, { label: string; tone: Tone }> = {
  DEALER_REVIEW: { label: "With dealer", tone: "warning" },
  PENDING: { label: "Requested", tone: "warning" },
  PROCESSING: { label: "Processing", tone: "info" },
  PAID: { label: "Paid", tone: "success" },
  REJECTED: { label: "Declined", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const payoutStatus = (s: string) => PAYOUT_STATUS[s] ?? { label: s.toLowerCase(), tone: "neutral" as Tone };

export interface BankSnapshot {
  accountHolderName: string;
  accountLast4: string;
  ifsc: string;
  bankName?: string | null;
  upiId?: string | null;
}

/** How a Channel Partner's payout was worked out: "₹500 earned, ₹50 taken back, ₹22.50 TDS (5%)". */
export function payoutSum(p: { grossAmount: number | null; recoveredAmount: number; tdsAmount: number; tdsBps: number | null }) {
  return `${formatINR(p.grossAmount ?? 0)} earned${p.recoveredAmount ? `, ${formatINR(p.recoveredAmount)} taken back` : ""}, ${formatINR(p.tdsAmount)} TDS (${bpsToPercent(p.tdsBps ?? 0)})`;
}
