import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, Users, Wallet } from "lucide-react";
import { ActionButton } from "@/components/admin/action-button";
import { EmptyState, PageHeader, StatCard } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fmtAgo, fmtDate } from "@/lib/format";
import { bpsToPercent, formatINR } from "@/lib/money";
import { planLabel } from "@/lib/plans";
import { CHANNEL_STATUS, REWARD_KIND } from "@/lib/referral";
import { db } from "@/server/db";
import { istToday } from "@/server/services/agreement";
import { termEnd } from "@/lib/agreement-template";
import { channelAdmin } from "@/server/services/channel";
import { referralAdmin, takenBack } from "@/server/services/referral";
import { renewalsAdmin } from "@/server/services/referral-renewals";
import { getSettings } from "@/server/services/settings";
import { CopyValue } from "../finance/finance-actions";
import { ChannelAgreementButton, ChannelLoginButton } from "./channel-actions";
import { ApproveCustom, PayReferrer, ReferralSettings, SyncDeals } from "./referral-actions";

export const metadata = { title: "Refer & Earn" };
export const dynamic = "force-dynamic";

function Flags({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs font-medium text-red-700">
      {items.map((f) => (
        <li key={f} className="flex items-start gap-1">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {f}
        </li>
      ))}
    </ul>
  );
}

