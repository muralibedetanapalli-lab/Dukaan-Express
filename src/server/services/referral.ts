import "server-only";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { db } from "@/server/db";
import type { Prisma, ReferralRewardKind } from "@/generated/prisma/client";
import { hashPassword, passwordPolicy } from "@/server/auth/password";
import type { SessionUser } from "@/server/auth/session";
import { decryptField, encryptField, hashField } from "@/server/crypto";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import { zPhone } from "@/server/http";
import { applyBps, formatINR } from "@/lib/money";
import { planRank, type ShopPlanName } from "@/lib/plans";
import { REFERRAL_TERMS_VERSION } from "@/lib/referral";
import { assertVerifiedEmail, normaliseEmail } from "./auth";
import { audit } from "./audit";
import { notifyAdmins, notifyUsers } from "./notification";
import { PAYOUT_METHODS, zBankInput, type BankInput, type BankView } from "./payout";
import { erpReceiptsFor } from "./erp-invoices";
import { getSettings } from "./settings";
import { sendWelcome } from "./welcome";

/**
 * Refer & Earn.
 * - Anyone can join: a new REFERRER login, or a shop owner with their own login. Each gets a code.
 * - A shop that signs up with the code is tied to that referrer. Only the admin can change it.
 * - Each time a referred shop pays for a yearly plan online, one reward is created (amount fixed then): the first plan,
 *   every renewal, and for an upgrade the difference between the two plans.
 * - Custom deals (plan PAID) are invoiced and paid in Veloft One: each payment received there earns a % of it before GST.
 * - The admin approves a reward once the refund window is over, then transfers the money and records the UTR and TDS.
 * - If a shop is refunded after its reward was paid, the reward is taken back from the referrer's next payout.
 * Closing the programme stops new joins and codes; shops already referred keep earning for their referrer.
 * Rewards come only from shops referred directly; bringing in other referrers earns nothing.
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });

// ───────────────────────────── Codes and joining ─────────────────────────────

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const newCode = () => `DX${Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join("")}`;
export const cleanCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

export async function referralOpen() {
  return (await getSettings()).referral.enabled;
}
async function requireOpen() {
  if (!(await referralOpen())) throw forbidden("Refer & Earn isn't open yet");
}

/** The active referrer behind a code. While the programme is closed codes are ignored (null). */
export async function partnerForCode(raw: string) {
  if (!(await referralOpen())) return null;
  const p = await db.referralPartner.findUnique({ where: { code: cleanCode(raw) }, include: { user: { select: { name: true, status: true, deletedAt: true } } } });
  if (!p || p.status !== "ACTIVE" || p.user.status !== "ACTIVE" || p.user.deletedAt) throw badRequest("This referral code isn't valid. Check it, or leave it empty.");
  return p;
}

const uniqueClash = (e: unknown) => !!e && typeof e === "object" && "code" in e && e.code === "P2002";

/** Create the referrer record with a fresh code. */
async function createPartner(tx: Prisma.TransactionClient, userId: string) {
  for (;;) {
    const code = newCode();
    if (await tx.referralPartner.findUnique({ where: { code }, select: { id: true } })) continue;
    return tx.referralPartner.create({ data: { userId, code, termsVersion: REFERRAL_TERMS_VERSION, termsAcceptedAt: new Date() } });
  }
}

export const zReferrerSignup = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  phone: zPhone,
  email: z.email().max(120),
  password: z.string().min(8).max(100),
  verificationToken: z.string().min(10).max(2000),
  acceptTerms: z.literal(true, { error: "Accept the Refer & Earn terms to join" }),
});

export async function signupReferrer(input: z.infer<typeof zReferrerSignup>, ip: string) {
  await requireOpen();
  const email = normaliseEmail(input.email);
  await assertVerifiedEmail(email, input.verificationToken);
  if (!passwordPolicy.test(input.password)) throw badRequest(passwordPolicy.message);
  if (await db.user.findFirst({ where: { OR: [{ email }, { phone: input.phone }] }, select: { id: true } })) {
    throw conflict("This email or mobile number already has an account. Shop owners can join from Refer & Earn in the shop menu.");
  }
  const passwordHash = await hashPassword(input.password);
  const user = await db
    .$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { role: "REFERRER", name: input.name, email, phone: input.phone, passwordHash, emailVerifiedAt: new Date(), lastLoginAt: new Date() },
      });
      await createPartner(tx, u.id);
      return u;
    })
    .catch((e: unknown) => {
      if (uniqueClash(e)) throw conflict("This email or mobile number is already registered");
      throw e;
    });
  await audit({ id: user.id, role: "REFERRER" }, "referral.join", "User", user.id, { ip, after: { termsVersion: REFERRAL_TERMS_VERSION } });
  await sendWelcome(user.id, null).catch(() => undefined);
  return user;
}

