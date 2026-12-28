"use client";

import { useState } from "react";
import { Loader2, Pause } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type HoldNames = { name: string | null; customerName: string | null; customerPhone: string | null };

/** A name to find a held bill by. All of it is optional: Enter holds it straight away. */
export function HoldDialog({ initial = "", text, onClose, onHold }: { initial?: string; text: string; onClose: () => void; onHold: (h: HoldNames) => void | Promise<void> }) {
  const [name, setName] = useState(initial);
  const [customer, setCustomer] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            await onHold({ name: name.trim() || null, customerName: customer.trim() || null, customerPhone: phone || null });
            setBusy(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>Hold this bill</DialogTitle>
            <DialogDescription>{text}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="hold-name">Name to find it by</Label>
            <Input id="hold-name" value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder="Birthday party, blue shirt…" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="hold-customer">Customer (optional)</Label>
              <Input id="hold-customer" value={customer} onChange={(e) => setCustomer(e.target.value.slice(0, 80))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="hold-phone">Mobile (optional)</Label>
              <Input id="hold-phone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} inputMode="numeric" />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy} className="w-full sm:w-auto">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Pause className="size-4" />} Hold
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