export default async function AdminReferralsPage() {
  const [d, settings, channel, renewals, areas] = await Promise.all([
    referralAdmin(),
    getSettings(true),
    channelAdmin(),
    renewalsAdmin(),
    db.serviceArea.findMany({ orderBy: [{ state: "asc" }, { city: "asc" }], select: { id: true, city: true, state: true, pincodes: true, dealer: { select: { id: true, user: { select: { name: true } } } } } }),
  ]);
  const regions = areas.map((a) => ({ id: a.id, label: `${a.city}${a.pincodes.length ? ` ${a.pincodes.join(", ")}` : ""}, ${a.state}`, dealerId: a.dealer?.id ?? null, dealerName: a.dealer?.user.name ?? null }));
  const r = settings.referral;
  const now = new Date();
  const today = istToday();
  const applied = channel.filter((c) => c.status === "SUBMITTED").length;
  const ready = d.pending.filter((x) => x.eligibleAt <= now).length;
  const owed = d.toPay.reduce((s, p) => s + p.gross - p.recovered, 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Refer & Earn" description="People who refer shops and what they earn on paid plans." actions={<Pill tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "Open" : "Closed"}</Pill>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Referrers" value={d.partners.length} icon={Users} />
        <StatCard label="To approve" value={ready} icon={Clock} tone="warning" hint={`${d.pending.length - ready} still in the waiting period`} />
        <StatCard label="To pay" value={formatINR(owed)} icon={Wallet} tone="primary" hint="Before TDS" />
        <StatCard label="Paid out" value={formatINR(d.paidNet)} icon={CheckCircle2} tone="success" hint={`${formatINR(d.tds)} TDS deducted`} />
      </div>

      <Tabs defaultValue="approve">
        <div className="max-w-full overflow-x-auto overflow-y-hidden">
          <TabsList>
            <TabsTrigger value="approve">Approve ({d.pending.length})</TabsTrigger>
            <TabsTrigger value="pay">Pay ({d.toPay.length})</TabsTrigger>
            <TabsTrigger value="channel">Channel Partners{applied ? ` (${applied})` : ""}</TabsTrigger>
            <TabsTrigger value="renewals">Renewals ({renewals.length})</TabsTrigger>
            <TabsTrigger value="people">Referrers</TabsTrigger>
            <TabsTrigger value="history">Payouts</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="approve" className="mt-4 space-y-3">
          <SyncDeals />
          <Card className="gap-0 overflow-hidden p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Shop</TableHead>
                  <TableHead>Paid for</TableHead>
                  <TableHead>Referrer</TableHead>
                  <TableHead className="text-right">Reward</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.pending.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                      No rewards waiting
                    </TableCell>
                  </TableRow>
                )}
                {d.pending.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell>
                      <Link href={`/admin/shops/${x.shop.id}`} className="font-semibold text-primary hover:underline">
                        {x.shop.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-sm">
                      {x.kind === "CUSTOM" ? REWARD_KIND.CUSTOM : `${planLabel(x.plan)} · ${REWARD_KIND[x.kind]}`}
                      <span className="block text-xs text-muted-foreground">
                        {x.kind === "CUSTOM" ? `${formatINR(x.baseAmount)} before GST on ${fmtDate(x.paidOn)}` : `${formatINR(x.planPurchase?.baseAmount)} + GST on ${fmtDate(x.planPurchase?.paidAt)}`}
                      </span>
                      {x.kind === "CUSTOM" && (
                        <span className="block max-w-56 text-xs whitespace-normal text-muted-foreground">
                          {x.invoiceNumber} · {x.receiptNumber} · {x.description}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm whitespace-normal">
                      {x.partner.user.name} <span className="font-mono text-xs text-muted-foreground">{x.partner.code}</span>
                      {x.partner.status === "SUSPENDED" && <Pill tone="danger">Suspended</Pill>}
                      <Flags items={d.flags.get(x.partnerId) ?? []} />
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{formatINR(x.amount)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {x.eligibleAt <= now && x.kind === "CUSTOM" ? (
                          <ApproveCustom id={x.id} shop={x.shop.name} base={x.baseAmount ?? 0} rateBps={x.rateBps ?? 0} description={x.description} />
                        ) : x.eligibleAt <= now ? (
                          <ActionButton path={`/admin/referrals/rewards/${x.id}`} body={{ action: "approve" }} success="Approved">
                            Approve
                          </ActionButton>
                        ) : (
                          <span className="text-xs text-muted-foreground">From {fmtDate(x.eligibleAt)}</span>
                        )}
                        <ActionButton path={`/admin/referrals/rewards/${x.id}`} body={{ action: "reject" }} requireReason destructive variant="outline" confirm={{ title: "Reject this reward?", description: "The referrer sees your reason.", label: "Reject" }} success="Rejected">
                          Reject
                        </ActionButton>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="pay" className="mt-4 space-y-3">
          {r.tdsBps == null && d.toPay.length > 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Set the TDS rate in Settings before recording payouts.</p>}
          {d.toPay.length === 0 && <EmptyState icon={Wallet} title="Nothing to pay" description="Approved rewards show here, grouped by referrer." />}
          {d.toPay.map((p) => {
            const blocked = p.status !== "ACTIVE" ? "Suspended" : !p.pan ? "Waiting for their PAN" : !p.bank ? "Waiting for their bank account" : p.recovered >= p.gross ? "More to take back than approved" : null;
            return (
              <Card key={p.id} className="gap-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {p.name} <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {p.phone} · approved {p.since ? fmtAgo(p.since) : ""}
                    </p>
                    <Flags items={d.flags.get(p.id) ?? []} />
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold tabular-nums text-primary">{formatINR(p.gross - p.recovered)}</p>
                    <p className="text-xs text-muted-foreground">before TDS{p.recovered ? `, after taking back ${formatINR(p.recovered)}` : ""}</p>
                  </div>
                </div>
                <ul className="space-y-1 text-sm">
                  {p.shops.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2">
                      <span>
                        {s.name} · {formatINR(s.amount)}
                      </span>
                      <ActionButton path={`/admin/referrals/rewards/${s.id}`} body={{ action: "reject" }} requireReason destructive variant="ghost" confirm={{ title: `Reject the reward for ${s.name}?`, label: "Reject" }} success="Rejected">
                        Reject
                      </ActionButton>
                    </li>
                  ))}
                </ul>
                {p.bank && (
                  <dl className="grid grid-cols-2 gap-2 rounded-xl bg-muted/60 p-3 text-sm md:grid-cols-4">
                    <Detail label="Account holder" value={p.bank.accountHolderName} />
                    <Detail label="Account number" value={p.bank.accountNumber} />
                    <Detail label="IFSC" value={p.bank.ifsc} />
                    {p.pan && <Detail label="PAN" value={p.pan} />}
                  </dl>
                )}
                {blocked ? <Pill tone="warning">{blocked}</Pill> : r.tdsBps != null && <div><PayReferrer id={p.id} name={p.name ?? "Referrer"} gross={p.gross} recovered={p.recovered} defaultTdsBps={r.tdsBps} /></div>}
              </Card>
            );
          })}
        </TabsContent>

        <TabsContent value="channel" className="mt-4 space-y-3">
          {channel.length === 0 && <EmptyState icon={Users} title="No applications yet" description={`Referrers can apply once they have ${r.channelMinShops} paid shops.`} />}
          {channel.map((c) => (
            <Card key={c.id} className="gap-3 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-base font-semibold">
                    {c.partner.user.name} <span className="font-mono text-xs text-muted-foreground">{c.partner.code}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {c.partner.user.phone} · {c.partner.user.email} · applied {fmtDate(c.createdAt)}
                  </p>
                </div>
                <div className="flex gap-1">
                  {c.partner.status === "SUSPENDED" && <Pill tone="danger">Suspended</Pill>}
                  {c.status === "ACTIVE" && termEnd(c.draft.startDate, c.draft.termMonths) < today && <Pill tone="danger">Term ended</Pill>}
                  <Pill tone={CHANNEL_STATUS[c.status].tone}>{CHANNEL_STATUS[c.status].label}</Pill>
                </div>
              </div>
              <dl className="grid gap-2 sm:grid-cols-2">
                <Info label="Wants to cover" value={c.territory} />
                <Info label="Paid shops" value={`${c.paidNow} now, ${c.outletCount} when they applied (${c.partner._count.shops} referred in all)`} />
                {c.cities.length > 0 && <Info label="Their shops are in" value={c.cities.map(([city, n]) => `${city} (${n})`).join(", ")} />}
                <Info label="Business" value={[c.businessName, c.gstin, c.address].filter(Boolean).join(" · ")} />
              </dl>
              <Info label="Team and experience" value={c.experience} />
              {c.reason && <Info label="Reason" value={c.reason} />}
              {c.acceptedAt && <Info label="Signed" value={`${c.acceptedName} on ${fmtDate(c.acceptedAt)} · ${c.agreementNumber}`} />}
              {c.partner.channelDealer && c.status === "ACTIVE" && (
                <Info
                  label="Channel Partner login"
                  value={`${c.partner.channelDealer.user.email} · ${bpsToPercent(c.partner.channelDealer.commissionShareBps)} of our commission · ${c.partner.channelDealer._count.shops} ${c.partner.channelDealer._count.shops === 1 ? "shop" : "shops"} · ${c.partner.channelDealer.regions.map((x) => x.city).join(", ") || "no region yet"}`}
                />
              )}
              <div className="flex flex-wrap gap-2">
                {c.status === "ACTIVE" && (
                  <ChannelLoginButton
                    id={c.id}
                    name={c.partner.user.name ?? "Referrer"}
                    ownLogin={c.partner.user.role === "REFERRER"}
                    dealer={c.partner.channelDealer && { id: c.partner.channelDealer.id, regionIds: c.partner.channelDealer.regions.map((x) => x.id) }}
                    regions={regions}
                  />
                )}
                {c.partner.channelDealer && (c.status === "ACTIVE" || c.status === "ENDED") && (
                  <Link href={`/admin/referrals/channel/${c.partner.channelDealer.id}`} className="self-center text-sm font-semibold text-primary hover:underline">
                    Orders and commission
                  </Link>
                )}
                {(c.status === "SUBMITTED" || c.status === "AGREEMENT_SENT") && <ChannelAgreementButton id={c.id} name={c.partner.user.name ?? "Referrer"} initial={c.draft} sent={c.status === "AGREEMENT_SENT"} />}
                {c.acceptedAt && (
                  <a href={`/api/v1/referral/channel/${c.id}/pdf`} target="_blank" className="self-center text-sm font-semibold text-primary hover:underline">
                    Signed agreement (PDF)
                  </a>
                )}
                {(c.status === "SUBMITTED" || c.status === "AGREEMENT_SENT" || c.status === "ACTIVE") && (
                  <ActionButton
                    path={`/admin/referrals/channel/${c.id}`}
                    body={{ action: "close" }}
                    requireReason
                    destructive
                    variant="outline"
                    confirm={c.status === "ACTIVE" ? { title: "End this appointment?", description: "Their shops, riders and regions come back to you and they stop earning on orders. What they earned so far can still be withdrawn, and referral rewards continue. They see your reason.", label: "End" } : { title: "Decline this application?", description: "They see your reason and can apply again later.", label: "Decline" }}
                    success={c.status === "ACTIVE" ? "Ended" : "Declined"}
                  >
                    {c.status === "ACTIVE" ? "End appointment" : "Decline"}
                  </ActionButton>
                )}
              </div>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="renewals" className="mt-4 space-y-3">
          {renewals.length === 0 && <EmptyState icon={Clock} title="No renewals due" description="Referred shops whose plan ends soon, or has ended, show here with their referrer's follow-ups." />}
          {renewals.map((x) => (
            <Card key={x.shopId} className="gap-2 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link href={`/admin/shops/${x.shopId}`} className="font-semibold text-primary hover:underline">
                    {x.business}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono">{x.ref}</span> · referred by {x.partner.name} ({x.partner.code}, {x.partner.phone})
                  </p>
                </div>
                <div className="text-right">
                  <Pill tone={x.daysLeft! > 0 ? "warning" : "danger"}>{x.renewal}</Pill>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {x.plan && planLabel(x.plan)} · {x.daysLeft! > 0 ? "ends" : "ended"} {fmtDate(x.until)}
                  </p>
                </div>
              </div>
              {x.followUps.length === 0 ? (
                <p className="text-xs text-muted-foreground">No follow-up written down yet</p>
              ) : (
                <ul className="space-y-1 rounded-xl bg-muted/60 p-3">
                  {x.followUps.slice(0, 5).map((f) => (
                    <li key={f.id}>
                      <span className="text-xs text-muted-foreground">
                        {fmtDate(f.createdAt)}
                        {f.done && " · Followed up"}
                        {f.remindAt && ` · Reminder for ${fmtDate(f.remindAt)}`}
                      </span>
                      {f.note && <span className="block break-words">{f.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="people" className="mt-4">
          <Card className="gap-0 overflow-hidden p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Referrer</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead className="text-right">Shops</TableHead>
                  <TableHead>PAN / bank</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.partners.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      Nobody has joined yet
                    </TableCell>
                  </TableRow>
                )}
                {d.partners.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <p className="font-semibold">
                        {p.user.name} {p.user.role === "SHOP_OWNER" && <Pill>Shop owner</Pill>} {p.status === "SUSPENDED" && <Pill tone="danger">Suspended</Pill>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {p.user.email} · {p.user.phone}
                      </p>
                    </TableCell>
                    <TableCell className="font-mono">{p.code}</TableCell>
                    <TableCell className="text-right">{p._count.shops}</TableCell>
                    <TableCell className="text-xs">
                      {p.panLast4 ? `PAN •••• ${p.panLast4}` : "No PAN"}
                      <br />
                      {p.accountLast4 ? `${p.ifsc} •••• ${p.accountLast4}` : "No bank account"}
                    </TableCell>
                    <TableCell className="text-xs">{fmtDate(p.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      {p.status === "ACTIVE" ? (
                        <ActionButton
                          path={`/admin/referrals/partners/${p.id}`}
                          method="PATCH"
                          body={{ status: "SUSPENDED" }}
                          requireReason
                          destructive
                          variant="ghost"
                          confirm={{ title: `Suspend ${p.user.name}?`, description: "Their code stops working, and nothing is approved or paid until you reactivate them. They see your reason.", label: "Suspend" }}
                          success="Suspended"
                        >
                          Suspend
                        </ActionButton>
                      ) : (
                        <ActionButton path={`/admin/referrals/partners/${p.id}`} method="PATCH" body={{ status: "ACTIVE" }} success="Reactivated">
                          Reactivate
                        </ActionButton>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="history" className="mt-4 space-y-3">
          {d.payouts.length === 0 && <EmptyState icon={CheckCircle2} title="No payouts yet" />}
          {d.payouts.map((p) => (
            <Card key={p.id} className="gap-2 p-4 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <p>
                  <b>{p.partner.user.name}</b> <span className="font-mono text-xs text-muted-foreground">{p.partner.code}</span>
                  <span className="block text-xs text-muted-foreground">
                    {fmtDate(p.paidAt)} · {p.payoutMethod} · Ref {p.reference} · PAN •••• {p.panLast4}
                  </span>
                </p>
                <p className="text-right">
                  <b className="tabular-nums">{formatINR(p.netAmount)}</b>
                  <span className="block text-xs text-muted-foreground">
                    {formatINR(p.grossAmount)}
                    {p.recoveredAmount ? ` − ${formatINR(p.recoveredAmount)} taken back` : ""} − {formatINR(p.tdsAmount)} TDS ({bpsToPercent(p.tdsBps)})
                  </span>
                </p>
              </div>
              {p.rewards.map((x) => (
                <div key={x.id} className="flex items-center justify-between gap-2 border-t pt-2">
                  <span>
                    {x.shop.name} · {formatINR(x.amount)}
                  </span>
                  {x.reversedAt ? (
                    <Pill tone="danger">{formatINR(takenBack(x))} taken back</Pill>
                  ) : (
                    <ActionButton
                      path={`/admin/referrals/rewards/${x.id}`}
                      body={{ action: "reverse" }}
                      requireReason
                      destructive
                      variant="ghost"
                      confirm={{ title: `Take back ${formatINR(x.amount)}?`, description: "Use this when the shop was refunded. It is deducted from the referrer's next payout.", label: "Take back" }}
                      success="Will be deducted from the next payout"
                    >
                      Shop refunded
                    </ActionButton>
                  )}
                </div>
              ))}
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="settings" className="mt-4">
          <ReferralSettings initial={r} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <CopyValue value={value} className="break-all" />
      </dd>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="break-words whitespace-pre-line">{value || "—"}</p>
    </div>
  );
}
