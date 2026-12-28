import "server-only";
import { randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { db } from "@/server/db";
import { env, integrationModes, partnerUrl } from "@/server/env";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import { sha256 } from "@/server/auth/password";
import type { SessionUser } from "@/server/auth/session";
import { escapeHtml, sendEmail } from "@/server/integrations/email";
import { Prisma } from "@/generated/prisma/client";
import { bpsToPercent, formatINR } from "@/lib/money";
import { DELIVERY_MODE_LABEL } from "@/lib/order-status";
import { getSettings } from "./settings";
import { audit } from "./audit";
import { consumeEmailCode, issueEmailCode, normaliseEmail } from "./auth";
import { notifyAdmins, notifyShop, notifyUsers } from "./notification";
import { releaseWelcome } from "./welcome";
import {
  DEFAULT_BILLING_TEMPLATE,
  DEFAULT_ONLINE_TEMPLATE,
  FEE_PERIOD_LABEL,
  renderAgreementTemplate,
  termEnd,
  termLabel,
  zAgreementDetails,
  type AgreementDetails,
  type AgreementVar,
} from "@/lib/agreement-template";

/**
 * Seller agreements.
 * Onboarding a shop prepares a DRAFT agreement. An admin fills in the details for that shop (term, start date, fee,
 * notice period, extra clauses), previews the PDF and sends it. The terms come from the agreement template in
 * Settings (online or billing-only), with {{placeholders}} filled from the shop and those details, and are frozen
 * as a snapshot when sent. The owner gets a PDF copy and a private signing link.
 * The owner opens the link, asks for a code sent to the same email, enters it and signs. That marks the shop's
 * agreement as accepted and the shop goes live. Until then the shop stays inactive and the shop panel waits.
 * Resending voids the previous link.
 */

export type AgreementTerms = {
  version: 1 | 2;
  /** v2: billing-only or online agreement, its period and the key terms shown at the top. */
  /** CHANNEL: a Regional Channel Partner agreement (see channel.ts); `shop` then holds the partner's own details. */
  kind?: "ONLINE" | "BILLING" | "CHANNEL";
  period?: { term: string; start: string; end: string };
  keyTerms?: [string, string][];
  number: string;
  issuedOn: string; // ISO
  platform: {
    brand: string;
    entity: string;
    address: string;
    gstin: string;
    supportEmail: string;
    supportPhone: string;
    jurisdiction: string;
  };
  shop: {
    name: string;
    address: string;
    gstin: string | null;
    phone: string;
    email: string | null;
    category: string | null;
  };
  owner: { name: string; email: string; phone: string | null };
  dealer: string | null;
  commercial: {
    commission: string;
    deliveryMode: string;
    deliveryFee: string;
    acceptMinutes: number;
    payoutDays: number;
  };
  sections: { title: string; items: string[] }[];
};

const actorOf = (u: SessionUser) => ({ id: u.id, role: u.role });
const hashToken = (t: string) => sha256(`agreement:${t}`);
const appUrl = () => env().APP_URL.replace(/\/$/, "");
const partnerSite = () => partnerUrl();
const fmtDay = (d: Date | string) =>
  new Date(d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
const fmtWhen = (d: Date | string) =>
  new Date(d).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }) + " IST";
/** Show the signing link in the API response only when email isn't configured outside production (local testing). */
const exposeLink = () => integrationModes().email !== "live" && process.env.NODE_ENV !== "production";

