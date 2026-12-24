"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { ActionButton } from "@/components/admin/action-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";

export function WithdrawButton() {
  return (
    <ActionButton path="/referral/channel" method="DELETE" variant="ghost" confirm={{ title: "Withdraw your application?", description: "You can apply again later.", label: "Withdraw" }} success="Withdrawn">
      Withdraw
    </ActionButton>
  );
}

export function ApplyForm({ missing }: { missing: boolean }) {
  const router = useRouter();
  const [v, setV] = useState({ territory: "", address: "", businessName: "", gstin: "", experience: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v, val: string) => setV((p) => ({ ...p, [k]: val }));

  async function apply(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/referral/channel", { body: { ...v, businessName: v.businessName.trim() || null, gstin: v.gstin.trim() || null } });
      toast.success("Application sent");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <h2 className="text-lg font-bold">Apply for your region</h2>
      {missing && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Add your PAN and bank account on the{" "}
          <Link href="/refer" className="font-semibold underline">
            Refer &amp; Earn page
          </Link>{" "}
          first.
        </p>
      )}
      <form onSubmit={apply} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="a-area">City or area you want to cover</Label>
          <Input id="a-area" value={v.territory} onChange={(e) => set("territory", e.target.value)} maxLength={200} required placeholder="e.g. South Bengaluru: Jayanagar, JP Nagar" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="a-address">Your full address (goes on the agreement)</Label>
          <Textarea id="a-address" value={v.address} onChange={(e) => set("address", e.target.value)} rows={2} maxLength={300} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="a-biz">Business name (optional)</Label>
            <Input id="a-biz" value={v.businessName} onChange={(e) => set("businessName", e.target.value)} maxLength={120} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="a-gst">GST number (optional)</Label>
            <Input id="a-gst" value={v.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} maxLength={15} />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="a-exp">Your team and experience</Label>
          <Textarea id="a-exp" value={v.experience} onChange={(e) => set("experience", e.target.value)} rows={5} maxLength={2000} required placeholder="How many people work with you, what you have done in sales or delivery, and how you would grow the region" />
        </div>
        <Button type="submit" disabled={busy || missing}>
          {busy && <Loader2 className="animate-spin" />} Send application
        </Button>
      </form>
    </Card>
  );
}

export function SignChannel({ number, email, name: initial }: { number: string; email: string; name: string }) {
  const router = useRouter();
  const [name, setName] = useState(initial);
  const [agree, setAgree] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState<"code" | "sign" | null>(null);
  const ready = agree && name.trim().length >= 2;

  async function sendCode() {
    setBusy("code");
    try {
      const r = await api<{ devCode?: string }>("/referral/channel/code", { method: "POST" });
      setSent(true);
      toast.success(r.devCode ? `Code sent (test mode: ${r.devCode})` : `Code sent to ${email}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  async function sign(e: React.FormEvent) {
    e.preventDefault();
    setBusy("sign");
    try {
      await api("/referral/channel/sign", { body: { number, name: name.trim(), code, agree } });
      toast.success("Signed. Welcome aboard!");
      window.scrollTo({ top: 0 });
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <ShieldCheck className="size-5 text-primary" /> Sign this agreement
      </h2>
      <form onSubmit={sign} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="s-name">Your full name</Label>
          <Input id="s-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" required />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span>I have read this agreement and accept it.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          {sent && <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="6-digit code" className="w-40 text-center tracking-widest" />}
          <Button type="button" variant={sent ? "outline" : "default"} onClick={sendCode} disabled={!ready || busy !== null}>
            {busy === "code" && <Loader2 className="animate-spin" />} {sent ? "Send a new code" : "Email me a code"}
          </Button>
        </div>
        <Button type="submit" disabled={!ready || code.length !== 6 || busy !== null}>
          {busy === "sign" && <Loader2 className="animate-spin" />} Confirm and sign
        </Button>
        <p className="text-xs text-muted-foreground">The code goes to {email}. Signing records your name, the time and your IP address.</p>
      </form>
    </Card>
  );
}