/** A shop owner joins with the login they already have. */
export async function joinReferrals(user: SessionUser) {
  await requireOpen();
  if (user.role !== "SHOP_OWNER") throw forbidden("Only shop owners can join with this login");
  if (await db.referralPartner.findUnique({ where: { userId: user.id }, select: { id: true } })) throw conflict("You've already joined");
  const p = await db.$transaction((tx) => createPartner(tx, user.id)).catch((e: unknown) => {
    if (uniqueClash(e)) throw conflict("You've already joined");
    throw e;
  });
  await audit(actorOf(user), "referral.join", "User", user.id, { after: { termsVersion: REFERRAL_TERMS_VERSION } });
  return { code: p.code };
}

export const partnerOf = (userId: string) => db.referralPartner.findUnique({ where: { userId } });
async function requirePartner(user: SessionUser) {
  const p = await partnerOf(user.id);
  if (!p) throw forbidden("Join Refer & Earn first");
  return p;
}

export async function notifyReferred(partnerId: string, shopName: string) {
  const p = await db.referralPartner.findUniqueOrThrow({ where: { id: partnerId }, select: { userId: true } });
  await notifyUsers([p.userId], { type: "PAYOUT", title: "A shop joined with your code", body: `${shopName} signed up. You earn when they buy a yearly plan.`, link: "/refer" });
}

// ───────────────────────────── PAN and bank account ─────────────────────────────

export const zPan = z.object({
  pan: z
    .string()
    .transform((v) => v.toUpperCase().replace(/\s/g, ""))
    .pipe(z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/, "Enter a valid 10-character PAN, e.g. ABCDE1234F")),
});

export async function savePan(user: SessionUser, pan: string) {
  const p = await requirePartner(user);
  await db.referralPartner.update({ where: { id: p.id }, data: { panEnc: encryptField(pan), panHash: hashField(pan), panLast4: pan.slice(-4) } });
  await audit(actorOf(user), p.panEnc ? "referral.pan_update" : "referral.pan_add", "ReferralPartner", p.id, { before: { panLast4: p.panLast4 }, after: { panLast4: pan.slice(-4) } });
  return { panLast4: pan.slice(-4) };
}

type BankFields = Pick<Prisma.ReferralPartnerGetPayload<object>, "accountHolderName" | "accountLast4" | "ifsc" | "bankName" | "upiId" | "bankUpdatedAt">;
export const referralBank = (p: BankFields): BankView | null =>
  p.accountLast4 && p.ifsc && p.accountHolderName
    ? { accountHolderName: p.accountHolderName, accountNumberMasked: `•••• ${p.accountLast4}`, accountLast4: p.accountLast4, ifsc: p.ifsc, bankName: p.bankName, upiId: p.upiId, updatedAt: p.bankUpdatedAt ?? new Date() }
    : null;

export { zBankInput };
export async function saveReferralBank(user: SessionUser, input: BankInput) {
  const p = await requirePartner(user);
  const saved = await db.referralPartner.update({
    where: { id: p.id },
    data: {
      accountHolderName: input.accountHolderName,
      accountNumberEnc: encryptField(input.accountNumber),
      accountHash: hashField(input.accountNumber),
      accountLast4: input.accountNumber.slice(-4),
      ifsc: input.ifsc,
      bankName: input.bankName || null,
      upiId: input.upiId || null,
      bankUpdatedAt: new Date(),
    },
  });
  await audit(actorOf(user), p.accountLast4 ? "bank_account.update" : "bank_account.create", "ReferralPartner", p.id, {
    before: p.accountLast4 ? { ifsc: p.ifsc, accountLast4: p.accountLast4 } : undefined,
    after: { ifsc: saved.ifsc, accountLast4: saved.accountLast4 },
  });
  if (p.accountLast4) {
    await notifyAdmins({ type: "PAYOUT", title: "Referrer bank details changed", body: `${user.name ?? "Referrer"}: now ${saved.ifsc} •••• ${saved.accountLast4}`, link: "/admin/referrals" }).catch(() => undefined);
  }
  return referralBank(saved);
}

// ───────────────────────────── Rewards ─────────────────────────────

/** What a purchase earns, from the purchases before it. */
export function rewardFor(
  plan: ShopPlanName,
  earlier: { plan: ShopPlanName; validUntil: Date | null }[],
  paidAt: Date,
  rates: { standardReward: number; proReward: number },
): { kind: ReferralRewardKind; amount: number } {
  const rate = (p: ShopPlanName) => (p === "PRO" ? rates.proReward : p === "STANDARD" ? rates.standardReward : 0);
  // The plan the shop was still on when it paid.
  const running = earlier.filter((e) => e.validUntil && e.validUntil > paidAt).sort((a, b) => planRank(b.plan) - planRank(a.plan))[0];
  if (running && planRank(plan) > planRank(running.plan)) return { kind: "UPGRADE", amount: Math.max(0, rate(plan) - rate(running.plan)) };
  return { kind: earlier.length ? "RENEWAL" : "NEW", amount: rate(plan) };
}

