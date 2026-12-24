import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/server/db";
import { partnerUrl } from "@/server/env";
import type { ChannelApplication, Prisma } from "@/generated/prisma/client";
import { hashPassword, temporaryPassword } from "@/server/auth/password";
import type { SessionUser } from "@/server/auth/session";
import { zPhone } from "@/server/http";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import { escapeHtml, sendEmail } from "@/server/integrations/email";
import { bpsToPercent } from "@/lib/money";
import { termEnd, termLabel } from "@/lib/agreement-template";
import { zChannelDetails, type ChannelDetails } from "@/lib/referral";
import { agreementPdf, istToday, type AgreementTerms } from "./agreement";
import { audit } from "./audit";
import { consumeEmailCode, issueEmailCode, normaliseEmail } from "./auth";
import { regionFor, setRegions } from "./dealer";
import { sendWelcome } from "./welcome";
import { notifyAdmins, notifyUsers } from "./notification";
import { paidShops, partnerOf } from "./referral";
import { getSettings } from "./settings";

/**
 * Regional Channel Partner applications.
 * A referrer with enough paid shops (21 by default) applies. The admin declines it, or prepares a separate agreement
 * (territory, term, commercial terms) and sends it; the terms are frozen then. The partner reads it in Refer & Earn
 * and signs with a code sent to their email, which appoints them. Referral rewards carry on as before.
 * The admin then opens their Channel Partner login: the dealer screens, for their regions and shops.
 */

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const OPEN = ["SUBMITTED", "AGREEMENT_SENT", "ACTIVE"] as const;
const fmtDay = (ymd: string) => new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

export const zChannelApply = z.object({
  territory: z.string().trim().min(3, "Enter the city or area you want to cover").max(200),
  address: z.string().trim().min(10, "Enter your full address").max(300),
  businessName: z.string().trim().max(120).nullable().optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, "Enter a valid 15-character GST number")
    .nullable()
    .optional(),
  experience: z.string().trim().min(20, "Tell us a little more about your team and experience").max(2000),
});

/** Progress towards the number of paid shops, and the latest application. */
export async function channelStatus(partnerId: string) {
  const [paid, settings, application, login] = await Promise.all([paidShops(partnerId), getSettings(), db.channelApplication.findFirst({ where: { partnerId }, orderBy: { createdAt: "desc" } }), db.dealer.findUnique({ where: { channelPartnerId: partnerId }, select: { user: { select: { email: true } } } })]);
  return { paid, needed: settings.referral.channelMinShops, application, loginEmail: login?.user.email ?? null };
}

export async function applyForChannel(user: SessionUser, input: z.infer<typeof zChannelApply>) {
  const p = await partnerOf(user.id);
  if (!p) throw forbidden("Join Refer & Earn first");
  if (p.status !== "ACTIVE") throw forbidden("Your referral account is suspended");
  const { paid, needed } = await channelStatus(p.id);
  if (paid < needed) throw badRequest(`You need ${needed} paid shops to apply. You have ${paid}.`);
  if (!p.panLast4 || !p.accountLast4) throw badRequest("Add your PAN and bank account first");
  const app = await db.$transaction(async (tx) => {
    // One open application at a time, also when the button is pressed twice.
    await tx.$executeRaw`SELECT id FROM "ReferralPartner" WHERE id = ${p.id} FOR UPDATE`;
    if (await tx.channelApplication.findFirst({ where: { partnerId: p.id, status: { in: [...OPEN] } }, select: { id: true } })) throw conflict("You already have an application");
    return tx.channelApplication.create({ data: { partnerId: p.id, territory: input.territory, address: input.address, businessName: input.businessName || null, gstin: input.gstin || null, experience: input.experience, outletCount: paid } });
  });
  await audit(actorOf(user), "channel.apply", "ChannelApplication", app.id, { after: { territory: input.territory, paidShops: paid } });
  await notifyAdmins({ type: "PAYOUT", title: "Channel Partner application", body: `${user.name ?? "A referrer"} applied for ${input.territory} with ${paid} paid shops`, link: "/admin/referrals" }).catch(() => undefined);
  return { ok: true };
}

