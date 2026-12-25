import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/server/db";
import type { Prisma } from "@/generated/prisma/client";
import type { SessionUser } from "@/server/auth/session";
import { badRequest, conflict, forbidden, notFound } from "@/server/errors";
import { planLabel, type ShopPlanName } from "@/lib/plans";
import { audit } from "./audit";
import { notifyUsers } from "./notification";
import { endOfDayIST, onTrial } from "./plan";
import { partnerOf, rewardFor, takenBack } from "./referral";
import { getSettings } from "./settings";

/**
 * What a referrer sees of the shops they referred, and the renewal follow-up.
 * They get a referral id, the business and owner names, the plan, its years and their rewards. Never the phone,
 * address, sales, stock or customers: only the fields picked in `toRecord` leave this file.
 * Records stay with the referrer for good: an ended plan moves the shop to the follow-ups, it's never removed.
 */

const DAY = 86400_000;
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** Stable id for a referral, e.g. REF-7K2M9QXD. */
export function referralId(shopId: string) {
  const h = createHash("sha256").update(`referral:${shopId}`).digest();
  return `REF-${Array.from(h.subarray(0, 8), (b) => ALPHABET[b % 32]).join("")}`;
}

const include = {
  owner: { select: { user: { select: { name: true } } } },
  planPurchases: { where: { status: "PAID" }, orderBy: { paidAt: "asc" }, include: { referralReward: true } },
  followUps: { orderBy: { createdAt: "desc" }, take: 30 },
} satisfies Prisma.ShopInclude;
type Row = Prisma.ShopGetPayload<{ include: typeof include }>;

export type ReferralSection = "ACTIVE" | "FOLLOW_UP" | "RENEWED" | "NONE";

/** The purchases as years: what each was (first plan, renewal, upgrade), its dates and the referrer's reward. */
function yearsOf(s: Row) {
  let year = 0;
  const kept: Row["planPurchases"] = [];
  return s.planPurchases.map((p) => {
    const kind = rewardFor(p.plan, kept, p.paidAt!, { standardReward: 0, proReward: 0 }).kind;
    if (!p.refundedAt) {
      kept.push(p);
      if (kind !== "UPGRADE") year++;
    }
    const mine = p.referralReward?.partnerId === s.referredById ? p.referralReward : null;
    return {
      id: p.id,
      year: p.refundedAt ? null : Math.max(1, year),
      kind,
      plan: p.plan,
      from: p.validFrom ?? p.paidAt!,
      to: p.validUntil,
      refunded: !!p.refundedAt,
      reward: mine && { amount: mine.amount, status: mine.status, takenBack: mine.reversedAt ? takenBack(mine) : 0 },
    };
  });
}

/** When the paid plan ends or ended. Null: never had one (or it was refunded), on trial, or a custom plan. */
function termEndOf(s: Pick<Row, "plan" | "planValidUntil" | "trialEndsAt" | "planPurchases">) {
  if (s.plan === "PAID") return null;
  if (s.plan !== "FREE" && !onTrial(s)) return s.planValidUntil;
  return s.planPurchases.filter((p) => !p.refundedAt).at(-1)?.validUntil ?? null; // the latest payment (oldest first)
}