function agreementNumber() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  return `AGR-${new Date().getFullYear()}-${[...bytes].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

export const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

async function defaultDetails(): Promise<AgreementDetails> {
  const s = await getSettings();
  return {
    termMonths: s.agreement.defaultTermMonths,
    startDate: istToday(),
    feeAmount: 0,
    feePeriod: "MONTH",
    noticeDays: s.agreement.noticeDays,
    payoutDays: 3,
    extraTerms: "",
  };
}

const detailsOf = async (v: unknown) => {
  const parsed = zAgreementDetails.safeParse(v);
  return parsed.success ? parsed.data : defaultDetails();
};

async function buildTerms(shopId: string, number: string, details: AgreementDetails): Promise<AgreementTerms> {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    include: {
      address: true,
      category: true,
      owner: { include: { user: true } },
      dealer: { include: { user: { select: { name: true } } } },
    },
  });
  if (!shop || shop.deletedAt) throw notFound("Shop");
  const owner = shop.owner?.user;
  if (!owner?.email) throw badRequest("Assign a shop owner with an email address before sending the agreement");
  const s = await getSettings();
  const brand = s.platform.name || "Dukaan Express";
  const entity = s.legal.businessName.trim() || brand;
  const a = shop.address;
  const commission = bpsToPercent(shop.commissionBps ?? s.commission.defaultBps);
  const selfBooked = shop.deliveryMode === "SELF_BOOKED";
  const shopDelivers = shop.deliveryMode !== "RIDER";
  const deliveryFee = selfBooked
    ? "No delivery fee is charged to customers. The shop books and pays for delivery itself (e.g. Rapido, Ola)."
    : `Customers pay the delivery fee set by the Platform (currently ${formatINR(s.delivery.baseFee)} base + ${formatINR(s.delivery.perKmFee)} per km${s.delivery.freeDeliveryThreshold > 0 ? `, free above ${formatINR(s.delivery.freeDeliveryThreshold)}` : ""}). It belongs to the Platform.`;

  const kind = shop.mode === "BILLING" ? "BILLING" : "ONLINE";
  const ownerName = owner.name ?? "the shop owner";
  const dealerName = shop.dealer?.user.name ?? null;
  const jurisdiction = s.legal.jurisdictionCity.trim() || "Bengaluru";
  const fee = details.feeAmount > 0 ? `${formatINR(details.feeAmount)} ${FEE_PERIOD_LABEL[details.feePeriod]}` : "No fee";
  const end = termEnd(details.startDate, details.termMonths);
  const shopAddress = a ? [a.line1, a.line2, a.landmark, `${a.city}, ${a.state} ${a.pincode}`].filter(Boolean).join(", ") : "";
  const vars: Record<AgreementVar, string> = {
    platform_name: brand,
    platform_entity: entity,
    platform_address: s.legal.registeredAddress.trim(),
    shop_name: shop.name,
    shop_address: shopAddress,
    shop_gstin: shop.gstNumber ?? "",
    owner_name: ownerName,
    owner_email: owner.email,
    owner_phone: owner.phone ?? "",
    agreement_no: number,
    term: termLabel(details.termMonths),
    start_date: fmtDay(`${details.startDate}T00:00:00+05:30`),
    end_date: fmtDay(`${end}T00:00:00+05:30`),
    notice_days: String(details.noticeDays),
    fee,
    fee_clause:
      details.feeAmount > 0
        ? details.feePeriod === "ONE_TIME"
          ? `The one-time fee of ${fee.replace(" one-time", "")} is payable before the start date and is not refundable.`
          : `The fee is payable in advance at the start of each period. A period already started is not refunded.`
        : "",
    commission,
    payout_days: String(details.payoutDays),
    accept_minutes: String(s.order.shopAcceptTimeoutMinutes),
    delivery_mode: DELIVERY_MODE_LABEL[shop.deliveryMode] ?? shop.deliveryMode,
    delivery_terms:
      shop.deliveryMode === "RIDER"
        ? "Platform riders pick up orders from the shop."
        : selfBooked
          ? "The Seller books a delivery service (e.g. Rapido, Ola) for every order, pays for it and updates the order status in the app."
          : "The Seller delivers orders with their own staff and updates the order status in the app.",
    delivery_fee_terms: deliveryFee,
    delivery_service: shopDelivers ? "" : " and delivery",
    cod_clause: shopDelivers && s.payments.codEnabled ? "Cash collected by the Seller on cash-on-delivery orders is adjusted against the Seller's earnings." : "",
    dealer_name: dealerName ?? "",
    dealer_clause: dealerName ? `The shop was onboarded by ${dealerName}, the Platform's regional partner, who supports the shop locally.` : "",
    jurisdiction,
    legal_url: `${appUrl()}/legal`,
    support_email: s.platform.supportEmail,
    support_phone: s.platform.supportPhone,
  };
  const template = (kind === "BILLING" ? s.agreement.billingTemplate : s.agreement.onlineTemplate).trim() || (kind === "BILLING" ? DEFAULT_BILLING_TEMPLATE : DEFAULT_ONLINE_TEMPLATE);
  const sections = renderAgreementTemplate(template, vars);
  const extra = details.extraTerms
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•]\s*/, ""))
    .filter(Boolean);
  if (extra.length) sections.push({ title: `${sections.length + 1}. Additional terms`, items: extra });
  const period = { term: vars.term, start: vars.start_date, end: vars.end_date };
  const keyTerms: [string, string][] = [
    ["Term", `${period.term} (${period.start} to ${period.end})`],
    ...(kind === "ONLINE"
      ? ([
          ["Commission", `${commission} of item value per delivered order`],
          ["Delivery", vars.delivery_mode],
          ["Order acceptance", `Within ${vars.accept_minutes} minutes`],
          ["Payouts", `On request, within ${details.payoutDays} working days`],
        ] as [string, string][])
      : []),
    ...(kind === "BILLING" || details.feeAmount > 0 ? ([["Fee", fee]] as [string, string][]) : []),
    ["Notice period", `${details.noticeDays} days`],
  ];

  return {
    version: 2,
    kind,
    period,
    keyTerms,
    number,
    issuedOn: new Date().toISOString(),
    platform: {
      brand,
      entity,
      address: s.legal.registeredAddress.trim(),
      gstin: s.legal.gstin.trim(),
      supportEmail: s.platform.supportEmail,
      supportPhone: s.platform.supportPhone,
      jurisdiction,
    },
    shop: {
      name: shop.name,
      address: shopAddress,
      gstin: shop.gstNumber,
      phone: shop.contactPhone,
      email: shop.contactEmail,
      category: shop.category?.name ?? null,
    },
    owner: { name: owner.name ?? "Shop owner", email: owner.email, phone: owner.phone },
    dealer: dealerName,
    commercial: {
      commission,
      deliveryMode: vars.delivery_mode,
      deliveryFee,
      acceptMinutes: s.order.shopAcceptTimeoutMinutes,
      payoutDays: details.payoutDays,
    },
    sections,
  };
}

