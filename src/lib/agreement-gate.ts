/**
 * Does the unsigned agreement keep the owner out of the shop panel?
 * Online shops always sign first. Billing-only shops wait only if they have an agreement to sign and the admin
 * hasn't opened billing without it (shops that signed up themselves have none).
 */
export const agreementBlocks = (shop: { mode: string; agreementAcceptedAt: Date | null; agreementSkippedAt: Date | null }, hasOpenAgreement: boolean) =>
  !shop.agreementAcceptedAt && (shop.mode !== "BILLING" || (hasOpenAgreement && !shop.agreementSkippedAt));