function toRecord(s: Row, windowDays: number, now: Date) {
  const years = yearsOf(s);
  const end = termEndOf(s);
  const ended = !!end && end <= now;
  const daysLeft = end ? Math.ceil((end.getTime() - now.getTime()) / DAY) : null;
  const lastPaid = years.filter((y) => !y.refunded).at(-1);
  const renewed = years.some((y) => !y.refunded && y.kind === "RENEWAL");
  let section: ReferralSection = "NONE";
  let status = onTrial(s) ? "On free trial" : years.some((y) => y.refunded) ? "Refunded" : "Not subscribed yet";
  if (s.deletedAt) status = "Shop closed";
  else if (s.plan === "PAID") [section, status] = ["ACTIVE", "Active"];
  else if (end) {
    section = ended || daysLeft! <= windowDays ? "FOLLOW_UP" : renewed ? "RENEWED" : "ACTIVE";
    status = ended ? "Expired" : "Active";
  }
  const about = end ? s.followUps.filter((f) => f.termEnd.getTime() === end.getTime()) : [];
  const plan: ShopPlanName | null = s.plan === "PAID" ? "PAID" : !end ? null : ended ? (lastPaid?.plan ?? null) : s.plan;
  return {
    shopId: s.id,
    ref: referralId(s.id),
    business: s.name,
    owner: s.owner?.user.name ?? null,
    joined: s.referredAt,
    section,
    status,
    renewal: section === "FOLLOW_UP" ? (ended ? "Renewal pending" : "Due for renewal") : section === "RENEWED" ? "Renewed" : null,
    plan,
    year: lastPaid?.year ?? null,
    until: end,
    daysLeft,
    years: years.reverse(),
    followedUp: about.some((f) => f.done),
    nextReminder: about.find((f) => f.remindAt && !f.remindedAt)?.remindAt ?? null,
    followUps: s.followUps.map((f) => ({ id: f.id, note: f.note, done: f.done, remindAt: f.remindAt, createdAt: f.createdAt })),
  };
}
export type ReferralRecord = ReturnType<typeof toRecord>;

const byUrgency = (a: { until: Date | null }, b: { until: Date | null }) => (a.until?.getTime() ?? 0) - (b.until?.getTime() ?? 0);

export async function referralRecords(partnerId: string, now = new Date()) {
  const window = Math.max(...(await getSettings()).referral.renewalReminderDays);
  const rows = await db.shop.findMany({
    // A closed shop stays on record if it ever paid.
    where: { referredById: partnerId, OR: [{ deletedAt: null }, { planPurchases: { some: { status: "PAID" } } }] },
    orderBy: { referredAt: "desc" },
    take: 500,
    include,
  });
  const all = rows.map((r) => toRecord(r, window, now));
  const pick = (s: ReferralSection) => all.filter((r) => r.section === s);
  return { active: pick("ACTIVE"), followUps: pick("FOLLOW_UP").sort(byUrgency), renewed: pick("RENEWED"), other: pick("NONE") };
}

/** Admin: every referred shop that needs renewing, whoever referred it. */
export async function renewalsAdmin(now = new Date()) {
  const window = Math.max(...(await getSettings()).referral.renewalReminderDays);
  const rows = await db.shop.findMany({
    where: {
      referredById: { not: null },
      deletedAt: null,
      OR: [{ plan: { in: ["STANDARD", "PRO"] }, planValidUntil: { lte: new Date(now.getTime() + window * DAY) } }, { plan: "FREE", planPurchases: { some: { status: "PAID", refundedAt: null } } }],
    },
    take: 300,
    include: { ...include, referredBy: { select: { code: true, user: { select: { name: true, phone: true } } } } },
  });
  return rows
    .map((r) => ({ ...toRecord(r, window, now), partner: { code: r.referredBy!.code, name: r.referredBy!.user.name, phone: r.referredBy!.user.phone } }))
    .filter((r) => r.section === "FOLLOW_UP")
    .sort(byUrgency);
}

export const zFollowUp = z
  .object({
    shopId: z.string().min(1),
    note: z.string().trim().max(500).optional().nullable(),
    done: z.boolean().default(false),
    /** YYYY-MM-DD */
    remindOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  })
  .refine((v) => !!v.note || v.done || !!v.remindOn, "Write a note, pick a reminder date or mark it as done");

/** The referrer writes down a call, asks to be reminded, or marks the follow-up as done. */
export async function addFollowUp(user: SessionUser, input: z.infer<typeof zFollowUp>, now = new Date()) {
  const p = await partnerOf(user.id);
  if (!p) throw forbidden("Join Refer & Earn first");
  const s = await db.shop.findFirst({ where: { id: input.shopId, referredById: p.id, deletedAt: null }, include });
  if (!s) throw notFound("Referral");
  const rec = toRecord(s, Math.max(...(await getSettings()).referral.renewalReminderDays), now);
  if (rec.section !== "FOLLOW_UP") throw conflict("This shop doesn't need a renewal follow-up now");
  if (input.remindOn && endOfDayIST(input.remindOn) < now) throw badRequest("Pick today or a later day");
  // 9 in the morning on that day.
  const remindAt = input.remindOn ? new Date(`${input.remindOn}T09:00:00+05:30`) : null;
  const f = await db.referralFollowUp.create({ data: { partnerId: p.id, shopId: s.id, termEnd: rec.until!, note: input.note || null, done: input.done, remindAt } });
  await audit({ id: user.id, role: user.role }, "referral.follow_up", "ReferralFollowUp", f.id, { after: { shopId: s.id, done: f.done, remindAt, hasNote: !!f.note } });
  return { id: f.id };
}