/** Key terms of an agreement, also for ones sent before templates existed. */
export function keyTermsOf(t: AgreementTerms): [string, string][] {
  return (
    t.keyTerms ?? [
      ["Commission", `${t.commercial.commission} of item value per delivered order`],
      ["Delivery", t.commercial.deliveryMode],
      ["Order acceptance", `Within ${t.commercial.acceptMinutes} minutes`],
      ["Payouts", `On request, within ${t.commercial.payoutDays} working days`],
    ]
  );
}

// ───────────────────────────── PDF ─────────────────────────────

type Signed = {
  acceptedAt: Date;
  acceptedName: string | null;
  acceptedIp: string | null;
} | null;

export async function agreementPdf(terms: AgreementTerms, signed: Signed, opts: { draft?: boolean } = {}) {
  const channel = terms.kind === "CHANNEL";
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${terms.platform.brand} ${terms.kind === "BILLING" ? "billing software" : channel ? "channel partner" : "seller"} agreement ${terms.number}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595;
  const H = 842;
  const M = 50;
  const green = rgb(0.02, 0.37, 0.27);
  const grey = rgb(0.38, 0.38, 0.38);
  // StandardFonts are WinAnsi: replace what they cannot encode.
  const safe = (s: string) =>
    s
      .replace(/₹/g, "Rs ")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, "-")
      .replace(/…/g, "...")
      .replace(/[^\x20-\x7E]/g, "");
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const ensure = (h: number) => {
    if (y - h < M) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };
  const wrap = (text: string, f: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    let line = "";
    for (const word of safe(text).split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) > width && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line) out.push(line);
    return out;
  };
  const para = (
    text: string,
    o: {
      f?: PDFFont;
      size?: number;
      color?: ReturnType<typeof rgb>;
      indent?: number;
      gap?: number;
    } = {},
  ) => {
    const f = o.f ?? font;
    const size = o.size ?? 10;
    const indent = o.indent ?? 0;
    for (const l of wrap(text, f, size, W - M * 2 - indent)) {
      ensure(size + 4);
      page.drawText(l, {
        x: M + indent,
        y: y - size,
        size,
        font: f,
        color: o.color ?? rgb(0.1, 0.1, 0.1),
      });
      y -= size + 4;
    }
    y -= o.gap ?? 4;
  };
  const row = (label: string, value: string) => {
    const lines = wrap(value || "-", font, 10, W - M * 2 - 130);
    ensure(lines.length * 14);
    page.drawText(safe(label), {
      x: M,
      y: y - 10,
      size: 10,
      font: bold,
      color: grey,
    });
    lines.forEach((l, i) => page.drawText(l, { x: M + 130, y: y - 10 - i * 14, size: 10, font }));
    y -= lines.length * 14 + 2;
  };

  page.drawText(safe(terms.platform.brand), {
    x: M,
    y: y - 16,
    size: 16,
    font: bold,
    color: green,
  });
  page.drawText(safe(terms.number), {
    x: W - M - bold.widthOfTextAtSize(safe(terms.number), 10),
    y: y - 14,
    size: 10,
    font: bold,
    color: grey,
  });
  y -= 30;
  if (opts.draft) {
    page.drawText("DRAFT - PREVIEW, NOT SENT", { x: M, y: y + 2, size: 9, font: bold, color: rgb(0.75, 0.35, 0) });
  }
  para(terms.kind === "BILLING" ? "Billing Software Agreement" : channel ? "Regional Channel Partner Agreement" : "Seller Agreement", { f: bold, size: 20, gap: 2 });
  para(`Issued on ${fmtDay(terms.issuedOn)}`, { color: grey, gap: 14 });

  para("Platform", { f: bold, size: 12 });
  row("Name", terms.platform.entity);
  if (terms.platform.address) row("Address", terms.platform.address);
  if (terms.platform.gstin) row("GSTIN", terms.platform.gstin);
  y -= 8;
  para(terms.kind === "BILLING" ? "Shop" : channel ? "Channel Partner" : "Seller", { f: bold, size: 12 });
  row(channel ? "Name" : "Shop", terms.shop.name);
  row("Address", terms.shop.address);
  if (terms.shop.gstin) row("GSTIN", terms.shop.gstin);
  row("Authorised person", channel ? terms.owner.name : `${terms.owner.name} (shop owner)`);
  row("Email", terms.owner.email);
  if (terms.owner.phone) row("Mobile", terms.owner.phone);
  if (terms.dealer) row("Onboarded by", terms.dealer);
  y -= 8;
  para("Key terms", { f: bold, size: 12 });
  for (const [k, v] of keyTermsOf(terms)) row(k, v);
  y -= 12;

  for (const sec of terms.sections) {
    ensure(40);
    para(sec.title, { f: bold, size: 12, gap: 2 });
    for (const item of sec.items) {
      ensure(14);
      page.drawText("-", { x: M + 4, y: y - 10, size: 10, font });
      para(item, { indent: 16, gap: 2 });
    }
    y -= 8;
  }

  ensure(90);
  y -= 6;
  page.drawRectangle({
    x: M,
    y: y - 74,
    width: W - M * 2,
    height: 74,
    borderColor: signed ? green : grey,
    borderWidth: 1,
    color: signed ? rgb(0.93, 0.98, 0.95) : rgb(0.97, 0.97, 0.97),
  });
  y -= 14;
  if (signed) {
    para("Signed electronically", {
      f: bold,
      size: 12,
      color: green,
      indent: 12,
      gap: 0,
    });
    para(`By ${signed.acceptedName ?? terms.owner.name} on ${fmtWhen(signed.acceptedAt)}`, { indent: 12, gap: 0 });
    para(`Verified by a one-time code sent to ${terms.owner.email}${signed.acceptedIp ? ` - IP ${signed.acceptedIp}` : ""}`, {
      indent: 12,
      color: grey,
      size: 9,
    });
  } else {
    para("Not signed yet", { f: bold, size: 12, indent: 12, gap: 0 });
    para(`${channel ? "Open Refer & Earn in Dukaan Partner" : "Open the link in the email"} to read and sign this agreement. It is confirmed with a one-time code sent to your email.`, {
      indent: 12,
      color: grey,
      size: 9,
    });
  }
  return Buffer.from(await pdf.save());
}