/** Create the reward for a paid plan purchase, once. Nothing happens for shops nobody referred. */
export async function rewardForPurchase(purchaseId: string) {
  const settings = (await getSettings()).referral;
  const p = await db.planPurchase.findUnique({
    where: { id: purchaseId },
    include: { referralReward: { select: { id: true } }, shop: { select: { id: true, name: true, referredAt: true, owner: { select: { userId: true } }, referredBy: { select: { id: true, userId: true } } } } },
  });
  if (!p || p.status !== "PAID" || !p.paidAt || p.refundedAt || p.referralReward || !p.shop.referredBy) return null;
  // Only payments made after the shop was tied to the referrer count, and never one's own shop.
  if (p.shop.referredAt && p.paidAt < p.shop.referredAt) return null;
  if (p.shop.owner?.userId === p.shop.referredBy.userId) return null;
  const earlier = await db.planPurchase.findMany({ where: { shopId: p.shopId, status: "PAID", refundedAt: null, id: { not: p.id }, paidAt: { lte: p.paidAt } }, select: { plan: true, validUntil: true } });
  const { kind, amount } = rewardFor(p.plan, earlier, p.paidAt, settings);
  if (amount <= 0) return null;
  // Never before the shop's money-back period is over.
  const eligibleAt = new Date(Math.max(p.paidAt.getTime() + settings.holdDays * 86400_000, p.refundableUntil?.getTime() ?? 0));
  const reward = await db.referralReward
    .create({
      data: {
        partnerId: p.shop.referredBy.id,
        shopId: p.shopId,
        planPurchaseId: p.id,
        kind,
        plan: p.plan,
        amount,
        eligibleAt,
      },
    })
    .catch((e: unknown) => {
      if (uniqueClash(e)) return null; // created at the same moment by the webhook
      throw e;
    });
  if (!reward) return null;
  await notifyUsers([p.shop.referredBy.userId], {
    type: "PAYOUT",
    title: `You earned ${formatINR(amount)}`,
    body: `${p.shop.name} ${kind === "RENEWAL" ? "renewed its plan" : kind === "UPGRADE" ? "upgraded its plan" : "bought a plan"}. We can approve it from ${eligibleAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}.`,
    link: "/refer",
  }).catch(() => undefined);
  return reward;
}

// ───────────────────────────── Custom deals (paid in Veloft One) ─────────────────────────────

const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const customReward = (base: number, excluded: number, rateBps: number) => applyBps(Math.max(0, base - excluded), rateBps);
let lastSync = 0;

/**
 * Create a reward for every payment received for a custom deal of a referred shop, and follow later refunds:
 * not paid out yet → the reward shrinks (an approved one goes back for approval) or is refused;
 * already paid → the difference is taken back from the next payout.
 * Cron runs it at most every 30 minutes; the admin can run it now.
 */
