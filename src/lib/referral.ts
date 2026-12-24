import { z } from "zod";

/** Refer & Earn bits shared by the server and the screens. */

/** Change this when the terms on /legal/referral-terms change. Each referrer's accepted version is kept. */
export const REFERRAL_TERMS_VERSION = "1.1";

export const REWARD_KIND = { NEW: "New plan", RENEWAL: "Renewal", UPGRADE: "Upgrade", CUSTOM: "Custom deal" } as const;
export const REWARD_STATUS = {
  PENDING: { label: "Being checked", tone: "warning" },
  APPROVED: { label: "Approved", tone: "info" },
  REJECTED: { label: "Not approved", tone: "danger" },
  PAID: { label: "Paid", tone: "success" },
} as const;

export const CHANNEL_STATUS = {
  SUBMITTED: { label: "Being reviewed", tone: "warning" },
  AGREEMENT_SENT: { label: "Waiting for signature", tone: "info" },
  ACTIVE: { label: "Channel Partner", tone: "success" },
  DECLINED: { label: "Declined", tone: "danger" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral" },
  ENDED: { label: "Ended", tone: "neutral" },
} as const;

/** What the admin fills in for a Channel Partner agreement. */
export const zChannelDetails = z.object({
  territory: z.string().trim().min(3, "Enter the territory").max(200),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a start date"),
  termMonths: z.number().int().min(1).max(120),
  noticeDays: z.number().int().min(0).max(365),
  /** Share of our commission on orders their shops deliver. */
  shareBps: z.number().int().min(0).max(10_000).default(2000),
  commercialTerms: z.string().trim().min(10, "Enter the commercial terms").max(4000),
  extraTerms: z.string().max(4000).default(""),
});
export type ChannelDetails = z.infer<typeof zChannelDetails>;