// ───────────────────────────── Emails ─────────────────────────────

function shell(brand: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px">
<tr><td style="font-size:18px;font-weight:bold;color:#047857">${escapeHtml(brand)}</td></tr>
${body}
</table></td></tr></table></body></html>`;
}

function inviteEmail(t: AgreementTerms, link: string) {
  const brand = t.platform.brand;
  const rows = [["Shop", t.shop.name], ...keyTermsOf(t).slice(0, 3), ["Agreement no.", t.number]]
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 0;color:#666;font-size:14px;width:120px">${escapeHtml(k)}</td><td style="padding:4px 0;font-size:14px;font-weight:bold">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
  const html = shell(
    brand,
    `<tr><td style="padding-top:16px;font-size:20px;font-weight:bold">Sign your ${t.kind === "BILLING" ? "" : "seller "}agreement</td></tr>
<tr><td style="padding-top:8px;font-size:15px;line-height:1.5;color:#444">Hi ${escapeHtml(t.owner.name)}, welcome to ${escapeHtml(brand)}! Your shop <b>${escapeHtml(t.shop.name)}</b> has been set up. Read and sign the agreement to activate it. A copy is attached as a PDF.</td></tr>
<tr><td style="padding-top:14px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${rows}</table></td></tr>
<tr><td style="padding:22px 0" align="center"><a href="${escapeHtml(link)}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 28px;border-radius:10px">Review &amp; sign agreement</a></td></tr>
<tr><td style="font-size:13px;color:#666;line-height:1.5">You'll confirm with a one-time code sent to this email. Once signed, ${t.kind === "BILLING" ? "you can start billing" : "your shop goes live and you can start taking orders"} in the Dukaan Partner app.<br><br>If the button doesn't work, open this link:<br><a href="${escapeHtml(link)}" style="color:#047857;word-break:break-all">${escapeHtml(link)}</a></td></tr>`,
  );
  const keys = keyTermsOf(t)
    .slice(0, 3)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const text = `Sign your ${brand} agreement\n\nHi ${t.owner.name}, your shop "${t.shop.name}" has been set up on ${brand}. Read and sign the agreement to activate it (copy attached).\n\n${keys}\nAgreement no.: ${t.number}\n\nReview and sign: ${link}\n\nYou'll confirm with a one-time code sent to this email.\n\n- ${brand}`;
  return {
    subject: `Action needed: sign your ${brand} agreement for ${t.shop.name}`,
    html,
    text,
  };
}