export async function syncCustomDeals(opts: { force?: boolean; receipts?: typeof erpReceiptsFor } = {}) {
  if (!opts.force && Date.now() - lastSync < 30 * 60_000) return { shops: 0, added: 0, changed: 0, error: null };
  lastSync = Date.now();
  const load = opts.receipts ?? erpReceiptsFor;
  const settings = (await getSettings()).referral;
  const shops = await db.shop.findMany({
    where: { deletedAt: null, OR: [{ plan: "PAID", referredById: { not: null } }, { referralRewards: { some: { kind: "CUSTOM" } } }] },
    select: { id: true, name: true, plan: true, ownerId: true, referredAt: true, owner: { select: { userId: true, _count: { select: { shops: true } } } }, referredBy: { select: { id: true, userId: true } } },
  });
  let added = 0;
  let changed = 0;
  let error: string | null = null;
  for (const s of shops) {
    // Invoices made out to the owner can't be told apart when they have several shops, so only the shop's own count then.
    const r = await load({ id: s.id, ownerId: s.owner?._count.shops === 1 ? s.ownerId : null });
    if (r.error) {
      error = r.error;
      break; // the ERP is down: try again next time
    }
    const known = await db.referralReward.findMany({ where: { shopId: s.id, kind: "CUSTOM" }, include: { partner: { select: { userId: true } } } });
    for (const x of r.items) {
      const have = known.find((k) => k.sourceKey === x.id);
      if (have) {
        if (await followReceipt(have, x.net, s.name)) changed++;
        continue;
      }
      if (s.plan !== "PAID" || !s.referredBy || !s.referredAt || x.net <= 0) continue;
      if (x.date < istDay(s.referredAt) || s.owner?.userId === s.referredBy.userId) continue;
      const amount = customReward(x.net, 0, settings.customBps);
      if (amount <= 0) continue;
      const paidOn = new Date(`${x.date}T00:00:00+05:30`);
      const made = await db.referralReward
        .create({
          data: {
            partnerId: s.referredBy.id,
            shopId: s.id,
            kind: "CUSTOM",
            plan: "PAID",
            amount,
            eligibleAt: new Date(paidOn.getTime() + settings.holdDays * 86400_000),
            sourceKey: x.id,
            receiptNumber: x.number,
            invoiceNumber: x.invoiceNumber,
            description: x.description,
            paidOn,
            receivedAmount: x.amount,
            baseAmount: x.net,
            rateBps: settings.customBps,
          },
        })
        .catch((e: unknown) => {
          if (uniqueClash(e)) return null; // another run made it
          throw e;
        });
      if (!made) continue;
      added++;
      await notifyUsers([s.referredBy.userId], { type: "PAYOUT", title: `You earned ${formatINR(amount)}`, body: `${s.name} made a payment for its custom plan. We'll check it before we approve it.`, link: "/refer" }).catch(() => undefined);
    }
    for (const k of known) {
      if (k.sourceKey && r.voidedPaymentIds.includes(k.sourceKey.split(":")[0]) && (await followReceipt(k, 0, s.name))) changed++;
    }
  }
  return { shops: shops.length, added, changed, error };
}

/** The payment behind a custom-deal reward is now worth `net`. Returns true when the reward changed. */
async function followReceipt(r: Prisma.ReferralRewardGetPayload<{ include: { partner: { select: { userId: true } } } }>, net: number, shopName: string) {
  if (r.status === "REJECTED" || net === r.baseAmount) return false;
  const amount = customReward(net, r.excludedAmount, r.rateBps ?? 0);
  const why = net === 0 ? `Payment ${r.receiptNumber} was cancelled or refunded` : `Part of payment ${r.receiptNumber} was refunded`;
  if (r.status !== "PAID") {
    const done = await db.referralReward.updateMany({
      where: { id: r.id, status: r.status, payoutId: null, baseAmount: r.baseAmount },
      data: amount > 0 ? { baseAmount: net, amount, status: "PENDING", decidedAt: null, decidedById: null } : { baseAmount: net, status: "REJECTED", decidedAt: new Date(), reason: why },
    });
    if (done.count !== 1) return false;
  } else {
    const back = r.amount - amount;
    // Nothing more to take back, or an earlier part was already deducted from a payout: leave it to the admin.
    if (back <= (r.reversedAt ? (r.reversedAmount ?? r.amount) : 0) || r.recoveredInId) return false;
    const done = await db.referralReward.updateMany({ where: { id: r.id, status: "PAID", recoveredInId: null, baseAmount: r.baseAmount }, data: { baseAmount: net, reversedAt: r.reversedAt ?? new Date(), reversedAmount: back, reason: why } });
    if (done.count !== 1) return false;
    await notifyAdmins({ type: "PAYOUT", title: "Referral reward taken back", body: `${formatINR(back)} for ${shopName}: ${why.toLowerCase()}. It will be deducted from the next payout.`, link: "/admin/referrals" }).catch(() => undefined);
  }
  await audit({ id: null, role: "SYSTEM" }, "referral.payment_changed", "ReferralReward", r.id, { before: { base: r.baseAmount, amount: r.amount, status: r.status }, after: { base: net, amount, why } });
  await notifyUsers([r.partner.userId], { type: "PAYOUT", title: "A reward changed", body: `${shopName}: ${why.toLowerCase()}.`, link: "/refer" }).catch(() => undefined);
  return true;
}

/**
 * The plan a reward was for was refunded: refuse the reward, or take it back from the next payout if it was paid.
 * When the shop had already upgraded, that reward was only the difference, so the first one stays.
 */
