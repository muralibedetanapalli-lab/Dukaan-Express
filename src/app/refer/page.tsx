import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Gift, Store, Wallet } from "lucide-react";
import QRCode from "qrcode";
import { getSessionUser } from "@/server/auth/session";
import { partnerUrl } from "@/server/env";
import { channelStatus } from "@/server/services/channel";
import { referralOverview, takenBack } from "@/server/services/referral";
import { getSettings } from "@/server/services/settings";
import { Card } from "@/components/ui/card";
import { EmptyState, StatCard } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { fmtDate } from "@/lib/format";
import { bpsToPercent, formatINR } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { planLabel } from "@/lib/plans";
import { CHANNEL_STATUS, REWARD_KIND, REWARD_STATUS } from "@/lib/referral";
import { BankAccountCard } from "@/app/shop/earnings/payout-client";
import { JoinButton, PanCard, ShareCard } from "./refer-client";

export default async function ReferPage() {
  const user = (await getSessionUser())!;
  const [o, settings] = await Promise.all([referralOverview(user.id), getSettings()]);
  const r = settings.referral;
  const rates = (
    <p className="text-sm text-muted-foreground">
      You earn <b className="text-foreground">{formatINR(r.standardReward)}</b> for each Standard plan and <b className="text-foreground">{formatINR(r.proReward)}</b> for each Pro plan your shops pay for, and again when they renew. For custom plans you earn <b className="text-foreground">{bpsToPercent(r.customBps)}</b> of the money received, before GST. TDS is deducted
      where the law requires it.
    </p>
  );

  // Ordinary dealers have no Refer & Earn account.
  if (!o && user.role === "DEALER") redirect("/dealer");
  if (!o) {
    return (
      <Card className="mx-auto max-w-xl gap-4 p-6">
        <div className="grid size-12 place-items-center rounded-2xl bg-secondary text-primary">
          <Gift className="size-6" />
        </div>
        <h1 className="text-xl font-bold">Refer shops and earn</h1>
        {r.enabled ? (
          <>
            {rates}
            <JoinButton />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Refer &amp; Earn isn&apos;t open yet. Please check back soon.</p>
        )}
      </Card>
    );
  }

  const active = o.partner.status === "ACTIVE" && r.enabled;
  const link = `${partnerUrl()}/partner-signup?ref=${o.partner.code}`;
  const channel = await channelStatus(o.partner.id);
  const qr = await QRCode.toString(link, { type: "svg", margin: 1 });
  const missing = !o.partner.panLast4 || !o.partner.bank;

  return (
    <div className="space-y-5">
      {o.partner.status === "SUSPENDED" && (
        <p className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            Your referral account is suspended{o.partner.suspendReason ? `: ${o.partner.suspendReason}` : ""}. Contact {settings.platform.supportEmail}.
          </span>
        </p>
      )}
      {o.partner.status === "ACTIVE" && !r.enabled && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">New referrals are closed for now. You still earn from the shops you already referred.</p>
      )}
      <ShareCard code={o.partner.code} link={link} qr={qr} active={active} />
      {rates}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Shops" value={o.shops.length} icon={Store} />
        <StatCard label="Checking" value={formatINR(o.totals.pending)} icon={Clock} tone="warning" hint={`Approved after ${r.holdDays} days`} />
        <StatCard label="To be paid" value={formatINR(o.totals.approved)} icon={Wallet} tone="primary" hint={o.totals.toRecover ? `${formatINR(o.totals.toRecover)} will be deducted` : "Before TDS"} />
        <StatCard label="Paid to you" value={formatINR(o.totals.paidNet)} icon={CheckCircle2} tone="success" hint={o.totals.tds ? `${formatINR(o.totals.tds)} TDS deducted` : undefined} />
      </div>

      <Card className="gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Regional Channel Partner</p>
            <p className="text-sm text-muted-foreground">
              {channel.application && channel.application.status !== "WITHDRAWN"
                ? `Your application for ${channel.application.territory}`
                : channel.paid >= channel.needed
                  ? "You have enough paid shops to apply for your own region."
                  : `Bring ${channel.needed} paid shops and you can apply to run a region.`}
            </p>
          </div>
          {channel.application && channel.application.status !== "WITHDRAWN" ? (
            <Pill tone={CHANNEL_STATUS[channel.application.status].tone}>{CHANNEL_STATUS[channel.application.status].label}</Pill>
          ) : null}
          {(channel.application || channel.paid >= channel.needed) && (
            <Button asChild size="sm" variant={channel.application?.status === "AGREEMENT_SENT" || !channel.application ? "default" : "outline"}>
              <Link href="/refer/channel">{channel.application?.status === "AGREEMENT_SENT" ? "Read and sign" : channel.application ? "Open" : "Apply"}</Link>
            </Button>
          )}
        </div>
        {channel.application?.status !== "ACTIVE" && (
          <div className="space-y-1">
            <Progress value={Math.min(100, (channel.paid / channel.needed) * 100)} aria-label="Paid shops" />
            <p className="text-xs text-muted-foreground">
              {channel.paid} of {channel.needed} paid shops. A shop counts once its reward is approved.
            </p>
          </div>
        )}
      </Card>

      {missing && (o.totals.pending > 0 || o.totals.approved > 0) && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-900">Add your PAN and bank account below so we can pay you.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <PanCard last4={o.partner.panLast4} />
        <BankAccountCard bank={o.partner.bank} locked={false} endpoint="/referral/bank-account" referrer />
      </div>

      <Card className="gap-0 p-0">
        <p className="border-b px-4 py-3 font-semibold">Rewards</p>
        {o.rewards.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No rewards yet. You earn when a shop you referred pays for a plan.</p>
        ) : (
          <ul className="divide-y">
            {o.rewards.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{x.shop.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {x.kind === "CUSTOM" ? `${REWARD_KIND.CUSTOM} · ${bpsToPercent(x.rateBps ?? 0)} of ${formatINR((x.baseAmount ?? 0) - x.excludedAmount)} · ${fmtDate(x.paidOn)}` : `${REWARD_KIND[x.kind]} · ${planLabel(x.plan)} · ${fmtDate(x.createdAt)}`}
                  </p>
                  {x.status === "PENDING" && <p className="text-xs text-muted-foreground">Can be approved from {fmtDate(x.eligibleAt)}</p>}
                  {x.reason && <p className="text-xs text-red-600">{x.reversedAt ? `${formatINR(takenBack(x))} taken back: ${x.reason}` : x.reason}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <p className={`font-bold tabular-nums ${x.status === "REJECTED" || (x.reversedAt && takenBack(x) >= x.amount) ? "text-muted-foreground line-through" : ""}`}>{formatINR(x.amount)}</p>
                  {x.reversedAt ? <Pill tone="danger">{takenBack(x) >= x.amount ? "Taken back" : "Part taken back"}</Pill> : <Pill tone={REWARD_STATUS[x.status].tone}>{REWARD_STATUS[x.status].label}</Pill>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {o.payouts.length > 0 && (
        <Card className="gap-0 p-0">
          <p className="border-b px-4 py-3 font-semibold">Payouts</p>
          <ul className="divide-y">
            {o.payouts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 text-xs text-muted-foreground">
                  <p className="text-sm font-semibold text-foreground">{fmtDate(p.paidAt)}</p>
                  <p>
                    {p.payoutMethod} · Ref <span className="font-mono break-all">{p.reference}</span>
                  </p>
                  <p>
                    {formatINR(p.grossAmount)} earned{p.recoveredAmount ? `, ${formatINR(p.recoveredAmount)} taken back` : ""}, {formatINR(p.tdsAmount)} TDS ({bpsToPercent(p.tdsBps)})
                  </p>
                </div>
                <p className="shrink-0 font-bold tabular-nums text-emerald-700">{formatINR(p.netAmount)}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {o.shops.length === 0 ? (
        <EmptyState icon={Store} title="No shops yet" description="Share your code with shop owners. Shops that sign up with it show here." />
      ) : (
        <Card className="gap-0 p-0">
          <p className="border-b px-4 py-3 font-semibold">Shops you referred</p>
          <ul className="divide-y">
            {o.shops.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{s.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.address?.city ? `${s.address.city} · ` : ""}Joined {fmtDate(s.referredAt)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <Pill tone={s.plan === "FREE" ? "neutral" : "success"}>{planLabel(s.plan)}</Pill>
                  {s.planValidUntil && <p className="mt-1 text-xs text-muted-foreground">Until {fmtDate(s.planValidUntil)}</p>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