function signedEmail(t: AgreementTerms, when: Date) {
  const brand = t.platform.brand;
  const html = shell(
    brand,
    `<tr><td style="padding-top:16px;font-size:20px;font-weight:bold">Agreement signed. Your shop is live!</td></tr>
<tr><td style="padding-top:8px;font-size:15px;line-height:1.5;color:#444">Thanks ${escapeHtml(t.owner.name)}. You signed the seller agreement for <b>${escapeHtml(t.shop.name)}</b> on ${escapeHtml(fmtWhen(when))}. Your signed copy is attached.</td></tr>
<tr><td style="padding:22px 0" align="center"><a href="${escapeHtml(partnerSite())}/login/staff?next=/shop" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 28px;border-radius:10px">Open shop panel</a></td></tr>
<tr><td style="font-size:13px;color:#666;line-height:1.5">Next: add your products and your bank account for payouts. Agreement no. ${escapeHtml(t.number)}.</td></tr>`,
  );
  const text = `Agreement signed. Your shop is live!\n\nYou signed the ${brand} seller agreement for "${t.shop.name}" on ${fmtWhen(when)}. Your signed copy is attached.\n\nOpen the shop panel: ${partnerSite()}/login/staff?next=/shop\n\n- ${brand}`;
  return {
    subject: `Signed: your ${brand} seller agreement (${t.number})`,
    html,
    text,
  };
}

const pdfName = (t: AgreementTerms, signed: boolean) =>
  `${t.platform.brand.replace(/[^A-Za-z0-9]+/g, "-")}-${t.kind === "BILLING" ? "Billing" : "Seller"}-Agreement-${t.number}${signed ? "-signed" : ""}.pdf`;

// ───────────────────────────── Draft, review, send ─────────────────────────────

const requireAdmin = (actor: SessionUser) => {
  if (actor.role !== "SUPER_ADMIN") throw forbidden("Only the Dukaan Express admin can review and send agreements");
};

async function ownerEmailOf(shopId: string) {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { deletedAt: true, agreementAcceptedAt: true, name: true, owner: { select: { user: { select: { email: true } } } } },
  });
  if (!shop || shop.deletedAt) throw notFound("Shop");
  return shop;
}

/**
 * Each shop has one agreement, between the Platform and the shop, signed by its owner as the authorised person.
 * This puts it in draft for the admin to review (onboarding, owner change, or "Edit & resend"). Nothing is emailed:
 * the admin fills in the details, previews and sends it from the shop page. If it was already sent but not signed,
 * that link stops working until the admin sends it again. Same agreement and number throughout.
 */
export async function prepareAgreement(actor: SessionUser | null, shopId: string) {
  const shop = await ownerEmailOf(shopId);
  if (shop.agreementAcceptedAt) throw conflict("The owner has already signed the agreement for this shop");
  const email = shop.owner?.user.email;
  if (!email) throw badRequest("Assign a shop owner with an email address first");
  const existing = await db.shopAgreement.findFirst({ where: { shopId, status: { not: "ACCEPTED" } }, orderBy: { createdAt: "desc" } });
  if (existing) {
    if (existing.status !== "DRAFT" || existing.sentTo !== email) {
      await db.shopAgreement.update({ where: { id: existing.id }, data: { status: "DRAFT", sentTo: email, tokenHash: null } });
      // Older copies from before one-agreement-per-shop can't be signed any more.
      await db.shopAgreement.updateMany({ where: { shopId, status: "PENDING", id: { not: existing.id } }, data: { status: "VOID", tokenHash: null } });
      await audit(actor ? actorOf(actor) : { id: null, role: "SYSTEM" }, "agreement.draft", "Shop", shopId, {
        before: { status: existing.status, sentTo: existing.sentTo },
        after: { number: existing.number, sentTo: email },
      });
    }
    return { status: "DRAFT" as const, number: existing.number, sentTo: email, sent: false };
  }
  const details = await defaultDetails();
  const number = agreementNumber();
  await db.shopAgreement.create({
    data: { shopId, number, status: "DRAFT", sentTo: email, details: details as unknown as Prisma.InputJsonValue },
  });
  await audit(actor ? actorOf(actor) : { id: null, role: "SYSTEM" }, "agreement.draft", "Shop", shopId, { after: { number } });
  await notifyAdmins({
    type: "SHOP",
    title: "Agreement ready to review",
    body: `Fill in the agreement details for ${shop.name} and send it to the owner.`,
    link: `/admin/shops/${shopId}`,
  });
  return { status: "DRAFT" as const, number, sentTo: email, sent: false };
}

