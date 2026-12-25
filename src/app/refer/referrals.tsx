import { CheckCircle2, Store } from "lucide-react";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fmtDate } from "@/lib/format";
import { formatINR } from "@/lib/money";
import { planLabel } from "@/lib/plans";
import { REWARD_KIND, REWARD_STATUS } from "@/lib/referral";
import type { ReferralRecord, referralRecords } from "@/server/services/referral-renewals";
import { FollowUpButton } from "./follow-up-button";

type Years = ReferralRecord["years"];

function Reward({ reward }: { reward: Years[number]["reward"] }) {
  if (!reward) return <span className="text-xs text-muted-foreground">No reward</span>;
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <b className="tabular-nums">{formatINR(reward.amount)}</b>
      {reward.takenBack > 0 ? <Pill tone="danger">Taken back</Pill> : <Pill tone={REWARD_STATUS[reward.status].tone}>{REWARD_STATUS[reward.status].label}</Pill>}
    </span>
  );
}

/** One referral. Only what `toRecord` picked is available here: no phone, address, sales or customers. */
function Referral({ r }: { r: ReferralRecord }) {
  const latest = r.years.find((y) => !y.refunded) ?? r.years[0];
  return (
    <Card className="gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold break-words">{r.business}</p>
          {r.owner && <p className="text-sm">{r.owner}</p>}
          <p className="font-mono text-xs text-muted-foreground">{r.ref}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Pill tone={r.status === "Active" ? "success" : r.status === "Expired" ? "danger" : "neutral"}>{r.status}</Pill>
          {r.renewal && <Pill tone={r.section === "RENEWED" ? "success" : "warning"}>{r.renewal}</Pill>}
        </div>
      </div>
      {r.plan ? (
        <p className="text-sm">
          <b>{planLabel(r.plan)}</b> plan{r.year ? ` · Year ${r.year}` : ""}
          {r.until && (
            <span className={r.section === "FOLLOW_UP" ? "font-medium text-red-700" : "text-muted-foreground"}>
              {" "}
              · {r.daysLeft! > 0 ? `ends ${fmtDate(r.until)}${r.section === "FOLLOW_UP" ? ` (${r.daysLeft} ${r.daysLeft === 1 ? "day" : "days"})` : ""}` : `ended ${fmtDate(r.until)}`}
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Signed up {fmtDate(r.joined)}</p>
      )}
      {latest?.reward && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">Latest reward</span>
          <Reward reward={latest.reward} />
        </div>
      )}
      {r.section === "FOLLOW_UP" && (
        <div className="flex flex-wrap items-center gap-2">
          <FollowUpButton shopId={r.shopId} business={r.business} />
          {r.followedUp && (
            <span className="flex items-center gap-1 text-sm font-medium text-emerald-700">
              <CheckCircle2 className="size-4" /> Followed up
            </span>
          )}
          {r.nextReminder && <span className="text-xs text-muted-foreground">We&apos;ll remind you on {fmtDate(r.nextReminder)}</span>}
        </div>
      )}
      {(r.years.length > 0 || r.followUps.length > 0) && (
        <details className="group border-t pt-2 text-sm">
          <summary className="cursor-pointer font-semibold text-primary">History</summary>
          <ul className="mt-2 divide-y">
            {r.years.map((y) => (
              <li key={y.id} className="flex items-start justify-between gap-3 py-2">
                <div>
                  <p className="font-medium">
                    {y.refunded ? "Refunded" : `Year ${y.year}`} · {planLabel(y.plan)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {REWARD_KIND[y.kind]} · {fmtDate(y.from)} to {fmtDate(y.to)}
                  </p>
                </div>
                <Reward reward={y.reward} />
              </li>
            ))}
          </ul>
          {r.followUps.length > 0 && (
            <ul className="mt-2 space-y-2 rounded-xl bg-muted/60 p-3">
              {r.followUps.map((f) => (
                <li key={f.id}>
                  <p className="text-xs text-muted-foreground">
                    {fmtDate(f.createdAt)}
                    {f.done && " · Followed up"}
                    {f.remindAt && ` · Reminder for ${fmtDate(f.remindAt)}`}
                  </p>
                  {f.note && <p className="break-words whitespace-pre-line">{f.note}</p>}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </Card>
  );
}

export function Referrals({ records }: { records: Awaited<ReturnType<typeof referralRecords>> }) {
  const tabs = [
    { key: "active", label: "Active", rows: records.active, empty: "Shops with a running paid plan show here." },
    { key: "followups", label: "Renewal follow-ups", rows: records.followUps, empty: "Shops whose plan ends soon, or has ended, show here so you can help them renew." },
    { key: "renewed", label: "Renewal completed", rows: records.renewed, empty: "Shops that renewed show here." },
    { key: "other", label: "No plan yet", rows: records.other, empty: "Shops that signed up with your code but haven't bought a plan show here." },
  ];
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-bold">Your referrals</h2>
      <Tabs defaultValue={records.followUps.length ? "followups" : records.active.length || !records.other.length ? "active" : "other"}>
        <div className="max-w-full overflow-x-auto overflow-y-hidden">
          <TabsList>
            {tabs.map((t) => (
              <TabsTrigger key={t.key} value={t.key}>
                {t.label} ({t.rows.length})
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="mt-3">
            {t.rows.length === 0 ? (
              <EmptyState icon={Store} title="Nothing here yet" description={t.empty} />
            ) : (
              <div className="grid items-start gap-3 md:grid-cols-2">
                {t.rows.map((r) => (
                  <Referral key={r.shopId} r={r} />
                ))}
              </div>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