export async function cancelRewardForRefund(tx: Prisma.TransactionClient, purchaseId: string) {
  const r = await tx.referralReward.findUnique({ where: { planPurchaseId: purchaseId }, include: { partner: { select: { userId: true } }, shop: { select: { name: true } } } });
  if (!r) return null;
  if (await tx.referralReward.count({ where: { shopId: r.shopId, kind: "UPGRADE", status: { not: "REJECTED" }, createdAt: { gt: r.createdAt }, planPurchase: { refundedAt: null } } })) return null;
  const reason = "The shop's plan was refunded";
  const unpaid = await tx.referralReward.updateMany({ where: { id: r.id, status: { in: ["PENDING", "APPROVED"] }, payoutId: null }, data: { status: "REJECTED", decidedAt: new Date(), reason } });
  const paid = unpaid.count ? { count: 0 } : await tx.referralReward.updateMany({ where: { id: r.id, status: "PAID", reversedAt: null }, data: { reversedAt: new Date(), reversedAmount: r.amount, reason } });
  if (!unpaid.count && !paid.count) return null;
  return {
    notify: () =>
      notifyUsers([r.partner.userId], {
        type: "PAYOUT",
        title: paid.count ? "Reward taken back" : "Reward cancelled",
        body: `${r.shop.name}'s plan was refunded, so ${formatINR(r.amount)} ${paid.count ? "will be deducted from your next payout" : "won't be paid"}.`,
        link: "/refer",
      }).catch(() => undefined),
  };
}

/** Paid shops that count towards Regional Channel Partner: at least one approved reward that wasn't fully taken back. */
export async function paidShops(partnerId: string) {
  const rows = await db.referralReward.findMany({ where: { partnerId, status: { in: ["APPROVED", "PAID"] } }, select: { shopId: true, amount: true, reversedAt: true, reversedAmount: true } });
  return new Set(rows.filter((r) => !r.reversedAt || takenBack(r) < r.amount).map((r) => r.shopId)).size;
}

/** What is taken back of a reversed reward. */
export const takenBack = (r: { amount: number; reversedAmount: number | null }) => r.reversedAmount ?? r.amount;

/** Cron: rewards that couldn't be created when the shop paid (last 60 days). */
export async function addMissedRewards(now = new Date()) {
  const rows = await db.planPurchase.findMany({
    where: { status: "PAID", refundedAt: null, paidAt: { gt: new Date(now.getTime() - 60 * 86400_000) }, referralReward: null, shop: { referredById: { not: null } } },
    select: { id: true },
    take: 200,
  });
  let added = 0;
  for (const r of rows) if (await rewardForPurchase(r.id)) added++;
  return added;
}

// ───────────────────────────── The referrer's screen ─────────────────────────────

export async function referralOverview(userId: string) {
  const p = await db.referralPartner.findUnique({ where: { userId } });
  if (!p) return null;
  const [shops, rewards, payouts, sums, toRecover] = await Promise.all([
    db.shop.findMany({
      where: { referredById: p.id, deletedAt: null },
      orderBy: { referredAt: "desc" },
      take: 200,
      select: { id: true }, // what the referrer sees of a shop comes from referral-renewals.ts
    }),
    db.referralReward.findMany({ where: { partnerId: p.id }, orderBy: { createdAt: "desc" }, take: 100, include: { shop: { select: { name: true } } } }),
    db.referralPayout.findMany({ where: { partnerId: p.id }, orderBy: { paidAt: "desc" }, take: 50 }),
    db.referralReward.groupBy({ by: ["status"], where: { partnerId: p.id }, _sum: { amount: true } }),
    db.referralReward.findMany({ where: { partnerId: p.id, reversedAt: { not: null }, recoveredInId: null }, select: { amount: true, reversedAmount: true } }),
  ]);
  const paid = await db.referralPayout.aggregate({ where: { partnerId: p.id }, _sum: { netAmount: true, tdsAmount: true } });
  const sum = (s: string) => sums.find((x) => x.status === s)?._sum.amount ?? 0;
  return {
    partner: { id: p.id, code: p.code, status: p.status, suspendReason: p.suspendReason, panLast4: p.panLast4, bank: referralBank(p) },
    totals: { pending: sum("PENDING"), approved: sum("APPROVED"), toRecover: toRecover.reduce((s, r) => s + takenBack(r), 0), paidNet: paid._sum.netAmount ?? 0, tds: paid._sum.tdsAmount ?? 0 },
    shops,
    rewards,
    payouts,
  };
}

// ───────────────────────────── Admin ─────────────────────────────