async function mine(user: SessionUser) {
  const p = await partnerOf(user.id);
  const app = p && (await db.channelApplication.findFirst({ where: { partnerId: p.id }, orderBy: { createdAt: "desc" } }));
  if (!p || !app) throw notFound("Application");
  return { p, app };
}

export async function withdrawChannel(user: SessionUser) {
  const { app } = await mine(user);
  const done = await db.channelApplication.updateMany({ where: { id: app.id, status: { in: ["SUBMITTED", "AGREEMENT_SENT"] } }, data: { status: "WITHDRAWN" } });
  if (done.count !== 1) throw conflict("This application can't be withdrawn any more");
  await audit(actorOf(user), "channel.withdraw", "ChannelApplication", app.id);
  return { ok: true };
}

// ───────────────────────────── Agreement ─────────────────────────────

const RESPONSIBILITIES = [
  "Onboarding shops in the Territory and managing the relationship with them.",
  "Recruiting and coordinating delivery partners, and following their availability and performance.",
  "Local marketing and customer acquisition.",
  "Coordinating order fulfilment and helping shops with day-to-day operations.",
  "Watching service quality in the Territory and reporting on it.",
];

export function defaultChannelDetails(app: Pick<ChannelApplication, "territory" | "details">): ChannelDetails {
  const saved = zChannelDetails.safeParse(app.details);
  return saved.success
    ? saved.data
    : {
        territory: app.territory,
        startDate: istToday(),
        termMonths: 12,
        noticeDays: 30,
        shareBps: 2000,
        commercialTerms: "Commission is added when an order is delivered and paid to the Channel Partner's bank account when they request it.\nThe Platform can introduce category-wise rates for future orders with written notice.",
        extraTerms: "",
      };
}

const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•]\s*/, ""))
    .filter(Boolean);

async function buildTerms(app: ChannelApplication, number: string, d: ChannelDetails): Promise<AgreementTerms> {
  const [s, p] = await Promise.all([getSettings(), db.referralPartner.findUniqueOrThrow({ where: { id: app.partnerId }, include: { user: { select: { name: true, email: true, phone: true } } } })]);
  if (!p.user.email) throw badRequest("This referrer has no email address");
  const brand = s.platform.name || "Dukaan Express";
  const jurisdiction = s.legal.jurisdictionCity.trim() || "Bengaluru";
  const start = fmtDay(d.startDate);
  const end = fmtDay(termEnd(d.startDate, d.termMonths));
  const term = termLabel(d.termMonths);
  const sections: [string, string[]][] = [
    ["Appointment", [`The Platform appoints the Channel Partner as its Regional Channel Partner for: ${d.territory} (the "Territory").`, "The appointment is not exclusive unless the additional terms say so, and can't be transferred to anyone else.", "The Channel Partner is an independent business. This agreement doesn't create employment, partnership or agency."]],
    ["Responsibilities", RESPONSIBILITIES],
    ["Operating rules", ["The Channel Partner follows the Platform's published operating policies.", "The Channel Partner makes no promises on price, discounts, features or contracts that the Platform hasn't approved, and collects no money from shops or customers on the Platform's behalf unless told to in writing.", "Information about shops, customers and delivery partners is used only for this work, kept confidential and handled under Indian data protection law."]],
    ["Commercial terms", [
      `On each customer order delivered by a shop assigned to the Channel Partner, the Channel Partner earns ${bpsToPercent(d.shareBps)} of the commission the Platform earns on that order.`,
      ...lines(d.commercialTerms),
      "Shop-to-shop bulk orders and the Channel Partner's own shops don't earn commission.",
      "Cancelled, refunded, fraudulent and excluded orders don't earn commission. If it was already paid, it is deducted from the next payout.",
      "Tax is deducted at source where the law requires it. The Channel Partner is responsible for its own GST registration and tax returns."]],
    ["Referral earnings", ["Refer & Earn rewards are kept separate and continue under the Refer & Earn terms. This appointment doesn't change them."]],
    ["Term and ending", [`This agreement runs for ${term}, from ${start} to ${end}, and can be renewed in writing.`, `Either side can end it with ${d.noticeDays} days' written notice.`, "The Platform can suspend or end it at once for fraud, misuse or a serious breach. Amounts honestly earned and approved up to then are still paid."]],
    ["Law and disputes", [`Indian law applies. Both sides first try to settle a dispute by discussion; otherwise the courts at ${jurisdiction} decide.`]],
  ];
  const extra = lines(d.extraTerms);
  if (extra.length) sections.push(["Additional terms", extra]);
  return {
    version: 2,
    kind: "CHANNEL",
    period: { term, start, end },
    keyTerms: [
      ["Territory", d.territory],
      ["Term", `${term} (${start} to ${end})`],
      ["Commission", `${bpsToPercent(d.shareBps)} of the Platform's commission`],
      ["Notice period", `${d.noticeDays} days`],
    ],
    number,
    issuedOn: new Date().toISOString(),
    platform: { brand, entity: s.legal.businessName.trim() || brand, address: s.legal.registeredAddress.trim(), gstin: s.legal.gstin.trim(), supportEmail: s.platform.supportEmail, supportPhone: s.platform.supportPhone, jurisdiction },
    shop: { name: app.businessName || p.user.name || "Channel Partner", address: app.address, gstin: app.gstin, phone: p.user.phone ?? "", email: p.user.email, category: null },
    owner: { name: p.user.name ?? "Channel Partner", email: p.user.email, phone: p.user.phone },
    dealer: null,
    commercial: { commission: "", deliveryMode: "", deliveryFee: "", acceptMinutes: 0, payoutDays: 0 },
    sections: sections.map(([title, items], i) => ({ title: `${i + 1}. ${title}`, items })),
  };
}

