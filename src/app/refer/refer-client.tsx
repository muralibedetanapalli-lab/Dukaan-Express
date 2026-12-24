"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, IdCard, Loader2, MessageCircle, Pencil, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/api-client";

const shareText = (code: string, link: string) =>
  `Run your shop on Dukaan Partner: counter billing, khata and stock on your phone. Billing is free to start.\n\nSign up here: ${link}\nReferral code: ${code}`;

export function ShareCard({ code, link, qr, active }: { code: string; link: string; qr: string; active: boolean }) {
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error("Couldn't copy"));
  async function share() {
    if (!navigator.share) return copy(link, "Link");
    await navigator.share({ title: "Dukaan Partner", text: shareText(code, link) }).catch(() => undefined);
  }
  return (
    <Card className="gap-4 p-5">
      <div className="flex flex-wrap items-center gap-5">
        <div className="size-32 shrink-0 rounded-xl border bg-white p-1.5 [&>svg]:size-full" role="img" aria-label="QR code of your signup link" dangerouslySetInnerHTML={{ __html: qr }} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm text-muted-foreground">Your referral code</p>
          <button type="button" onClick={() => copy(code, "Code")} className="flex items-center gap-2 font-mono text-2xl font-bold sm:text-3xl sm:tracking-wider text-primary" title="Copy code">
            {code} <Copy className="size-4 shrink-0 opacity-60" />
          </button>
          <p className="text-xs break-all text-muted-foreground">{link}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild={active} disabled={!active}>
          {active ? (
            <a href={`https://wa.me/?text=${encodeURIComponent(shareText(code, link))}`} target="_blank" rel="noreferrer">
              <MessageCircle /> Share on WhatsApp
            </a>
          ) : (
            <span>
              <MessageCircle /> Share on WhatsApp
            </span>
          )}
        </Button>
        <Button variant="outline" onClick={() => copy(link, "Link")} disabled={!active}>
          <Copy /> Copy link
        </Button>
        <Button variant="outline" onClick={share} disabled={!active}>
          <Share2 /> Share
        </Button>
      </div>
    </Card>
  );
}

export function PanCard({ last4 }: { last4: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pan, setPan] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = /^[A-Z]{5}\d{4}[A-Z]$/.test(pan);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/referral/pan", { method: "PATCH", body: { pan } });
      toast.success("PAN saved");
      setOpen(false);
      setPan("");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
            <IdCard className="size-5" />
          </div>
          <div>
            <p className="font-semibold">PAN</p>
            <p className="text-xs text-muted-foreground">{last4 ? `Ends in ${last4}` : "Needed for TDS before we can pay you"}</p>
          </div>
        </div>
        <Button size="sm" variant={last4 ? "outline" : "default"} onClick={() => setOpen(true)}>
          <Pencil /> {last4 ? "Change" : "Add PAN"}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{last4 ? "Change PAN" : "Add PAN"}</DialogTitle>
            <DialogDescription>Use the PAN of the person or business that owns the bank account. It is stored encrypted.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="pan">PAN</Label>
              <Input id="pan" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))} className="font-mono" placeholder="ABCDE1234F" autoComplete="off" autoCapitalize="characters" />
              {pan.length === 10 && !ok && <p className="text-xs text-destructive">That doesn&apos;t look like a PAN</p>}
            </div>
            <Button type="submit" disabled={!ok || busy}>
              {busy && <Loader2 className="animate-spin" />} Save PAN
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function JoinButton() {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function join() {
    setBusy(true);
    try {
      await api("/referral/join", { body: { acceptTerms: true } });
      toast.success("You're in! Share your code to start earning.");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-3">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
        <span>
          I accept the{" "}
          <Link href="/legal/referral-terms" target="_blank" className="font-medium text-primary hover:underline">
            Refer &amp; Earn terms
          </Link>
          .
        </span>
      </label>
      <Button onClick={join} disabled={!agreed || busy} className="justify-self-start">
        {busy && <Loader2 className="animate-spin" />} Join and get my code
      </Button>
    </div>
  );
}