/**
 * Admin opens a billing-only shop before its agreement is signed (setup, a trial), or asks for the signature again.
 * The agreement stays as it is and can be sent and signed later. Online shops always sign first.
 */
export async function setAgreementSkipped(actor: SessionUser, shopId: string, skip: boolean) {
  requireAdmin(actor);
  const shop = await db.shop.findFirst({ where: { id: shopId, deletedAt: null }, select: { mode: true, agreementAcceptedAt: true, agreementSkippedAt: true } });
  if (!shop) throw notFound("Shop");
  if (shop.agreementAcceptedAt) throw conflict("The owner has already signed the agreement for this shop");
  if (skip && shop.mode !== "BILLING") throw badRequest("Only billing-only shops can open without a signed agreement");
  if (skip === !!shop.agreementSkippedAt) return { skipped: skip };
  await db.shop.update({ where: { id: shopId }, data: skip ? { agreementSkippedAt: new Date(), agreementSkippedBy: actor.name ?? "Admin" } : { agreementSkippedAt: null, agreementSkippedBy: null } });
  await audit(actorOf(actor), skip ? "agreement.skip" : "agreement.require", "Shop", shopId);
  return { skipped: skip };
}

async function draftOf(shopId: string) {
  const d = await db.shopAgreement.findFirst({ where: { shopId, status: "DRAFT" }, orderBy: { createdAt: "desc" } });
  if (!d) throw notFound("Draft agreement");
  return d;
}

/** Admin saves the details asked for before sending (term, start date, fee, notice, extra clauses). */
export async function saveAgreementDetails(actor: SessionUser, shopId: string, details: AgreementDetails) {
  requireAdmin(actor);
  const d = await draftOf(shopId);
  await db.shopAgreement.update({ where: { id: d.id }, data: { details: details as unknown as Prisma.InputJsonValue } });
  return { number: d.number, details };
}

/** The draft as it would be sent, as a PDF marked "draft". */
export async function previewAgreementPdf(actor: SessionUser, shopId: string) {
  requireAdmin(actor);
  const d = await draftOf(shopId);
  const terms = await buildTerms(shopId, d.number, await detailsOf(d.details));
  return { pdf: await agreementPdf(terms, null, { draft: true }), filename: `Preview-${pdfName(terms, false)}` };
}

async function emailAgreement(terms: AgreementTerms, token: string) {
  const link = `${partnerSite()}/agreement/${token}`;
  let sent = true;
  try {
    const pdf = await agreementPdf(terms, null);
    await sendEmail({
      to: terms.owner.email,
      ...inviteEmail(terms, link),
      attachments: [{ filename: pdfName(terms, false), content: pdf, contentType: "application/pdf" }],
    });
  } catch (err) {
    sent = false;
    console.error("[agreement] email failed", err instanceof Error ? err.message : err);
  }
  return { link, sent };
}

/**
 * Admin verified the draft: freeze the terms and email the shop owner a PDF copy and the signing link.
 * Never throws because of email delivery: `sent: false` tells the caller to offer a resend.
 */
export async function sendAgreement(actor: SessionUser, shopId: string, details?: AgreementDetails) {
  requireAdmin(actor);
  const shop = await ownerEmailOf(shopId);
  if (shop.agreementAcceptedAt) throw conflict("The owner has already signed the agreement for this shop");
  const d = await draftOf(shopId);
  const use = details ?? (await detailsOf(d.details));
  const terms = await buildTerms(shopId, d.number, use);
  const token = randomBytes(32).toString("base64url");
  await db.$transaction([
    db.shopAgreement.updateMany({ where: { shopId, status: "PENDING", id: { not: d.id } }, data: { status: "VOID", tokenHash: null } }),
    db.shopAgreement.update({
      where: { id: d.id },
      data: {
        status: "PENDING",
        tokenHash: hashToken(token),
        sentTo: terms.owner.email,
        sentAt: new Date(),
        sentById: actor.id,
        details: use as unknown as Prisma.InputJsonValue,
        terms: terms as unknown as Prisma.InputJsonValue,
      },
    }),
  ]);
  const { link, sent } = await emailAgreement(terms, token);
  await audit(actorOf(actor), "agreement.issue", "Shop", shopId, { after: { number: d.number, sentTo: terms.owner.email, sent, details: use } });
  return { status: "PENDING" as const, number: d.number, sentTo: terms.owner.email, sent, devLink: exposeLink() ? link : undefined };
}

