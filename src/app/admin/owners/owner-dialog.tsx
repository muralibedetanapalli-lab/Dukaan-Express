"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/api-client";

export function CreateOwnerButton({ shops }: { shops: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ name: "", email: "", phone: "", password: "" });
  const [shopIds, setShopIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus /> New owner
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            setTemp(null);
            setV({ name: "", email: "", phone: "", password: "" });
            setShopIds([]);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create shop owner</DialogTitle>
            <DialogDescription>Leave password blank to generate a temporary one.</DialogDescription>
          </DialogHeader>
          {temp ? (
            <div className="space-y-3">
              <p className="text-sm">Account created. Share this temporary password securely — it won&apos;t be shown again.</p>
              <div className="flex items-center gap-2 rounded-xl border bg-muted p-3 font-mono">
                <span className="flex-1">{temp}</span>
                <Button size="icon-sm" variant="ghost" onClick={() => navigator.clipboard.writeText(temp).then(() => toast.success("Copied"))} aria-label="Copy password">
                  <Copy />
                </Button>
              </div>
              <Button className="w-full" onClick={() => setOpen(false)}>
                Done
              </Button>
            </div>
          ) : (
            <form
              className="grid gap-3"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  const r = await api<{ temporaryPassword: string | null }>("/admin/owners", { body: { ...v, password: v.password || null, shopIds } });
                  toast.success("Owner created");
                  router.refresh();
                  if (r.temporaryPassword) setTemp(r.temporaryPassword);
                  else setOpen(false);
                } catch (err) {
                  toast.error(errorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="grid gap-1.5">
                <Label htmlFor="o-name">Full name</Label>
                <Input id="o-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required minLength={2} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="o-email">Email (login)</Label>
                  <Input id="o-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} required />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="o-phone">Mobile</Label>
                  <Input id="o-phone" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} required inputMode="numeric" />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="o-pw">Password (optional)</Label>
                <Input id="o-pw" type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} placeholder="Min 8 chars, letters & numbers" />
              </div>
              {shops.length > 0 && (
                <div className="grid gap-1.5">
                  <Label>Assign unassigned shops</Label>
                  {shops.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={shopIds.includes(s.id)} onCheckedChange={(c) => setShopIds((x) => (c ? [...x, s.id] : x.filter((i) => i !== s.id)))} /> {s.name}
                    </label>
                  ))}
                </div>
              )}
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} Create owner
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

type OwnerDetails = { id: string; name: string; email: string; phone: string };

/** Edit an owner's name, login email and mobile. `id` is the owner's user id. */
export function EditOwnerButton({ owner }: { owner: OwnerDetails }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(owner);
  const [busy, setBusy] = useState(false);
  const emailChanged = v.email.trim().toLowerCase() !== owner.email.toLowerCase();

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setV(owner);
          setOpen(true);
        }}
      >
        <Pencil /> Edit
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit shop owner</DialogTitle>
            <DialogDescription>Change the owner&apos;s name, login email or mobile number.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await api(`/admin/owners/${owner.id}`, { method: "PATCH", body: { name: v.name.trim(), email: v.email.trim(), phone: v.phone } });
                toast.success("Owner updated");
                setOpen(false);
                router.refresh();
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="eo-name">Full name</Label>
              <Input id="eo-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required minLength={2} maxLength={80} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="eo-email">Email (login)</Label>
                <Input id="eo-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="eo-phone">Mobile</Label>
                <Input
                  id="eo-phone"
                  value={v.phone}
                  onChange={(e) => setV({ ...v, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                  required
                  inputMode="numeric"
                  pattern="[6-9][0-9]{9}"
                  title="10-digit Indian mobile number"
                />
              </div>
            </div>
            {emailChanged && <p className="text-xs text-amber-700">The owner will sign in with the new email from now on. Let them know.</p>}
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Save changes
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