/** Things worth a look before approving a referrer's rewards. */
export async function referralFlags(partnerId: string) {
  const p = await db.referralPartner.findUniqueOrThrow({ where: { id: partnerId }, include: { user: { select: { phone: true, email: true } } } });
  const flags: string[] = [];
  const [samePan, sameBank, shops] = await Promise.all([
    p.panHash ? db.referralPartner.count({ where: { panHash: p.panHash, id: { not: p.id } } }) : 0,
    p.accountHash ? db.referralPartner.count({ where: { accountHash: p.accountHash, id: { not: p.id } } }) : 0,
    db.shop.findMany({
      where: { referredById: p.id, deletedAt: null },
      select: { name: true, contactPhone: true, contactEmail: true, gstNumber: true, bankAccount: { select: { accountNumberEnc: true } }, owner: { select: { userId: true } } },
    }),
  ]);
  if (samePan) flags.push("Another referrer has the same PAN");
  if (sameBank) flags.push("Another referrer has the same bank account");
  const pan = p.panEnc ? decryptField(p.panEnc) : null;
  const account = p.accountNumberEnc ? decryptField(p.accountNumberEnc) : null;
  for (const s of shops) {
    if (s.owner?.userId === p.userId) flags.push(`${s.name} is the referrer's own shop`);
    if ((p.user.phone && s.contactPhone === p.user.phone) || (p.user.email && s.contactEmail?.toLowerCase() === p.user.email)) flags.push(`${s.name} has the referrer's phone or email`);
    // Characters 3 to 12 of a GSTIN are the holder's PAN.
    if (pan && s.gstNumber && s.gstNumber.toUpperCase().slice(2, 12) === pan) flags.push(`${s.name}'s GST number is on the referrer's PAN`);
    if (account && s.bankAccount && decryptField(s.bankAccount.accountNumberEnc) === account) flags.push(`${s.name} uses the referrer's bank account`);
  }
  return flags;
}

/** `excludedAmount`: for custom deals, costs passed on to others (hardware, SMS…) that earn nothing. */
export async function approveReward(actor: SessionUser, id: string, excludedAmount = 0) {
  const r = await db.referralReward.findUnique({ where: { id }, include: { partner: { select: { status: true, userId: true } }, shop: { select: { name: true } }, planPurchase: { select: { refund: { select: { status: true } } } } } });
  if (!r) throw notFound("Reward");
  if (r.status !== "PENDING") throw conflict("This reward is already decided");
  const refund = r.planPurchase?.refund;
  if (refund && refund.status !== "REJECTED") throw conflict("The shop asked for its money back. Settle that request first.");
  if (r.partner.status !== "ACTIVE") throw conflict("This referrer is suspended");
  if (r.eligibleAt > new Date()) throw conflict("The refund window for this payment isn't over yet");
  if (excludedAmount && r.kind !== "CUSTOM") throw badRequest("Only custom deals can leave out costs");
  const amount = r.kind === "CUSTOM" ? customReward(r.baseAmount ?? 0, excludedAmount, r.rateBps ?? 0) : r.amount;
  if (amount <= 0) throw badRequest("Nothing is left to pay. Reject the reward instead.");
  // baseAmount: the payment must not have changed (a refund) since it was read.
  const done = await db.referralReward.updateMany({ where: { id, status: "PENDING", baseAmount: r.baseAmount }, data: { status: "APPROVED", amount, excludedAmount, decidedAt: new Date(), decidedById: actor.id } });
  if (done.count !== 1) throw conflict("This reward just changed. Refresh and check it again.");
  await audit(actorOf(actor), "referral.approve", "ReferralReward", id, { after: { amount, excludedAmount, shop: r.shop.name } });
  await notifyUsers([r.partner.userId], { type: "PAYOUT", title: "Reward approved", body: `${formatINR(amount)} for ${r.shop.name} is approved and will be sent to your bank account.`, link: "/refer" }).catch(() => undefined);
  return { ok: true };
}

/** Refuse a reward that hasn't been paid. */
export async function rejectReward(actor: SessionUser, id: string, reason: string) {
  const r = await db.referralReward.findUnique({ where: { id }, include: { partner: { select: { userId: true } }, shop: { select: { name: true } } } });
  if (!r) throw notFound("Reward");
  const done = await db.referralReward.updateMany({ where: { id, status: { in: ["PENDING", "APPROVED"] }, payoutId: null }, data: { status: "REJECTED", decidedAt: new Date(), decidedById: actor.id, reason } });
  if (done.count !== 1) throw conflict("This reward can't be rejected any more");
  await audit(actorOf(actor), "referral.reject", "ReferralReward", id, { before: { status: r.status }, after: { reason, amount: r.amount } });
  await notifyUsers([r.partner.userId], { type: "PAYOUT", title: "Reward not approved", body: `${formatINR(r.amount)} for ${r.shop.name}: ${reason}`, link: "/refer" }).catch(() => undefined);
  return { ok: true };
}

/** The shop was refunded after the reward was paid: take it back from the next payout. */
export async function reverseReward(actor: SessionUser, id: string, reason: string) {
  const r = await db.referralReward.findUnique({ where: { id }, include: { partner: { select: { userId: true } }, shop: { select: { name: true } } } });
  if (!r) throw notFound("Reward");
  const done = await db.referralReward.updateMany({ where: { id, status: "PAID", reversedAt: null }, data: { reversedAt: new Date(), reversedAmount: r.amount, reason } });
  if (done.count !== 1) throw conflict("Only a paid reward can be taken back, once");
  await audit(actorOf(actor), "referral.reverse", "ReferralReward", id, { after: { reason, amount: r.amount } });
  await notifyUsers([r.partner.userId], { type: "PAYOUT", title: "Reward taken back", body: `${formatINR(r.amount)} for ${r.shop.name} will be deducted from your next payout: ${reason}`, link: "/refer" }).catch(() => undefined);
  return { ok: true };
}