export const termsOf = (app: Pick<ChannelApplication, "terms">) => app.terms as unknown as AgreementTerms | null;
const signedOf = (a: ChannelApplication) => (a.acceptedAt ? { acceptedAt: a.acceptedAt, acceptedName: a.acceptedName, acceptedIp: a.acceptedIp } : null);

export async function saveChannelDetails(actor: SessionUser, id: string, details: ChannelDetails) {
  const done = await db.channelApplication.updateMany({ where: { id, status: { in: ["SUBMITTED", "AGREEMENT_SENT"] } }, data: { details: details as Prisma.InputJsonValue } });
  if (done.count !== 1) throw conflict("This application is closed");
  return { ok: true };
}

/** Freeze the terms and let the partner sign them. Sending again replaces an unsigned agreement. */
export async function sendChannelAgreement(actor: SessionUser, id: string, details: ChannelDetails) {
  const app = await db.channelApplication.findUnique({ where: { id }, include: { partner: { include: { user: { select: { name: true, email: true } } } } } });
  if (!app) throw notFound("Application");
  if (app.partner.status !== "ACTIVE") throw conflict("This referrer is suspended");
  const number = `CHP-${new Date().getFullYear()}-${randomBytes(4).toString("hex").toUpperCase()}`;
  const terms = await buildTerms(app, number, details);
  const done = await db.channelApplication.updateMany({
    where: { id, status: { in: ["SUBMITTED", "AGREEMENT_SENT"] } },
    data: { status: "AGREEMENT_SENT", details: details as Prisma.InputJsonValue, agreementNumber: number, terms: terms as unknown as Prisma.InputJsonValue, sentAt: new Date(), decidedAt: new Date(), decidedById: actor.id, reason: null },
  });
  if (done.count !== 1) throw conflict("This application is closed");
  await audit(actorOf(actor), "channel.agreement_send", "ChannelApplication", id, { after: { number, territory: details.territory } });
  await notifyUsers([app.partner.userId], { type: "PAYOUT", title: "Your Channel Partner agreement is ready", body: "Read and sign it to become a Regional Channel Partner.", link: "/refer/channel" }).catch(() => undefined);
  const link = `${partnerUrl()}/refer/channel`;
  await sendEmail({
    to: terms.owner.email,
    subject: `Your ${terms.platform.brand} Channel Partner agreement`,
    text: `Hi ${terms.owner.name},\n\nYour application was accepted for ${details.territory}. Read and sign the agreement (${number}) here:\n${link}\n\nA copy is attached.`,
    html: `<p>Hi ${escapeHtml(terms.owner.name)},</p><p>Your application was accepted for <b>${escapeHtml(details.territory)}</b>. Read and sign the agreement (${number}) to become a Regional Channel Partner.</p><p><a href="${escapeHtml(link)}">Read and sign</a></p><p>A copy is attached.</p>`,
    attachments: [{ filename: `${number}.pdf`, content: await agreementPdf(terms, null) }],
  }).catch((e) => console.error("[channel] agreement email failed", e));
  return { ok: true };
}

