import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2, FileSignature } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { channelStatus, termsOf } from "@/server/services/channel";
import { partnerOf } from "@/server/services/referral";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/shared/status-badge";
import { fmtDate } from "@/lib/format";
import { CHANNEL_STATUS } from "@/lib/referral";
import { ApplyForm, SignChannel, WithdrawButton } from "./channel-client";

export const metadata = { title: "Regional Channel Partner" };

export default async function ChannelPage() {
  const user = (await getSessionUser())!;
  const p = await partnerOf(user.id);
  if (!p) redirect("/refer");
  const { paid, needed, application: a, loginEmail } = await channelStatus(p.id);
  const terms = a && (a.status === "AGREEMENT_SENT" || a.acceptedAt) ? termsOf(a) : null;
  const closed = !a || a.status === "DECLINED" || a.status === "WITHDRAWN" || a.status === "ENDED";
  const ready = p.status === "ACTIVE" && paid >= needed;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/refer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
        <ArrowLeft className="size-4" /> Refer &amp; Earn
      </Link>
      <div>
        <h1 className="text-xl font-bold">Regional Channel Partner</h1>
        <p className="mt-1 text-sm text-muted-foreground">Channel Partners onboard and look after shops in their region, coordinate delivery partners and grow local orders. It needs our approval and a separate agreement.</p>
      </div>

      {a && a.status !== "WITHDRAWN" && (
        <Card className="gap-2 p-4 text-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{a.territory}</p>
              <p className="text-xs text-muted-foreground">Applied {fmtDate(a.createdAt)}</p>
            </div>
            <Pill tone={CHANNEL_STATUS[a.status].tone}>{CHANNEL_STATUS[a.status].label}</Pill>
          </div>
          {a.status === "SUBMITTED" && <p className="text-muted-foreground">We&apos;re looking at your shops, region and experience. You&apos;ll get a notification.</p>}
          {a.reason && <p className="rounded-lg bg-muted p-2">{a.reason}</p>}
          {a.status === "ACTIVE" && (
            <p className="flex items-center gap-2 text-emerald-700">
              <CheckCircle2 className="size-4" /> Signed by {a.acceptedName} on {fmtDate(a.acceptedAt)}
            </p>
          )}
          {a.status === "ACTIVE" && user.role !== "DEALER" && (
            <p className="text-muted-foreground">{loginEmail ? `Sign in with ${loginEmail} to manage your region, shops and riders.` : "We're setting up your region and shops. You'll get a notification when your Channel Partner screens are ready."}</p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {a.status === "ACTIVE" && user.role === "DEALER" && (
              <Link href="/dealer" className="font-semibold text-primary hover:underline">
                Manage shops and riders
              </Link>
            )}
            {terms && (
              <a href={`/api/v1/referral/channel/${a.id}/pdf`} target="_blank" className="font-semibold text-primary hover:underline">
                Agreement (PDF)
              </a>
            )}
            {(a.status === "SUBMITTED" || a.status === "AGREEMENT_SENT") && <WithdrawButton />}
          </div>
        </Card>
      )}

      {a?.status === "AGREEMENT_SENT" && terms && (
        <>
          <Card className="gap-4 p-5 text-sm">
            <div className="flex items-center gap-2">
              <FileSignature className="size-5 text-primary" />
              <h2 className="text-lg font-bold">Your agreement</h2>
              <span className="ml-auto text-xs text-muted-foreground">{terms.number}</span>
            </div>
            <p className="text-muted-foreground">
              Between {terms.platform.entity} and {terms.shop.name}, {terms.shop.address}
            </p>
            {terms.sections.map((s) => (
              <section key={s.title}>
                <h3 className="mb-1 font-semibold">{s.title}</h3>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {s.items.map((i, n) => (
                    <li key={n}>{i}</li>
                  ))}
                </ul>
              </section>
            ))}
          </Card>
          <SignChannel number={terms.number} email={terms.owner.email} name={terms.owner.name} />
        </>
      )}

      {closed &&
        (ready ? (
          <ApplyForm missing={!p.panLast4 || !p.accountLast4} />
        ) : (
          <Card className="p-4 text-sm text-muted-foreground">{p.status !== "ACTIVE" ? "Your referral account is suspended." : `You can apply when you have ${needed} paid shops. You have ${paid} now.`}</Card>
        ))}
    </div>
  );
}
