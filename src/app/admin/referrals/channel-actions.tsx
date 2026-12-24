"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, KeyRound, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  const [v, setV] = useState({ ...initial, termMonths: String(initial.termMonths), noticeDays: String(initial.noticeDays), share: String(initial.shareBps / 100) });
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const set = (k: keyof typeof v, val: string) => setV((p) => ({ ...p, [k]: val }));
  const digits = (s: string) => s.replace(/\D/g, "").slice(0, 3);
  const post = (action: "save" | "send") => {
    const { share, ...rest } = v;
    return api(`/admin/referrals/channel/${id}`, { body: { action, details: { ...rest, termMonths: Number(v.termMonths), noticeDays: Number(v.noticeDays), shareBps: Math.round(Number(share) * 100) } } });
  };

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
              <Label htmlFor="ch-share">Share of our commission (%)</Label>
              <Input id="ch-share" value={v.share} onChange={(e) => set("share", e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" required className="sm:w-1/3" />
              <p className="text-xs text-muted-foreground">On customer orders their shops deliver. If we earn ₹50 on an order, 20% gives them ₹10.</p>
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

export interface ChannelRegion {
  id: string;
  label: string;
  dealerId: string | null;
  dealerName: string | null;
}

/** Give a signed Channel Partner their login, regions and shops; or change the regions later. */
export function ChannelLoginButton({ id, name, ownLogin, dealer, regions }: { id: string; name: string; ownLogin: boolean; dealer: { id: string; regionIds: string[] } | null; regions: ChannelRegion[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>(dealer?.regionIds ?? []);
  const [takeShops, setTakeShops] = useState(true);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);
  const separate = !dealer && !ownLogin;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ shops: number; temporaryPassword: string | null }>(`/admin/referrals/channel/${id}`, { body: { action: "login", regionIds: picked, takeShops, email: email || null, phone: phone || null } });
      toast.success(`${dealer ? "Saved" : "Login opened"}. ${r.shops} ${r.shops === 1 ? "shop" : "shops"} added.`);
      if (r.temporaryPassword) setTemp(r.temporaryPassword);
      else setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant={dealer ? "outline" : "default"} onClick={() => setOpen(true)}>
        <KeyRound /> {dealer ? "Regions and shops" : "Open their login"}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setTemp(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dealer ? `Regions and shops for ${name}` : `Channel Partner login for ${name}`}</DialogTitle>
            <DialogDescription>
              {dealer ? "Their login stays the same." : ownLogin ? "They keep their email and password, and sign in again to see the new screens." : "They keep their shop login. This is a second login for Channel Partner work."}
            </DialogDescription>
          </DialogHeader>
          {temp ? (
            <div className="space-y-3 text-sm">
              <p>We emailed the login. If it doesn&apos;t arrive, share this temporary password with them:</p>
              <p className="rounded-lg bg-muted p-3 font-mono">{temp}</p>
              <Button className="w-full" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
          ) : (
            <form onSubmit={save} className="grid gap-3">
              {separate && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="cl-email">New login email</Label>
                    <Input id="cl-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="cl-phone">New mobile number</Label>
                    <Input id="cl-phone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} inputMode="numeric" required />
                  </div>
                </div>
              )}
              <fieldset className="grid gap-1.5">
                <legend className="mb-1.5 text-sm font-medium">Regions</legend>
                {regions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No service areas yet. The first shop they add sets their region.</p>
                ) : (
                  <ul className="grid max-h-56 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
                    {regions.map((r) => {
                      const taken = !!r.dealerId && r.dealerId !== dealer?.id;
                      return (
                        <li key={r.id}>
                          <label className={`flex items-start gap-2 text-sm ${taken ? "opacity-60" : ""}`}>
                            <Checkbox checked={picked.includes(r.id)} disabled={taken} onCheckedChange={(on) => setPicked((p) => (on ? [...p, r.id] : p.filter((x) => x !== r.id)))} />
                            <span>
                              {r.label}
                              {taken && <span className="block text-xs text-muted-foreground">With {r.dealerName}</span>}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </fieldset>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={takeShops} onCheckedChange={(on) => setTakeShops(on === true)} />
                <span>
                  Also give them shops that have no dealer
                  <span className="block text-xs text-muted-foreground">Shops they referred, and shops in these regions. Shops with a dealer are not moved.</span>
                </span>
              </label>
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} {dealer ? "Save" : "Open login"}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