/**
 * Cron: remind referrers about renewals. Before the end on the days in settings, on the day itself, then every few days
 * until the shop renews, the referrer marks it done or the last one is sent. If the job was off for a while only the
 * latest reminder goes out. Each is stored first, so it can't be sent twice.
 */
export async function sendRenewalReminders(now = new Date()) {
  const cfg = (await getSettings()).referral;
  const before = [...cfg.renewalReminderDays].sort((a, b) => a - b);
  const every = cfg.renewalAfterEveryDays * DAY;
  const rows = await db.shop.findMany({
    where: {
      referredBy: { is: { status: "ACTIVE" } },
      deletedAt: null,
      OR: [
        { plan: { in: ["STANDARD", "PRO"] }, planValidUntil: { lte: new Date(now.getTime() + before.at(-1)! * DAY) } },
        { plan: "FREE", planPurchases: { some: { status: "PAID", refundedAt: null, validUntil: { gt: new Date(now.getTime() - every * (cfg.renewalAfterTimes + 1)) } } } },
      ],
    },
    include: { ...include, referredBy: { select: { userId: true } } },
  });
  let sent = 0;
  for (const s of rows) {
    const end = termEndOf(s);
    if (!end) continue;
    const left = end.getTime() - now.getTime();
    let key: string | null = null;
    if (left > 0) {
      const d = before.find((x) => left <= x * DAY);
      if (d) key = `D${d}`;
    } else {
      const n = Math.floor(-left / every);
      const done = s.followUps.some((f) => f.done && f.termEnd.getTime() === end.getTime());
      if (n === 0) key = "D0";
      else if (n <= cfg.renewalAfterTimes && !done) key = `P${n}`;
    }
    if (!key) continue;
    const made = await db.renewalReminder.createMany({ data: [{ shopId: s.id, termEnd: end, key }], skipDuplicates: true });
    if (made.count !== 1) continue;
    const days = Math.ceil(left / DAY);
    const plan = planLabel(s.plan !== "FREE" ? s.plan : (s.planPurchases.filter((p) => !p.refundedAt).at(-1)?.plan ?? "FREE"));
    await notifyUsers([s.referredBy!.userId], {
      type: "SHOP",
      title: left > 0 ? `${s.name}: plan ends in ${days} ${days === 1 ? "day" : "days"}` : key === "D0" ? `${s.name}: plan has ended` : `${s.name}: renewal still pending`,
      body: `Their ${plan} plan ${left > 0 ? "is due for renewal" : "hasn't been renewed"}. Get in touch and help them renew. You earn when they pay.`,
      link: "/refer",
    }).catch(() => undefined);
    sent++;
  }
  // Reminders referrers set themselves.
  const own = await db.referralFollowUp.findMany({ where: { remindAt: { lte: now }, remindedAt: null }, take: 200, include: { partner: { select: { userId: true, status: true } }, shop: { include } } });
  for (const f of own) {
    if ((await db.referralFollowUp.updateMany({ where: { id: f.id, remindedAt: null }, data: { remindedAt: now } })).count !== 1) continue;
    // Renewed, closed or moved to someone else in the meantime: nothing to remind about.
    if (termEndOf(f.shop)?.getTime() !== f.termEnd.getTime() || f.shop.deletedAt || f.shop.referredById !== f.partnerId || f.partner.status !== "ACTIVE") continue;
    await notifyUsers([f.partner.userId], { type: "SHOP", title: `Follow up with ${f.shop.name}`, body: f.note ? `Your note: ${f.note}` : "You asked us to remind you about their renewal.", link: "/refer" }).catch(() => undefined);
    sent++;
  }
  return sent;
}
