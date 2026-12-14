"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FolderPlus, History, Loader2, Minus, MoreVertical, Package, PackagePlus, Pencil, Plus, Scale, Trash2, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/shared/misc";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";

type Item = { id: string; name: string; unit: string; quantity: number; lowStockAt: number | null; lastCost: number | null; sellPrice: number | null; kind: "RAW" | "MENU" };
type Cat = { id: string; name: string; items: Item[] };
type MoveType = "PURCHASE" | "USE" | "WASTE" | "ADJUST";

const q3 = (n: number) => Number(n.toFixed(3));
const toPaise = (s: string) => (s.trim() === "" ? null : Math.round(Number(s) * 100));
const MOVE_TEXT: Record<MoveType, { title: string; qty: string; button: string }> = {
  PURCHASE: { title: "Add stock", qty: "Quantity bought", button: "Add stock" },
  USE: { title: "Used stock", qty: "Quantity used", button: "Take off stock" },
  WASTE: { title: "Wasted / damaged", qty: "Quantity wasted", button: "Take off stock" },
  ADJUST: { title: "Count stock", qty: "Quantity on the shelf now", button: "Set quantity" },
};

/** Billing-only shops' inventory: categories → items with quantities; purchases also record an expense. */
/** `manage`: the owner or a kitchen / store login (add categories, items and stock). Deleting is for the owner. */
export function StockClient({ owner, manage, kirana, units, categories }: { owner: boolean; manage: boolean; kirana: boolean; units: string[]; categories: Cat[] }) {
  const router = useRouter();
  const [catName, setCatName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [itemFor, setItemFor] = useState<{ categoryId: string; edit?: Item } | null>(null);
  const [move, setMove] = useState<{ item: Item; type: MoveType } | null>(null);
  const [history, setHistory] = useState<{ item: Item; rows: { id: string; type: string; quantity: number; balance: number; amount: number | null; note: string | null; createdAt: string }[] | null } | null>(null);
  const [q, setQ] = useState("");
  const [dialogKey, setDialogKey] = useState(0);

  const low = categories.flatMap((c) => c.items).filter((i) => i.lowStockAt != null && i.quantity <= i.lowStockAt);
  const t = q.trim().toLowerCase();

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

  async function openHistory(item: Item) {
    setHistory({ item, rows: null });
    try {
      setHistory({ item, rows: await api(`/shop/stock/items/${item.id}`) });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <div className="space-y-4">
      {manage && (
        <Card className="flex-row flex-wrap items-center gap-2 p-3">
          <FolderPlus className="size-5 text-primary" />
          <form
            className="flex flex-1 gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await call("cat", () => api("/shop/stock/categories", { body: { name: catName.trim() } }), `${catName.trim()} added`)) setCatName("");
            }}
          >
            <Input value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="New category, e.g. Grocery, Vegetables, Dairy" minLength={2} maxLength={40} required />
            <Button type="submit" disabled={busy === "cat"}>
              {busy === "cat" && <Loader2 className="size-4 animate-spin" />} Add category
            </Button>
          </form>
        </Card>
      )}

      {categories.length === 0 ? (
        <EmptyState
          icon={Package}
          title="Your inventory is empty"
          description={
            manage
              ? "Start by adding a category (e.g. Grocery), then add items to it (Rice, Salt, Chilli powder) with how much you have."
              : "The shop owner hasn't set up the inventory yet."
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items" className="max-w-xs" />
            {low.length > 0 && <Pill tone="warning">{low.length} running low</Pill>}
          </div>
          {categories.map((c) => {
            const items = c.items.filter((i) => !t || i.name.toLowerCase().includes(t));
            if (t && !items.length) return null;
            return (
              <Card key={c.id} className="gap-0 overflow-hidden p-0">
                <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5">
                  <p className="flex-1 font-semibold">
                    {c.name} <span className="text-xs font-normal text-muted-foreground">· {c.items.length} item{c.items.length === 1 ? "" : "s"}</span>
                  </p>
                  {manage && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => (setDialogKey((k) => k + 1), setItemFor({ categoryId: c.id }))}>
                        <Plus className="size-4" /> Item
                      </Button>
                      {owner && c.items.length === 0 && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Delete ${c.name}`}
                          onClick={() => call(`del-${c.id}`, () => api(`/shop/stock/categories/${c.id}`, { method: "DELETE" }), `${c.name} removed`)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </>
                  )}
                </div>
                {items.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-muted-foreground">{manage ? "No items yet. Add the first one with “+ Item”." : "No items yet."}</p>
                ) : (
                  <ul className="divide-y">
                    {items.map((i) => {
                      const isLow = i.lowStockAt != null && i.quantity <= i.lowStockAt;
                      return (
                        <li key={i.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                          <div className="min-w-0 flex-1 basis-40">
                            <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                              {i.name}
                              {!kirana && i.kind === "MENU" && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                                  <UtensilsCrossed className="size-3" /> Menu item
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {(kirana || i.kind === "MENU") && i.sellPrice ? `Sells at ${formatINR(i.sellPrice)}/${i.unit}` : kirana ? "Not for sale (no price)" : ""}
                              {i.lastCost ? `${kirana || (i.kind === "MENU" && i.sellPrice) ? " · " : ""}Last bought at ${formatINR(i.lastCost)}/${i.unit}` : ""}
                            </p>
                          </div>
                          <span className={cn("rounded-lg px-2 py-1 text-sm font-bold tabular-nums", isLow ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-muted")}>
                            {q3(i.quantity)} {i.unit}
                          </span>
                          <div className="flex items-center gap-1">
                            {manage && (
                              <Button size="sm" variant="outline" onClick={() => (setDialogKey((k) => k + 1), setMove({ item: i, type: "PURCHASE" }))} aria-label={`Add stock of ${i.name}`}>
                                <PackagePlus className="size-4" /> <span className="hidden sm:inline">Add</span>
                              </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={() => (setDialogKey((k) => k + 1), setMove({ item: i, type: "USE" }))} aria-label={`Use ${i.name}`}>
                              <Minus className="size-4" /> <span className="hidden sm:inline">Use</span>
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button size="icon" variant="ghost" className="size-8" aria-label={`More for ${i.name}`}>
                                  <MoreVertical className="size-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => (setDialogKey((k) => k + 1), setMove({ item: i, type: "ADJUST" }))}>
                                  <Scale /> Count stock
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => (setDialogKey((k) => k + 1), setMove({ item: i, type: "WASTE" }))}>
                                  <Minus /> Wasted / damaged
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => openHistory(i)}>
                                  <History /> History
                                </DropdownMenuItem>
                                {manage && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={() => (setDialogKey((k) => k + 1), setItemFor({ categoryId: c.id, edit: i }))}>
                                      <Pencil /> Edit
                                    </DropdownMenuItem>
                                  </>
                                )}
                                {owner && (
                                  <>
                                    <DropdownMenuItem
                                      className="text-red-600"
                                      onClick={() => confirm(`Delete ${i.name}?`) && call(`del-${i.id}`, () => api(`/shop/stock/items/${i.id}`, { method: "DELETE" }), `${i.name} deleted`)}
                                    >
                                      <Trash2 /> Delete
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            );
          })}
        </>
      )}

      {itemFor && (
        <ItemDialog
          key={`item${dialogKey}`}
          categories={categories}
          units={units}
          kirana={kirana}
          categoryId={itemFor.categoryId}
          edit={itemFor.edit}
          onClose={() => setItemFor(null)}
          onSaved={() => (setItemFor(null), router.refresh())}
        />
      )}
      {move && <MoveDialog key={`move${dialogKey}`} item={move.item} type={move.type} onClose={() => setMove(null)} onSaved={() => (setMove(null), router.refresh())} />}

      <Dialog open={!!history} onOpenChange={(o) => !o && setHistory(null)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{history?.item.name}: history</DialogTitle>
            <DialogDescription>Last 30 changes</DialogDescription>
          </DialogHeader>
          {!history?.rows ? (
            <Loader2 className="mx-auto size-5 animate-spin" />
          ) : history.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          ) : (
            <ul className="divide-y text-sm">
              {history.rows.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{{ PURCHASE: "Bought", USE: "Used", WASTE: "Wasted", ADJUST: "Counted", SALE: "Sold", RETURN: "Bill cancelled", TRANSFER_OUT: "Sent", TRANSFER_IN: "Received" }[r.type] ?? r.type}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {new Date(r.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}
                      {r.note ? ` · ${r.note}` : ""}
                      {r.amount ? ` · ${formatINR(r.amount)}` : ""}
                    </span>
                  </span>
                  <span className={cn("font-semibold tabular-nums", r.quantity >= 0 ? "text-emerald-700" : "text-red-600")}>
                    {r.quantity >= 0 ? "+" : ""}
                    {q3(r.quantity)}
                  </span>
                  <span className="w-16 text-right text-xs text-muted-foreground tabular-nums">= {q3(r.balance)}</span>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ItemDialog(p: { categories: Cat[]; units: string[]; kirana: boolean; categoryId: string; edit?: Item; onClose: () => void; onSaved: () => void }) {
  const e = p.edit;
  const [f, setF] = useState({
    categoryId: p.categoryId,
    name: e?.name ?? "",
    unit: e?.unit ?? "kg",
    quantity: "",
    cost: "",
    sell: e?.sellPrice != null ? String(e.sellPrice / 100) : "",
    kind: e?.kind ?? ("RAW" as "RAW" | "MENU"),
    low: e?.lowStockAt != null ? String(e.lowStockAt) : "",
  });
  const [busy, setBusy] = useState(false);
  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    try {
      const priced = p.kirana || f.kind === "MENU";
      const common = {
        categoryId: f.categoryId,
        name: f.name.trim(),
        unit: f.unit,
        lowStockAt: f.low === "" ? null : Number(f.low),
        sellPrice: priced ? toPaise(f.sell) : undefined,
        ...(p.kirana ? {} : { kind: f.kind }),
      };
      if (e) await api(`/shop/stock/items/${e.id}`, { method: "PATCH", body: common });
      else await api("/shop/stock/items", { body: { ...common, quantity: Number(f.quantity) || 0, unitCost: toPaise(f.cost) } });
      toast.success(e ? "Saved" : `${f.name.trim()} added`);
      p.onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && p.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{e ? `Edit ${e.name}` : "Add an item"}</DialogTitle>
          <DialogDescription>{e ? "To change the quantity, use Add, Use or Count stock." : "Enter what you have now; later purchases go through “Add”."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {!p.kirana && (
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Type</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { k: "RAW", title: "Raw material", hint: "Ingredients and supplies" },
                      { k: "MENU", title: "Menu item", hint: "Ready to sell; shows on the menu with the quantity" },
                    ] as const
                  ).map((o) => (
                    <button
                      key={o.k}
                      type="button"
                      aria-pressed={f.kind === o.k}
                      onClick={() => setF({ ...f, kind: o.k })}
                      className={cn("rounded-lg border p-2 text-left text-sm transition", f.kind === o.k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted")}
                    >
                      <span className="block font-semibold">{o.title}</span>
                      <span className="block text-xs text-muted-foreground">{o.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="col-span-2 space-y-1">
              <Label className="text-xs">Name</Label>
              <Input value={f.name} onChange={(x) => setF({ ...f, name: x.target.value })} placeholder="e.g. Basmati rice" required autoFocus maxLength={80} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Category</Label>
              <Select value={f.categoryId} onValueChange={(v) => setF({ ...f, categoryId: v })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {p.categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Unit</Label>
              <Select value={f.unit} onValueChange={(v) => setF({ ...f, unit: v })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {p.units.map((u) => (
                    <SelectItem key={u} value={u}>
                      {u}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!e && (
              <>
                <div className="space-y-1">
                  <Label className="text-xs">Quantity now ({f.unit})</Label>
                  <Input value={f.quantity} onChange={(x) => setF({ ...f, quantity: x.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" placeholder="0" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Cost per {f.unit} (₹, optional)</Label>
                  <Input value={f.cost} onChange={(x) => setF({ ...f, cost: x.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" />
                </div>
              </>
            )}
            {(p.kirana || f.kind === "MENU") && (
              <div className="space-y-1">
                <Label className="text-xs">Selling price per {f.unit} (₹)</Label>
                <Input
                  value={f.sell}
                  onChange={(x) => setF({ ...f, sell: x.target.value.replace(/[^\d.]/g, "") })}
                  inputMode="decimal"
                  placeholder={p.kirana ? "Blank = not billed" : "Price on the menu"}
                  required={!p.kirana}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Alert when below ({f.unit})</Label>
              <Input value={f.low} onChange={(x) => setF({ ...f, low: x.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" placeholder="Optional" />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} {e ? "Save" : "Add item"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MoveDialog({ item, type, onClose, onSaved }: { item: Item; type: MoveType; onClose: () => void; onSaved: () => void }) {
  const [qty, setQty] = useState(type === "ADJUST" ? String(q3(item.quantity)) : "");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("CASH");
  const [asExpense, setAsExpense] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const t = MOVE_TEXT[type];
  const n = Number(qty) || 0;
  const after = type === "PURCHASE" ? item.quantity + n : type === "ADJUST" ? n : item.quantity - n;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/shop/stock/items/${item.id}/move`, {
        body: { type, quantity: n, amount: type === "PURCHASE" ? toPaise(amount) : null, paymentMode: mode, recordExpense: asExpense, note: note.trim() || null },
      });
      toast.success(type === "PURCHASE" && toPaise(amount) && asExpense ? "Stock added and recorded as an expense" : "Stock updated");
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t.title}: {item.name}
          </DialogTitle>
          <DialogDescription>
            Now {q3(item.quantity)} {item.unit}
            {n > 0 || type === "ADJUST" ? ` → after: ${q3(Math.max(after, 0))} ${item.unit}` : ""}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">
              {t.qty} ({item.unit})
            </Label>
            <Input value={qty} onChange={(x) => setQty(x.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" autoFocus required />
          </div>
          {type === "PURCHASE" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Total paid (₹)</Label>
                  <Input value={amount} onChange={(x) => setAmount(x.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Optional" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Paid by</Label>
                  <Select value={mode} onValueChange={setMode}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["CASH", "UPI", "CARD", "OTHER"].map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {amount && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={asExpense} onCheckedChange={(v) => setAsExpense(v === true)} /> Record as an expense (“Stock purchase”) in Accounts
                </label>
              )}
            </>
          )}
          <Input value={note} onChange={(x) => setNote(x.target.value)} placeholder={type === "PURCHASE" ? "Supplier / note (optional)" : "Note (optional)"} maxLength={200} />
          <Button type="submit" className="w-full" disabled={busy || (type !== "ADJUST" && n <= 0)}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t.button}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
