"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus, Trash2, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/misc";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";

type M = { id: string; name: string; price: number; category: string; available: boolean };

/** Billing-only restaurants: what they sell, in sections. Separate from the inventory of ingredients. */
export function MenuClient({ items }: { items: M[] }) {
  const router = useRouter();
  const sections = [...new Set(items.map((i) => i.category))];
  const [f, setF] = useState({ name: "", price: "", category: sections[0] ?? "" });
  const [edit, setEdit] = useState<M | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function call(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
      router.refresh();
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <UtensilsCrossed className="size-4 text-primary" /> Add to the menu
        </p>
        <form
          className="grid gap-2 sm:grid-cols-[1fr_8rem_12rem_auto]"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await call(
              "add",
              () => api("/shop/menu", { body: { name: f.name.trim(), price: Math.round(Number(f.price) * 100), category: f.category.trim() || "Menu" } }),
              `${f.name.trim()} added`,
            );
            if (ok) setF({ ...f, name: "", price: "" });
          }}
        >
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Item, e.g. Masala Dosa" required minLength={2} maxLength={80} />
          <Input value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, "") })} placeholder="Price ₹" inputMode="decimal" required />
          <Input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Section, e.g. Breakfast" list="menu-sections" maxLength={40} />
          <datalist id="menu-sections">
            {sections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <Button type="submit" disabled={busy === "add"}>
            {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add
          </Button>
        </form>
      </Card>

      {items.length === 0 ? (
        <EmptyState icon={UtensilsCrossed} title="Your menu is empty" description="Add the dishes and drinks you sell, grouped in sections like Breakfast, Meals, Beverages." />
      ) : (
        sections.map((s) => (
          <Card key={s} className="gap-0 overflow-hidden p-0">
            <p className="border-b bg-muted/40 px-4 py-2.5 font-semibold">{s}</p>
            <ul className="divide-y">
              {items
                .filter((i) => i.category === s)
                .map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{i.name}</span>
                      {!i.available && <span className="text-xs text-amber-700">Hidden from billing</span>}
                    </span>
                    <span className="font-semibold tabular-nums">{formatINR(i.price)}</span>
                    <Switch
                      checked={i.available}
                      onCheckedChange={(v) => call(`av-${i.id}`, () => api(`/shop/menu/${i.id}`, { method: "PATCH", body: { available: v } }), v ? "Shown in billing" : "Hidden from billing")}
                      aria-label={`${i.name} available`}
                    />
                    <Button size="icon" variant="ghost" className="size-8" onClick={() => setEdit(i)} aria-label={`Edit ${i.name}`}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      onClick={() => confirm(`Remove ${i.name} from the menu?`) && call(`del-${i.id}`, () => api(`/shop/menu/${i.id}`, { method: "DELETE" }), `${i.name} removed`)}
                      aria-label={`Remove ${i.name}`}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </li>
                ))}
            </ul>
          </Card>
        ))
      )}

      {edit && <EditDialog key={edit.id} item={edit} sections={sections} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), router.refresh())} />}
    </div>
  );
}

function EditDialog({ item, sections, onClose, onSaved }: { item: M; sections: string[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: item.name, price: String(item.price / 100), category: item.category });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {item.name}</DialogTitle>
          <DialogDescription>New prices apply to the next bills.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api(`/shop/menu/${item.id}`, { method: "PATCH", body: { name: f.name.trim(), price: Math.round(Number(f.price) * 100), category: f.category.trim() || "Menu" } });
              toast.success("Saved");
              onSaved();
            } catch (err) {
              toast.error(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={80} aria-label="Name" />
          <Input value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" required aria-label="Price" />
          <Input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} list="menu-sections-edit" maxLength={40} aria-label="Section" />
          <datalist id="menu-sections-edit">
            {sections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