export const zReferralPay = z.object({
  /** What the admin saw as the amount to transfer, so a reward approved meanwhile isn't marked paid by mistake. */
  netAmount: z.number().int().min(1),
  tdsBps: z.number().int().min(0).max(3000),
  reference: z.string().trim().min(3, "Enter the UTR / transaction id").max(80),
  payoutMethod: z.enum(PAYOUT_METHODS).default("IMPS"),
  paidAt: z.coerce.date().optional(),
  proofUrl: z.string().trim().url().max(500).optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
});

/** TDS in whole rupees; net is what goes to the bank. */
export function payoutAmounts(gross: number, recovered: number, tdsBps: number) {
  const taxable = gross - recovered;
  const tds = Math.round(applyBps(taxable, tdsBps) / 100) * 100;
  return { tds, net: taxable - tds };
}

/** Record the transfer of everything approved for one referrer. */
export async function payReferrer(actor: SessionUser, partnerId: string, input: z.infer<typeof zReferralPay>) {
  if ((await getSettings(true)).referral.tdsBps == null) throw badRequest("Set the TDS rate in Refer & Earn settings first");
  const { payout, userId } = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "ReferralPartner" WHERE id = ${partnerId} FOR UPDATE`;
    const p = await tx.referralPartner.findUnique({ where: { id: partnerId } });
    if (!p) throw notFound("Referrer");
    if (p.status !== "ACTIVE") throw conflict("This referrer is suspended");
    const bank = referralBank(p);
    if (!p.panLast4 || !bank) throw badRequest("The referrer must add their PAN and bank account first");
    const due = await tx.referralReward.findMany({ where: { partnerId, status: "APPROVED", payoutId: null }, select: { id: true, amount: true } });
    if (!due.length) throw badRequest("Nothing approved to pay");
    const back = await tx.referralReward.findMany({ where: { partnerId, reversedAt: { not: null }, recoveredInId: null }, select: { id: true, amount: true, reversedAmount: true } });
    const gross = due.reduce((s, r) => s + r.amount, 0);
    const recovered = back.reduce((s, r) => s + takenBack(r), 0);
    if (recovered >= gross) throw badRequest(`${formatINR(recovered)} has to be taken back first, which is more than the approved rewards. Nothing to transfer yet.`);
    const { tds, net } = payoutAmounts(gross, recovered, input.tdsBps);
    if (net !== input.netAmount) throw conflict("The amount changed while you were paying. Refresh the page and check it again.");
    const payout = await tx.referralPayout.create({
      data: {
        partnerId,
        grossAmount: gross,
        recoveredAmount: recovered,
        tdsBps: input.tdsBps,
        tdsAmount: tds,
        netAmount: net,
        bankSnapshot: { accountHolderName: bank.accountHolderName, accountLast4: bank.accountLast4, ifsc: bank.ifsc, bankName: bank.bankName, upiId: bank.upiId } as Prisma.InputJsonValue,
        panLast4: p.panLast4,
        reference: input.reference,
        payoutMethod: input.payoutMethod,
        proofUrl: input.proofUrl ?? null,
        notes: input.notes ?? null,
        paidAt: input.paidAt && input.paidAt.getTime() <= Date.now() + 60_000 ? input.paidAt : new Date(),
        createdById: actor.id,
      },
    });
    // Same total as read above: a refund noticed meanwhile sends a reward back for approval.
    const claimed = await tx.referralReward.updateMany({ where: { id: { in: due.map((r) => r.id) }, status: "APPROVED", payoutId: null }, data: { status: "PAID", payoutId: payout.id } });
    if (claimed.count !== due.length) throw conflict("A reward changed while you were paying. Refresh and try again.");
    for (const r of back) {
      const taken = await tx.referralReward.updateMany({ where: { id: r.id, recoveredInId: null, reversedAmount: r.reversedAmount }, data: { recoveredInId: payout.id } });
      if (taken.count !== 1) throw conflict("A reward changed while you were paying. Refresh and try again.");
    }
    return { payout, userId: p.userId };
  });
  await audit(actorOf(actor), "referral.pay", "ReferralPayout", payout.id, { after: { gross: payout.grossAmount, tds: payout.tdsAmount, net: payout.netAmount, reference: payout.reference } });
  await notifyUsers([userId], { type: "PAYOUT", title: "Referral payout sent", body: `${formatINR(payout.netAmount)} via ${payout.payoutMethod} · Ref ${payout.reference}`, link: "/refer" }).catch(() => undefined);
  return payout;
}

export async function setReferrerStatus(actor: SessionUser, partnerId: string, input: { status: "ACTIVE" | "SUSPENDED"; reason?: string | null }) {
  const p = await db.referralPartner.findUnique({ where: { id: partnerId } });
  if (!p) throw notFound("Referrer");
  if (input.status === "SUSPENDED" && !input.reason) throw badRequest("Give a reason");
  await db.referralPartner.update({ where: { id: partnerId }, data: { status: input.status, suspendReason: input.status === "SUSPENDED" ? input.reason : null } });
  await audit(actorOf(actor), "referral.status", "ReferralPartner", partnerId, { before: { status: p.status }, after: input });
  return { ok: true };
}

/** Admin: set, change or remove who referred a shop. Counts for payments from now on. */
export async function setShopReferrer(actor: SessionUser, shopId: string, code: string | null) {
  const shop = await db.shop.findFirst({ where: { id: shopId, deletedAt: null }, select: { referredById: true, owner: { select: { userId: true } } } });
  if (!shop) throw notFound("Shop");
  const p = code ? await db.referralPartner.findUnique({ where: { code: cleanCode(code) } }) : null;
  if (code && !p) throw badRequest("No referrer has this code");
  if (p && p.userId === shop.owner?.userId) throw badRequest("A shop owner can't refer their own shop");
  if ((p?.id ?? null) === shop.referredById) return { ok: true };
  await db.shop.update({ where: { id: shopId }, data: { referredById: p?.id ?? null, referredAt: p ? new Date() : null } });
  await audit(actorOf(actor), "shop.referrer", "Shop", shopId, { before: { referredById: shop.referredById }, after: { referredById: p?.id ?? null, code: p?.code ?? null } });
  return { ok: true };
}

/** Everything on the admin's Refer & Earn page. PAN and account numbers are decrypted only for referrers waiting to be paid. */
export async function referralAdmin() {
  const [pending, approved, reversed, partners, payouts, paid] = await Promise.all([
    db.referralReward.findMany({ where: { status: "PENDING" }, orderBy: { eligibleAt: "asc" }, take: 200, include: { shop: { select: { id: true, name: true } }, partner: { select: { id: true, code: true, status: true, user: { select: { name: true } } } }, planPurchase: { select: { baseAmount: true, paidAt: true } } } }),
    db.referralReward.findMany({ where: { status: "APPROVED" }, orderBy: { decidedAt: "asc" }, include: { shop: { select: { name: true } } } }),
    db.referralReward.findMany({ where: { reversedAt: { not: null }, recoveredInId: null }, select: { partnerId: true, amount: true, reversedAmount: true } }),
    db.referralPartner.findMany({ orderBy: { createdAt: "desc" }, take: 500, include: { user: { select: { name: true, email: true, phone: true, role: true } }, _count: { select: { shops: { where: { deletedAt: null } } } } } }),
    db.referralPayout.findMany({ orderBy: { paidAt: "desc" }, take: 50, include: { partner: { select: { code: true, user: { select: { name: true } } } }, rewards: { select: { id: true, amount: true, reversedAt: true, reversedAmount: true, shop: { select: { name: true } } } } } }),
    db.referralPayout.aggregate({ _sum: { netAmount: true, tdsAmount: true } }),
  ]);
  const toPayIds = [...new Set(approved.map((r) => r.partnerId))];
  const toPayRows = await db.referralPartner.findMany({ where: { id: { in: toPayIds } }, include: { user: { select: { name: true, phone: true } } } });
  const toPay = toPayRows.map((p) => {
    const rewards = approved.filter((r) => r.partnerId === p.id);
    return {
      id: p.id,
      code: p.code,
      status: p.status,
      name: p.user.name,
      phone: p.user.phone,
      since: rewards[0].decidedAt,
      shops: rewards.map((r) => ({ id: r.id, name: r.shop.name, amount: r.amount })),
      gross: rewards.reduce((s, r) => s + r.amount, 0),
      recovered: reversed.filter((r) => r.partnerId === p.id).reduce((s, r) => s + takenBack(r), 0),
      pan: p.panEnc ? decryptField(p.panEnc) : null,
      bank: p.accountNumberEnc ? { ...referralBank(p)!, accountNumber: decryptField(p.accountNumberEnc) } : null,
    };
  });
  const flagIds = [...new Set([...pending.map((r) => r.partnerId), ...toPayIds])];
  const flags = new Map(await Promise.all(flagIds.map(async (id) => [id, await referralFlags(id)] as const)));
  return { pending, toPay, partners, payouts, flags, paidNet: paid._sum.netAmount ?? 0, tds: paid._sum.tdsAmount ?? 0 };
}
