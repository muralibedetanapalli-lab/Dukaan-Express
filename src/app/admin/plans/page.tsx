import Link from "next/link";
import { Clock, RotateCcw, ShieldCheck } from "lucide-react";
import { ActionButton } from "@/components/admin/action-button";
import { EmptyState, PageHeader, StatCard } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { formatINR } from "@/lib/money";
import { planLabel } from "@/lib/plans";
import { onTrial } from "@/server/services/plan";
import { plansAdmin } from "@/server/services/plan-refund";
import { getSettings } from "@/server/services/settings";
import { PlanSettings } from "./plan-settings";

export const metadata = { title: "Trials & refunds" };
export const dynamic = "force-dynamic";

const STATUS = {
  REQUESTED: { label: "To decide", tone: "warning" },
  PROCESSING: { label: "With Cashfree", tone: "info" },
  FAILED: { label: "Failed", tone: "danger" },
  PROCESSED: { label: "Refunded", tone: "success" },
  REJECTED: { label: "Refused", tone: "neutral" },
} as const;
const CHANGE = { TRIAL_STARTED: "Trial started", TRIAL_SWITCHED: "Switched on trial", TRIAL_ENDED: "Trial ended", PAID: "Paid", EXPIRED: "Plan ended", REFUNDED: "Refunded", ADMIN: "Changed by admin" } as const;

/** Free trials and the money-back guarantee of yearly plans. */
export default async function AdminPlansPage() {
  const [d, settings] = await Promise.all([plansAdmin(), getSettings(true)]);
  const trials = d.trials.filter(onTrial);
  const open = d.refunds.filter((r) => r.status === "REQUESTED" || r.status === "FAILED");
  return (
    <div className="space-y-5">
      <PageHeader title="Trials & refunds" description="Free trials, plan changes and money-back requests for yearly plans." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="On trial" value={trials.length} icon={Clock} tone="primary" />
        <StatCard label="To decide" value={open.length} icon={RotateCcw} tone={open.length ? "warning" : "default"} />
        <StatCard label="Refunded" value={formatINR(d.refunds.filter((r) => r.status === "PROCESSED").reduce((s, r) => s + r.amount, 0))} icon={ShieldCheck} />
      </div>
      <Tabs defaultValue="refunds">
        <div className="max-w-full overflow-x-auto overflow-y-hidden">
          <TabsList>
            <TabsTrigger value="refunds">Refunds{open.length ? ` (${open.length})` : ""}</TabsTrigger>
            <TabsTrigger value="trials">On trial ({trials.length})</TabsTrigger>
            <TabsTrigger value="changes">Plan changes</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="refunds" className="mt-4 space-y-3">
          {d.refunds.length === 0 && <EmptyState icon={RotateCcw} title="No refund requests" description="Requests from shop owners within the money-back period show here." />}
          {d.refunds.map((r) => (
            <Card key={r.id} className="gap-3 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link href={`/admin/shops/${r.shop.id}`} className="text-base font-semibold text-primary hover:underline">
                    {r.shop.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {r.shop.contactPhone} · {planLabel(r.purchase.plan)} plan, paid {fmtDate(r.purchase.paidAt)} · asked {fmtDate(r.createdAt)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold tabular-nums">{formatINR(r.amount)}</p>
                  <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>
                </div>
              </div>
              <p className="break-words">&ldquo;{r.reason}&rdquo;</p>
              {r.purchase.referralReward && r.status !== "PROCESSED" && <p className="text-xs text-muted-foreground">The referrer&apos;s {formatINR(r.purchase.referralReward.amount)} reward is cancelled when this is refunded.</p>}
              {r.decisionNote && <p className="text-muted-foreground">Your reason: {r.decisionNote}</p>}
              {r.failureReason && <p className="font-medium text-red-700">{r.failureReason}</p>}
              {(r.reference || r.processedAt) && (
                <p className="text-xs text-muted-foreground">
                  {r.processedAt && `Returned ${fmtDateTime(r.processedAt)}`}
                  {r.reference && ` · Cashfree refund ${r.reference}`}
                </p>
              )}
              {(r.status === "REQUESTED" || r.status === "FAILED" || r.status === "REJECTED") && (
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    path={`/admin/plan-refunds/${r.id}`}
                    body={{ action: "approve" }}
                    variant={r.status === "REJECTED" ? "outline" : "default"}
                    confirm={{ title: `Refund ${formatINR(r.amount)} to ${r.shop.name}?`, description: "Cashfree returns the full amount to the account they paid from. Their plan ends once the money is returned. This can't be undone.", label: "Refund" }}
                    success="Refund sent"
                  >
                    {r.status === "FAILED" ? "Try again" : r.status === "REJECTED" ? "Approve after all" : "Approve and refund"}
                  </ActionButton>
                  {r.status === "REQUESTED" && (
                    <ActionButton path={`/admin/plan-refunds/${r.id}`} body={{ action: "reject" }} requireReason destructive variant="outline" confirm={{ title: "Refuse this refund?", description: "The shop owner sees your reason.", label: "Refuse" }} success="Refused">
                      Refuse
                    </ActionButton>
                  )}
                </div>
              )}
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="trials" className="mt-4">
          {trials.length === 0 ? (
            <EmptyState icon={Clock} title="Nobody is on trial now" />
          ) : (
            <Card className="gap-0 divide-y p-0">
              {trials.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <div>
                    <Link href={`/admin/shops/${s.id}`} className="font-semibold text-primary hover:underline">
                      {s.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{s.contactPhone}</p>
                  </div>
                  <p className="text-right">
                    <b>{planLabel(s.plan)}</b>
                    <span className="block text-xs text-muted-foreground">Ends {fmtDateTime(s.trialEndsAt)}</span>
                  </p>
                </div>
              ))}
            </Card>
          )}
        </TabsContent>

        <TabsContent value="changes" className="mt-4">
          <Card className="gap-0 overflow-hidden p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Shop</TableHead>
                  <TableHead>What happened</TableHead>
                  <TableHead>Plan</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.changes.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">
                      No plan changes yet
                    </TableCell>
                  </TableRow>
                )}
                {d.changes.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="text-xs">{fmtDateTime(c.createdAt)}</TableCell>
                    <TableCell>
                      <Link href={`/admin/shops/${c.shop.id}`} className="font-semibold text-primary hover:underline">
                        {c.shop.name}
                      </Link>
                    </TableCell>
                    <TableCell>{CHANGE[c.kind]}</TableCell>
                    <TableCell>
                      {c.fromPlan === c.toPlan ? planLabel(c.toPlan) : `${planLabel(c.fromPlan)} to ${planLabel(c.toPlan)}`}
                      {c.validUntil && <span className="block text-xs text-muted-foreground">Until {fmtDate(c.validUntil)}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="settings" className="mt-4">
          <PlanSettings initial={settings.plans} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