export async function closeChannel(actor: SessionUser, id: string, reason: string) {
  const app = await db.channelApplication.findUnique({ where: { id }, include: { partner: { select: { userId: true } } } });
  if (!app) throw notFound("Application");
  const status = app.status === "ACTIVE" ? "ENDED" : "DECLINED";
  await db.$transaction(async (tx) => {
    const done = await tx.channelApplication.updateMany({ where: { id, status: { in: [...OPEN], equals: app.status } }, data: { status, reason, decidedAt: new Date(), decidedById: actor.id } });
    if (done.count !== 1) throw conflict("This application is already closed");
    const dealer = status === "ENDED" ? await tx.dealer.findUnique({ where: { channelPartnerId: app.partnerId }, select: { id: true } }) : null;
    if (!dealer) return;
    // Hand their shops, riders and regions back to us. Requests waiting for them go straight to the admin.
    const dealerId = dealer.id;
    await tx.shopSettlement.updateMany({ where: { status: "DEALER_REVIEW", shop: { dealerId } }, data: { status: "PENDING", dealerId: null } });
    await tx.riderWithdrawal.updateMany({ where: { status: "DEALER_REVIEW", rider: { dealerId } }, data: { status: "PENDING", dealerId: null } });
    await tx.shop.updateMany({ where: { dealerId }, data: { dealerId: null } });
    await tx.rider.updateMany({ where: { dealerId }, data: { dealerId: null } });
    await tx.serviceArea.updateMany({ where: { dealerId }, data: { dealerId: null } });
  });
  await audit(actorOf(actor), status === "ENDED" ? "channel.end" : "channel.decline", "ChannelApplication", id, { before: { status: app.status }, after: { reason } });
  await notifyUsers([app.partner.userId], { type: "PAYOUT", title: status === "ENDED" ? "Channel Partner appointment ended" : "Channel Partner application declined", body: reason, link: "/refer/channel" }).catch(() => undefined);
  return { ok: true };
}

export async function channelPdf(user: SessionUser, id: string) {
  const app = await db.channelApplication.findUnique({ where: { id }, include: { partner: { select: { userId: true } } } });
  const admin = user.role === "SUPER_ADMIN";
  if (!app || (!admin && app.partner.userId !== user.id)) throw notFound("Agreement");
  // The admin previews the saved details until it is signed; the partner sees what was sent.
  if (admin && (app.status === "SUBMITTED" || app.status === "AGREEMENT_SENT")) {
    const t = await buildTerms(app, app.agreementNumber ?? "DRAFT", defaultChannelDetails(app));
    return { pdf: await agreementPdf(t, null, { draft: true }), filename: "channel-agreement-preview.pdf" };
  }
  const terms = termsOf(app);
  if (!terms) throw notFound("Agreement");
  return { pdf: await agreementPdf(terms, signedOf(app)), filename: `${terms.number}.pdf` };
}

export async function sendChannelCode(user: SessionUser) {
  const { app } = await mine(user);
  const terms = termsOf(app);
  if (app.status !== "AGREEMENT_SENT" || !terms) throw badRequest("There is no agreement to sign");
  return { email: terms.owner.email, ...(await issueEmailCode(normaliseEmail(terms.owner.email), "CHANNEL")) };
}

