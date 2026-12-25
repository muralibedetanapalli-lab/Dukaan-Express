"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";

export function RefundButton({ purchaseId, amount, plan }: { purchaseId: string; amount: number; plan: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/shop/plan/refund", { body: { purchaseId, reason: reason.trim() } });
      toast.success("Request sent. We'll tell you once it's checked.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Request a refund
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Get {formatINR(amount)} back?</DialogTitle>
            <DialogDescription>
              Once we approve it, the full amount goes back to the account you paid from. The {plan} plan ends when the money is returned. Your bills, stock and customers are kept.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={send} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="refund-why">What didn&apos;t work for you?</Label>
              <Textarea id="refund-why" value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={500} required rows={3} />
            </div>
            <Button type="submit" disabled={busy || reason.trim().length < 3}>
              {busy && <Loader2 className="animate-spin" />} Send request
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
