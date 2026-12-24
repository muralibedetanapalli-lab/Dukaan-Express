/** Refer & Earn bits shared by the server and the screens. */

/** Change this when the terms on /legal/referral-terms change. Each referrer's accepted version is kept. */
export const REFERRAL_TERMS_VERSION = "1.0";

export const REWARD_KIND = { NEW: "New plan", RENEWAL: "Renewal", UPGRADE: "Upgrade" } as const;
export const REWARD_STATUS = {
  PENDING: { label: "Being checked", tone: "warning" },
  APPROVED: { label: "Approved", tone: "info" },
  REJECTED: { label: "Not approved", tone: "danger" },
  PAID: { label: "Paid", tone: "success" },
} as const;