export const zChannelSign = z.object({ number: z.string().max(40), name: z.string().trim().min(2).max(80), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"), agree: z.literal(true) });

export async function signChannel(user: SessionUser, input: z.infer<typeof zChannelSign>, meta: { ip: string; userAgent: string | null }) {
  const { p, app } = await mine(user);
  const terms = termsOf(app);
  if (p.status !== "ACTIVE") throw forbidden("Your referral account is suspended");
  if (app.status !== "AGREEMENT_SENT" || !terms) throw badRequest("There is no agreement to sign");
  // They must sign the version on their screen, not one sent meanwhile.
  if (app.agreementNumber !== input.number) throw conflict("A newer agreement was sent. Refresh the page and read it first.");
  await consumeEmailCode(normaliseEmail(terms.owner.email), "CHANNEL", input.code);
  const now = new Date();
  const done = await db.channelApplication.updateMany({
    where: { id: app.id, status: "AGREEMENT_SENT", agreementNumber: input.number },
    data: { status: "ACTIVE", acceptedAt: now, acceptedName: input.name, acceptedIp: meta.ip, acceptedUserAgent: meta.userAgent?.slice(0, 300) ?? null },
  });
  if (done.count !== 1) throw conflict("This agreement is no longer open for signing");
  await audit(actorOf(user), "channel.sign", "ChannelApplication", app.id, { after: { number: input.number, name: input.name, ip: meta.ip } });
  await notifyAdmins({ type: "PAYOUT", title: "Channel Partner agreement signed", body: `${input.name} signed ${input.number}`, link: "/admin/referrals" }).catch(() => undefined);
  const signed = { acceptedAt: now, acceptedName: input.name, acceptedIp: meta.ip };
  await sendEmail({
    to: terms.owner.email,
    subject: `Signed: your ${terms.platform.brand} Channel Partner agreement`,
    text: `Hi ${terms.owner.name},\n\nThank you. Your signed agreement ${terms.number} is attached.`,
    attachments: [{ filename: `${terms.number}-signed.pdf`, content: await agreementPdf(terms, signed) }],
  }).catch((e) => console.error("[channel] signed copy failed", e));
  return { ok: true };
}

// ───────────────────────────── Channel Partner login ─────────────────────────────

export const zChannelLogin = z.object({
  regionIds: z.array(z.string()).max(50).default([]),
  /** Also hand over shops without a dealer: those they referred and those in the chosen regions. */
  takeShops: z.boolean().default(true),
  /** Only for shop owners, who keep their own login for their shop. */
  email: z.email().transform((e) => e.toLowerCase()).nullable().optional(),
  phone: zPhone.nullable().optional(),
});

export async function openChannelLogin(actor: SessionUser, id: string, input: z.infer<typeof zChannelLogin>) {
  const app = await db.channelApplication.findUnique({ where: { id }, include: { partner: { include: { user: true, channelDealer: true } } } });
  if (!app) throw notFound("Application");
  if (app.status !== "ACTIVE") throw conflict("The agreement must be signed first");
  const p = app.partner;
  // Exactly what they signed: an agreement that names no share pays none.
  const commissionShareBps = (app.details as Partial<ChannelDetails> | null)?.shareBps ?? 0;
  const separate = !p.channelDealer && p.user.role !== "REFERRER";
  const temp = separate ? temporaryPassword() : null;
  if (separate) {
    if (!input.email || !input.phone) throw badRequest("Enter an email and mobile number for their Channel Partner login");
    if (await db.user.findFirst({ where: { OR: [{ email: input.email }, { phone: input.phone }] }, select: { id: true } })) throw conflict("A user with this email or phone already exists");
  }
  const passwordHash = temp && (await hashPassword(temp));
  const result = await db.$transaction(async (tx) => {
    // One login per partner, also when the button is pressed twice.
    await tx.$executeRaw`SELECT id FROM "ReferralPartner" WHERE id = ${p.id} FOR UPDATE`;
    let dealer = await tx.dealer.findUnique({ where: { channelPartnerId: p.id } });
    if (dealer && !p.channelDealer) throw conflict("Their login was just opened. Refresh the page.");
    if (dealer) {
      dealer = await tx.dealer.update({ where: { id: dealer.id }, data: { commissionShareBps } });
    } else {
      const userId = separate ? (await tx.user.create({ data: { role: "DEALER", name: app.businessName || p.user.name, email: input.email!, phone: input.phone!, passwordHash } })).id : p.userId;
      // A referrer keeps the same email and password; signing in again opens the new screens.
      if (!separate) await tx.user.update({ where: { id: userId }, data: { role: "DEALER", sessionVersion: { increment: 1 } } });
      dealer = await tx.dealer.create({ data: { userId, channelPartnerId: p.id, commissionShareBps } });
      if (p.accountNumberEnc && p.accountLast4 && p.ifsc && p.accountHolderName) {
        await tx.dealerBankAccount.create({ data: { dealerId: dealer.id, accountHolderName: p.accountHolderName, accountNumberEnc: p.accountNumberEnc, accountLast4: p.accountLast4, ifsc: p.ifsc, bankName: p.bankName, upiId: p.upiId, updatedById: actor.id } });
      }
    }
    await setRegions(tx, dealer.id, input.regionIds);
    let shops = 0;
    if (input.takeShops) {
      const regions = await tx.serviceArea.findMany({ where: { dealerId: dealer.id }, select: { id: true, city: true, pincodes: true } });
      const free = await tx.shop.findMany({ where: { deletedAt: null, dealerId: null }, select: { id: true, referredById: true, owner: { select: { userId: true } }, address: { select: { city: true, pincode: true } } } });
      const take = free.filter((s) => s.owner?.userId !== p.userId && (s.referredById === p.id || (s.address && regionFor(regions, s.address)))).map((s) => s.id);
      shops = (await tx.shop.updateMany({ where: { id: { in: take }, dealerId: null }, data: { dealerId: dealer.id } })).count;
    }
    return { dealer, shops };
  });
  await audit(actorOf(actor), "channel.login", "Dealer", result.dealer.id, { after: { partnerId: p.id, regionIds: input.regionIds, shops: result.shops, share: commissionShareBps, separateLogin: separate } });
  if (!p.channelDealer) {
    if (separate) await sendWelcome(result.dealer.userId, temp);
    else if (p.user.email) {
      await sendEmail({
        to: p.user.email,
        subject: "Your Channel Partner screens are ready",
        text: `Hi ${p.user.name},\n\nYour Channel Partner screens are ready. Sign in again with the same email and password:\n${partnerUrl()}/login/staff\n\nYou can add shops and riders and see your commission there. Refer & Earn is still in the menu.`,
      }).catch((e) => console.error("[channel] login email failed", e));
    }
  }
  await notifyUsers([p.userId], { type: "PAYOUT", title: "Your Channel Partner screens are ready", body: separate ? `Sign in with ${input.email}. The password was emailed there.` : `${result.shops} ${result.shops === 1 ? "shop is" : "shops are"} with you now.`, link: "/refer/channel" }).catch(() => undefined);
  return { shops: result.shops, temporaryPassword: temp };
}

/** Admin list, open ones first, with what's needed to judge them. */
export async function channelAdmin() {
  const rows = await db.channelApplication.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { partner: { select: { code: true, status: true, user: { select: { name: true, email: true, phone: true, role: true } }, channelDealer: { select: { id: true, commissionShareBps: true, user: { select: { email: true } }, regions: { select: { id: true, city: true } }, _count: { select: { shops: { where: { deletedAt: null } } } } } }, _count: { select: { shops: { where: { deletedAt: null } } } } } } } });
  const rank = { SUBMITTED: 0, AGREEMENT_SENT: 1, ACTIVE: 2, DECLINED: 3, WITHDRAWN: 3, ENDED: 3 } as const;
  const list = await Promise.all(
    rows.map(async (a) => ({
      ...a,
      paidNow: await paidShops(a.partnerId),
      cities: a.status === "SUBMITTED" ? await shopCities(a.partnerId) : [],
      draft: defaultChannelDetails(a),
    })),
  );
  return list.sort((a, b) => rank[a.status] - rank[b.status]);
}

async function shopCities(partnerId: string) {
  const shops = await db.shop.findMany({ where: { referredById: partnerId, deletedAt: null }, select: { address: { select: { city: true } } } });
  const count = new Map<string, number>();
  for (const s of shops) if (s.address?.city) count.set(s.address.city, (count.get(s.address.city) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 6);
}
