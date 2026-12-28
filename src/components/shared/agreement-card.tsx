"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Eye, FilePen, FileSignature, Loader2, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { FEE_PERIOD_LABEL, termEnd, termLabel, type AgreementDetails } from "@/lib/agreement-template";
import { cn } from "@/lib/utils";

export type AgreementInfo = {
  number: string;
  status: "DRAFT" | "PENDING" | "ACCEPTED" | "VOID";
  sentTo: string;
  sentAt: string | Date | null;
  acceptedAt: string | Date | null;
  acceptedName: string | null;
  acceptedIp?: string | null;
  details?: AgreementDetails;
} | null;

type SendResult = { sentTo: string; sent: boolean; devLink?: string };

const when = (d: string | Date) =>
  new Date(d).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
const day = (s: string) => new Date(`${s}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

function sentToast(r: SendResult) {
  if (!r.sent) toast.error("The agreement was saved but the email couldn't be sent. Use Resend in a minute.");
  else toast.success(`Agreement emailed to ${r.sentTo}`, r.devLink ? { description: `Test mode link: ${r.devLink}`, duration: 20000 } : undefined);
  if (r.devLink) console.info("[agreement] signing link", r.devLink);
}

/**
 * A shop's agreement on the admin and dealer shop pages.
 * Admins fill in the details of a draft, preview it and verify & send it; dealers see where it stands.
 */
export function AgreementCard({
  shopId,
  agreement,
  hasOwner,
  admin = false,
  billingOnly = false,
  skipped = null,
  className,
}: {
  shopId: string;
  agreement: AgreementInfo;
  hasOwner: boolean;
  /** Super admin: can prepare, edit and send. */
  admin?: boolean;
  billingOnly?: boolean;
  /** The admin opened billing without a signed agreement. */
  skipped?: { at: string | Date; by: string | null } | null;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const signed = agreement?.status === "ACCEPTED";
  const draft = agreement?.status === "DRAFT";

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  const resend = () =>
    run("resend", async () => {
      sentToast(await api<SendResult>(`/agreements/shop/${shopId}`, { method: "POST" }));
      router.refresh();
    });
  const prepare = (sentAlready = false) => {
    if (sentAlready && !window.confirm("Edit this agreement? The link already emailed to the owner stops working until you send it again.")) return;
    return run("prepare", async () => {
      await api(`/admin/shops/${shopId}/agreement`, { body: { action: "prepare" } });
      router.refresh();
    });
  };

  const pill = signed ? (
    <Pill tone="success">Signed</Pill>
  ) : draft ? (
    <Pill tone="warning">{admin ? "Draft: review and send" : "Being reviewed"}</Pill>
  ) : agreement ? (
    <Pill tone="warning">Waiting for owner</Pill>
  ) : (
    <Pill>Not sent</Pill>
  );

  return (
    <Card className={cn("gap-3 p-4", signed ? "" : "border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30", className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-xl",
              signed ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
            )}
          >
            <FileSignature className="size-5" />
          </span>
          <div className="min-w-0 text-sm">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              {billingOnly ? "Billing agreement" : "Seller agreement"} {pill}
              {billingOnly && skipped && !signed && <Pill tone="primary">Billing open without it</Pill>}
            </p>
            {signed && agreement ? (
              <p className="text-muted-foreground">
                {agreement.number} · signed by {agreement.acceptedName} on {when(agreement.acceptedAt!)}
                {agreement.acceptedIp ? ` · IP ${agreement.acceptedIp}` : ""}
              </p>
            ) : draft ? (
              <p className="text-muted-foreground">
                {admin
                  ? `Fill in the details for this shop, check the preview, then send it to ${agreement.sentTo}. Nothing is emailed until you send it.`
                  : "The Dukaan Express team is reviewing the agreement. It's emailed to the owner once verified."}
              </p>
            ) : agreement ? (
              <p className="break-words text-muted-foreground">
                {agreement.number} · emailed to {agreement.sentTo}
                {agreement.sentAt ? ` on ${when(agreement.sentAt)}` : ""}. The shop is activated when the owner signs it with the code sent to that email.
              </p>
            ) : (
              <p className="text-muted-foreground">{hasOwner ? "No agreement has been prepared for this shop yet." : "Assign an owner with an email address to prepare the agreement."}</p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {agreement && !draft && (
            <Button asChild variant="outline" size="sm">
              <a href={`/api/v1/agreements/shop/${shopId}`}>
                <Download className="size-4" /> PDF
              </a>
            </Button>
          )}
          {admin && agreement?.status === "PENDING" && (
            <Button size="sm" variant="outline" onClick={() => prepare(true)} disabled={!!busy}>
              {busy === "prepare" ? <Loader2 className="size-4 animate-spin" /> : <FilePen className="size-4" />} Edit &amp; resend
            </Button>
          )}
          {agreement?.status === "PENDING" && (
            <Button size="sm" onClick={resend} disabled={!!busy}>
              {busy === "resend" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Resend
            </Button>
          )}
          {admin && !agreement && hasOwner && (
            <Button size="sm" onClick={() => prepare()} disabled={!!busy}>
              {busy === "prepare" ? <Loader2 className="size-4 animate-spin" /> : <FilePen className="size-4" />} Prepare agreement
            </Button>
          )}
        </div>
      </div>
      {admin && billingOnly && !signed && (agreement || skipped) && <SkipAgreement shopId={shopId} skipped={skipped} />}
      {admin && draft && agreement.details && <DraftForm key={agreement.number} shopId={shopId} initial={agreement.details} sentTo={agreement.sentTo} billingOnly={billingOnly} />}
    </Card>
  );
}

/** Admin: open a billing-only shop before the agreement is signed, or lock it again until it is. */
function SkipAgreement({ shopId, skipped }: { shopId: string; skipped: { at: string | Date; by: string | null } | null }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await api(`/admin/shops/${shopId}/agreement`, { body: { action: skipped ? "require" : "skip" } });
      toast.success(skipped ? "The owner has to sign before using the shop" : "Billing is open. The agreement can be signed later.");
      setConfirm(false);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-background p-3 text-sm sm:flex-row sm:items-center">
      <p className="flex-1 text-muted-foreground">
        {skipped
          ? `Opened without a signed agreement by ${skipped.by ?? "an admin"} on ${when(skipped.at)}. You can still send it to sign.`
          : "The owner can't use the shop until they sign. For setup or a trial, you can open billing first."}
      </p>
      <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>
        {skipped ? "Require the agreement" : "Open billing without agreement"}
      </Button>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{skipped ? "Lock the shop until the agreement is signed?" : "Open billing without a signed agreement?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {skipped
                ? "The owner won't be able to open the shop until they sign. Staff logins keep working. Nothing is deleted."
                : "There will be no signed terms on fees or notice until the owner signs. This is recorded with your name. The owner isn't emailed: give them their login yourself."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void go();
              }}
              disabled={busy}
            >
              {busy && <Loader2 className="size-4 animate-spin" />} {skipped ? "Lock it" : "Open billing"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const TERMS = [6, 12, 24, 36, 60];
const rupees = (paise: number) => (paise ? String(paise / 100) : "");

function DraftForm({ shopId, initial, sentTo, billingOnly }: { shopId: string; initial: AgreementDetails; sentTo: string; billingOnly: boolean }) {
  const router = useRouter();
  const [d, setD] = useState({ ...initial, fee: rupees(initial.feeAmount) });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));
  const details = (): AgreementDetails => ({
    termMonths: Math.max(1, Math.round(Number(d.termMonths) || 0)),
    startDate: d.startDate,
    feeAmount: Math.round((Number(d.fee) || 0) * 100),
    feePeriod: d.feePeriod,
    noticeDays: Math.round(Number(d.noticeDays) || 0),
    payoutDays: Math.max(1, Math.round(Number(d.payoutDays) || 3)),
    extraTerms: d.extraTerms,
  });
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) && Number(d.termMonths) >= 1;

  async function save(key: string, quiet = false) {
    setBusy(key);
    try {
      await api(`/admin/shops/${shopId}/agreement`, { body: { action: "save", details: details() } });
      if (!quiet) toast.success("Agreement details saved");
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function preview() {
    // Open the tab now (inside the click) so it isn't blocked, then point it at the PDF once saved.
    const w = window.open("about:blank", "_blank");
    if (await save("preview", true)) {
      const url = `/api/v1/admin/shops/${shopId}/agreement/preview?t=${Date.now()}`;
      if (w) w.location.href = url;
      else window.open(url, "_blank");
    } else w?.close();
  }
  async function send() {
    setBusy("send");
    try {
      sentToast(await api<SendResult>(`/admin/shops/${shopId}/agreement`, { body: { action: "send", details: details() } }));
      setConfirm(false);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const months = Number(d.termMonths) || 0;
  return (
    <div className="space-y-4 rounded-xl border bg-background p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-1.5">
          <Label className="text-xs">Agreement term</Label>
          <div className="flex flex-wrap gap-1.5">
            {TERMS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => set({ termMonths: m })}
                className={cn("rounded-full border px-3 py-1 text-xs font-semibold", months === m ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                {termLabel(m)}
              </button>
            ))}
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Input
                value={d.termMonths || ""}
                onChange={(e) => set({ termMonths: Number(e.target.value.replace(/\D/g, "").slice(0, 3)) })}
                inputMode="numeric"
                className="h-7 w-16 text-center"
                aria-label="Term in months"
              />
              months
            </span>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ag-start" className="text-xs">
            Start date
          </Label>
          <Input id="ag-start" type="date" value={d.startDate} onChange={(e) => set({ startDate: e.target.value })} className="w-full sm:w-48" />
          {valid && months > 0 && (
            <p className="text-xs text-muted-foreground">
              Runs {day(d.startDate)} to {day(termEnd(d.startDate, months))}
            </p>
          )}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ag-fee" className="text-xs">
            {billingOnly ? "Software fee (₹)" : "Fee (₹, optional, on top of commission)"}
          </Label>
          <div className="flex gap-2">
            <Input id="ag-fee" value={d.fee} onChange={(e) => set({ fee: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" placeholder="0 = no fee" className="w-32" />
            <Select value={d.feePeriod} onValueChange={(v) => set({ feePeriod: v as AgreementDetails["feePeriod"] })}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(FEE_PERIOD_LABEL).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="ag-notice" className="text-xs">
              Notice period (days)
            </Label>
            <Input
              id="ag-notice"
              value={d.noticeDays}
              onChange={(e) => set({ noticeDays: Number(e.target.value.replace(/\D/g, "").slice(0, 3)) })}
              inputMode="numeric"
              className="w-24"
            />
          </div>
          {!billingOnly && (
            <div className="grid gap-1.5">
              <Label htmlFor="ag-payout" className="text-xs">
                Payout within (working days)
              </Label>
              <Input
                id="ag-payout"
                value={d.payoutDays}
                onChange={(e) => set({ payoutDays: Number(e.target.value.replace(/\D/g, "").slice(0, 2)) })}
                inputMode="numeric"
                className="w-24"
              />
            </div>
          )}
        </div>
        <div className="grid gap-1.5 md:col-span-2">
          <Label htmlFor="ag-extra" className="text-xs">
            Additional terms for this shop (optional, one per line)
          </Label>
          <Textarea id="ag-extra" value={d.extraTerms} onChange={(e) => set({ extraTerms: e.target.value })} rows={3} maxLength={5000} placeholder="e.g. First 3 months free of the software fee." />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {billingOnly ? "Commission and delivery don't apply to billing-only shops." : "Commission and delivery mode come from the shop's settings above."} The wording comes from the
        agreement template in Settings → Agreement.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => save("save")} disabled={!!busy || !valid}>
          {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
        </Button>
        <Button variant="outline" size="sm" onClick={preview} disabled={!!busy || !valid}>
          {busy === "preview" ? <Loader2 className="size-4 animate-spin" /> : <Eye className="size-4" />} Preview PDF
        </Button>
        <Button size="sm" onClick={() => setConfirm(true)} disabled={!!busy || !valid}>
          <Send className="size-4" /> Verify &amp; send
        </Button>
      </div>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send the agreement to the owner?</AlertDialogTitle>
            <AlertDialogDescription>
              {termLabel(months || 1)} from {valid ? day(d.startDate) : "-"}
              {Number(d.fee) > 0 ? `, fee ₹${d.fee} ${FEE_PERIOD_LABEL[d.feePeriod]}` : ""}. It&apos;s emailed to {sentTo} with a PDF copy and a link to sign. The terms
              can&apos;t be changed after sending; use Edit &amp; resend to send a new version.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "send"}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void send();
              }}
              disabled={busy === "send"}
            >
              {busy === "send" && <Loader2 className="size-4 animate-spin" />} Send
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