/** Admin, the shop's dealer or the owner asks for the sent agreement again: same terms, new link (the old one stops working). */
export async function resendAgreement(actor: SessionUser, shopId: string) {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { dealerId: true, ownerId: true, deletedAt: true },
  });
  if (!shop || shop.deletedAt) throw notFound("Shop");
  const allowed =
    actor.role === "SUPER_ADMIN" ||
    (actor.role === "DEALER" && actor.dealerId != null && shop.dealerId === actor.dealerId) ||
    (actor.role === "SHOP_OWNER" && actor.shopOwnerId != null && shop.ownerId === actor.shopOwnerId);
  if (!allowed) throw forbidden();
  const ag = await db.shopAgreement.findFirst({ where: { shopId, status: "PENDING" }, orderBy: { sentAt: "desc" } });
  if (!ag?.terms) throw badRequest("The agreement hasn't been sent yet. The Dukaan Express team reviews it and emails it to the owner.");
  if (ag.sentAt && Date.now() - ag.sentAt.getTime() < 60_000) throw badRequest("The agreement was just sent. Please wait a minute before sending it again.");
  // Same agreement, new link: the previous link stops working.
  const token = randomBytes(32).toString("base64url");
  await db.shopAgreement.update({ where: { id: ag.id }, data: { tokenHash: hashToken(token), sentAt: new Date() } });
  const terms = ag.terms as unknown as AgreementTerms;
  const number = ag.number;
  const { link, sent } = await emailAgreement(terms, token);
  await audit(actorOf(actor), "agreement.resend", "Shop", shopId, { after: { number, sentTo: ag.sentTo, sent } });
  return { status: "PENDING" as const, number, sentTo: ag.sentTo, sent, devLink: exposeLink() ? link : undefined };
}

/** After onboarding / owner changes: a shop with an owner that hasn't signed gets a draft for the admin to review. */
export async function issueAgreementIfNeeded(actor: SessionUser | null, shopId: string) {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { agreementAcceptedAt: true, owner: { select: { user: { select: { email: true } } } } },
  });
  if (!shop || shop.agreementAcceptedAt || !shop.owner?.user.email) return null;
  return prepareAgreement(actor, shopId);
}

// ───────────────────────────── Owner: view, code, sign ─────────────────────────────

async function byToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw notFound("Agreement");
  const ag = await db.shopAgreement.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      shop: {
        select: { id: true, name: true, isActive: true, deletedAt: true },
      },
    },
  });
  if (!ag || ag.shop.deletedAt) throw notFound("Agreement");
  return ag;
}

