"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";
import type { ChannelDetails } from "@/lib/referral";

/** Fill in, preview and send a Channel Partner agreement. */
export function ChannelAgreementButton({ id, name, initial, sent }: { id: string; name: string; initial: ChannelDetails; sent: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ ...initial, termMonths: String(initial.termMonths), noticeDays: String(initial.noticeDays) });
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const set = (k: keyof typeof v, val: string) => setV((p) => ({ ...p, [k]: val }));
  const digits = (s: string) => s.replace(/\D/g, "").slice(0, 3);
  const post = (action: "save" | "send") => api(`/admin/referrals/channel/${id}`, { body: { action, details: { ...v, termMonths: Number(v.termMonths), noticeDays: Number(v.noticeDays) } } });

  async function preview() {
    // Opened before the request, or the browser blocks it as a pop-up.
    const tab = window.open("", "_blank");
    setBusy("save");
    try {
      await post("save");
      if (tab) tab.location.href = `/api/v1/referral/channel/${id}/pdf`;
    } catch (e) {
      tab?.close();
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy("send");
    try {
      await post("send");
      toast.success(`Sent to ${name} to sign`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <FileText /> {sent ? "Change and send again" : "Prepare agreement"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Channel Partner agreement for {name}</DialogTitle>
            <DialogDescription>{sent ? "Sending again replaces the one they haven't signed yet." : "They become a Channel Partner when they sign it."}</DialogDescription>
          </DialogHeader>
          <form onSubmit={send} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="ch-area">Territory</Label>
              <Input id="ch-area" value={v.territory} onChange={(e) => set("territory", e.target.value)} maxLength={200} required />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="ch-start">Starts</Label>
                <Input id="ch-start" type="date" value={v.startDate} onChange={(e) => set("startDate", e.target.value)} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ch-term">Months</Label>
                <Input id="ch-term" value={v.termMonths} onChange={(e) => set("termMonths", digits(e.target.value))} inputMode="numeric" required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="ch-notice">Notice (days)</Label>
                <Input id="ch-notice" value={v.noticeDays} onChange={(e) => set("noticeDays", digits(e.target.value))} inputMode="numeric" required />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ch-money">Commercial terms</Label>
              <Textarea id="ch-money" value={v.commercialTerms} onChange={(e) => set("commercialTerms", e.target.value)} rows={5} maxLength={4000} required />
              <p className="text-xs text-muted-foreground">One point per line.</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ch-extra">Additional terms (optional)</Label>
              <Textarea id="ch-extra" value={v.extraTerms} onChange={(e) => set("extraTerms", e.target.value)} rows={3} maxLength={4000} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={preview} disabled={busy !== null}>
                {busy === "save" ? <Loader2 className="animate-spin" /> : <FileText />} Preview PDF
              </Button>
              <Button type="submit" disabled={busy !== null}>
                {busy === "send" ? <Loader2 className="animate-spin" /> : <Send />} Send to sign
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
