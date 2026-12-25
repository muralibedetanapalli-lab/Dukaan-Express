"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PhoneCall } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api-client";

/** Write down a call, set a reminder, or mark the renewal follow-up as done. */
export function FollowUpButton({ shopId, business }: { shopId: string; business: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [remindOn, setRemindOn] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [today] = useState(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/referral/follow-ups", { body: { shopId, note: note.trim() || null, remindOn: remindOn || null, done } });
      toast.success("Saved");
      setOpen(false);
      setNote("");
      setRemindOn("");
      setDone(false);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <PhoneCall /> Add follow-up
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Follow up with {business}</DialogTitle>
            <DialogDescription>Only you and our team see this.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="fu-note">Note</Label>
              <Textarea id="fu-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} placeholder="e.g. Spoke to the owner, will renew on Monday" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="fu-remind">Remind me on</Label>
              <Input id="fu-remind" type="date" min={today} value={remindOn} onChange={(e) => setRemindOn(e.target.value)} />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={done} onCheckedChange={(on) => setDone(on === true)} />
              <span>
                Follow-up completed
                <span className="block text-xs text-muted-foreground">Stops the weekly reminders after the plan has ended.</span>
              </span>
            </label>
            <Button type="submit" disabled={busy || !(note.trim() || remindOn || done)}>
              {busy && <Loader2 className="animate-spin" />} Save
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