const maskEmail = (e: string) => {
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}${"*".repeat(Math.max(1, u.length - 2))}@${d}`;
};

/** What the public agreement page shows. */
export async function agreementForToken(token: string) {
  const ag = await byToken(token);
  return {
    id: ag.id,
    status: ag.status,
    number: ag.number,
    terms: ag.terms as unknown as AgreementTerms,
    email: maskEmail(ag.sentTo),
    shopName: ag.shop.name,
    acceptedAt: ag.acceptedAt,
    acceptedName: ag.acceptedName,
  };
}

export async function sendAgreementCode(token: string) {
  const ag = await byToken(token);
  if (ag.status !== "PENDING")
    throw badRequest(
      ag.status === "ACCEPTED" ? "This agreement is already signed" : "This link has been replaced by a newer email. Please use the latest one.",
    );
  const r = await issueEmailCode(normaliseEmail(ag.sentTo), "AGREEMENT");
  return { ...r, email: maskEmail(ag.sentTo) };
}

export async function acceptAgreement(token: string, input: { name: string; code: string }, meta: { ip: string; userAgent: string | null }) {
  const ag = await byToken(token);
  if (ag.status === "ACCEPTED") throw badRequest("This agreement is already signed");
  if (ag.status !== "PENDING") throw badRequest("This link has been replaced by a newer email. Please use the latest one.");
  const email = normaliseEmail(ag.sentTo);
  await consumeEmailCode(email, "AGREEMENT", input.code);
  const now = new Date();
  const terms = ag.terms as unknown as AgreementTerms;

  const activated = await db.$transaction(async (tx) => {
    const done = await tx.shopAgreement.updateMany({
      where: { id: ag.id, status: "PENDING" },
      data: {
        status: "ACCEPTED",
        acceptedAt: now,
        acceptedName: input.name,
        acceptedIp: meta.ip,
        acceptedUserAgent: meta.userAgent?.slice(0, 300) ?? null,
      },
    });
    if (done.count !== 1) throw badRequest("This agreement is no longer open for signing");
    const shop = await tx.shop.findUniqueOrThrow({
      where: { id: ag.shopId },
      include: { address: true, owner: { select: { userId: true } } },
    });
    const canGoLive = shop.mode !== "BILLING" && shop.approvalStatus === "APPROVED" && !!shop.address && !!shop.ownerId;
    await tx.shop.update({
      where: { id: shop.id },
      data: {
        agreementAcceptedAt: now,
        ...(canGoLive ? { isActive: true } : {}),
      },
    });
    // The code proved the owner controls this email.
    if (shop.owner)
      await tx.user.updateMany({
        where: { id: shop.owner.userId, email, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
    return { canGoLive, billingOnly: shop.mode === "BILLING", dealerId: shop.dealerId, ownerUserId: shop.owner?.userId ?? null };
  });

  await audit({ id: null, role: "SHOP_OWNER" }, "agreement.accept", "Shop", ag.shopId, {
    after: {
      number: ag.number,
      name: input.name,
      ip: meta.ip,
      activated: activated.canGoLive,
    },
  });
  await notifyAdmins({
    type: "SHOP",
    title: "Seller agreement signed",
    body: `${ag.shop.name} signed agreement ${ag.number}${activated.canGoLive ? " and is now live" : ""}`,
    link: `/admin/shops/${ag.shopId}`,
  });
  if (activated.dealerId) {
    const dealer = await db.dealer.findUnique({
      where: { id: activated.dealerId },
      select: { userId: true },
    });
    if (dealer)
      await notifyUsers([dealer.userId], {
        type: "SHOP",
        title: "Shop agreement signed",
        body: `${ag.shop.name} signed the agreement${activated.canGoLive ? " and is now live" : ""}`,
        link: `/dealer/shops/${ag.shopId}`,
      });
  }
  await notifyShop(ag.shopId, {
    type: "SHOP",
    title: "Agreement signed",
    body: activated.billingOnly
      ? "Thanks! You can start billing."
      : activated.canGoLive
        ? "Your shop is live. Add products to start getting orders."
        : "Thanks! Your shop will go live once approved.",
    link: "/shop",
  });
  try {
    const pdf = await agreementPdf(terms, {
      acceptedAt: now,
      acceptedName: input.name,
      acceptedIp: meta.ip,
    });
    await sendEmail({
      to: email,
      ...signedEmail(terms, now),
      attachments: [
        {
          filename: pdfName(terms, true),
          content: pdf,
          contentType: "application/pdf",
        },
      ],
    });
  } catch (err) {
    console.error("[agreement] signed copy email failed", err instanceof Error ? err.message : err);
  }
  // The shop is live (or, billing only, ready to bill): the owner's account is ready, so send the welcome with their login details.
  if ((activated.canGoLive || activated.billingOnly) && activated.ownerUserId) await releaseWelcome(activated.ownerUserId);
  return { signed: true, activated: activated.canGoLive };
}

// ───────────────────────────── Copies ─────────────────────────────

/** Latest agreement of a shop as a PDF, for the admin, the shop's dealer or its owner. */
export async function agreementPdfFor(actor: SessionUser, shopId: string) {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { dealerId: true, ownerId: true },
  });
  if (!shop) throw notFound("Shop");
  const allowed =
    actor.role === "SUPER_ADMIN" ||
    (actor.role === "DEALER" && actor.dealerId != null && shop.dealerId === actor.dealerId) ||
    (actor.role === "SHOP_OWNER" && actor.shopOwnerId != null && shop.ownerId === actor.shopOwnerId);
  if (!allowed) throw forbidden();
  const ag =
    (await db.shopAgreement.findFirst({
      where: { shopId, status: "ACCEPTED" },
      orderBy: { acceptedAt: "desc" },
    })) ??
    (await db.shopAgreement.findFirst({
      where: { shopId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    }));
  if (!ag) throw notFound("Agreement");
  const terms = ag.terms as unknown as AgreementTerms;
  const pdf = await agreementPdf(
    terms,
    ag.status === "ACCEPTED" && ag.acceptedAt
      ? {
          acceptedAt: ag.acceptedAt,
          acceptedName: ag.acceptedName,
          acceptedIp: ag.acceptedIp,
        }
      : null,
  );
  return { pdf, filename: pdfName(terms, ag.status === "ACCEPTED") };
}

/** Summary for admin / dealer / owner screens: the shop's agreement. */
export async function agreementSummary(shopId: string) {
  const ag = await db.shopAgreement.findFirst({
    where: { shopId, status: { in: ["DRAFT", "PENDING", "ACCEPTED"] } },
    orderBy: [{ acceptedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
  });
  if (!ag) return null;
  return {
    number: ag.number,
    status: ag.status,
    sentTo: ag.sentTo,
    sentAt: ag.sentAt,
    acceptedAt: ag.acceptedAt,
    acceptedName: ag.acceptedName,
    acceptedIp: ag.acceptedIp,
    details: await detailsOf(ag.details),
  };
}
