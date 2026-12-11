"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudOff, CloudUpload, Loader2, Minus, Plus, Printer, ReceiptText, ScanLine, Search, Share2, ShoppingCart, Trash2, Wifi } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { BillingContext } from "@/server/services/billing";
import { printReceiptInBrowser, receiptEscPos, receiptLines, receiptText, toBase64, type ReceiptBill } from "@/lib/pos/receipt";
import { canUseBluetooth, loadPrinter, printBytes } from "@/lib/pos/printer";
import {
  istToday,
  loadContext,
  loadQueue,
  markRecentSynced,
  newClientId,
  nextToken,
  pushRecent,
  rememberShop,
  saveContext,
  saveQueue,
  type QueuedBill,
} from "@/lib/pos/store";

type Item = BillingContext["catalog"][number];
type Line = {
  key: string;
  /** The catalogue item's id (online product, menu item or inventory item, by `source`). */
  inventoryId: string | null;
  source: "inv" | "menu" | "stock" | null;
  name: string;
  variant: string | null;
  unitPrice: number;
  quantity: number;
  trackStock: boolean;
  stock: number;
};
type Pay = "CASH" | "UPI" | "CARD" | "OTHER";

const PAY: { key: Pay; label: string }[] = [
  { key: "CASH", label: "Cash" },
  { key: "UPI", label: "UPI" },
  { key: "CARD", label: "Card" },
  { key: "OTHER", label: "Other" },
];
const rupeesToPaise = (s: string) => Math.round((Number(s) || 0) * 100);

/** Counter billing. Works offline once opened: bills are saved on the device and sent when the internet is back. */
export function Pos({ initial }: { initial: BillingContext }) {
  const [ctx, setCtx] = useState<BillingContext>(initial);
  const shopId = ctx.shop.id;
  // Branch shops: tokens run per branch. (ctx.branch is missing in a context saved by an older version.)
  const tokenKey = ctx.branch?.id ? `${shopId}_${ctx.branch.id}` : shopId;
  const menu = ctx.shop.style === "MENU";
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedBill[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [discount, setDiscount] = useState("");
  const [receipt, setReceipt] = useState<ReceiptBill | null>(null);
  const [custom, setCustom] = useState(false);
  // Fresh dialog fields each time one opens.
  const [dialogKey, setDialogKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const syncingRef = useRef(false);

  // Remember everything needed to bill offline; pick up bills left from an earlier session.
  useEffect(() => {
    rememberShop(shopId);
    saveContext(shopId, initial);
    setQueue(loadQueue(shopId));
    setOnline(navigator.onLine);
    if ("serviceWorker" in navigator) {
      // Scope "/shop": the Partner app starts at /shop, so without internet it can open straight into billing.
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.filter((r) => r.scope.endsWith("/shop/billing")).map((r) => r.unregister())))
        .catch(() => {})
        .then(() => navigator.serviceWorker.register("/billing-sw.js", { scope: "/shop" }))
        .then(async (reg) => {
          await navigator.serviceWorker.ready;
          // Cache what this page already loaded, so it opens again without internet.
          const urls = performance
            .getEntriesByType("resource")
            .map((e) => e.name)
            .filter((u) => u.startsWith(location.origin) && u.includes("/_next/static/"));
          (reg.active ?? navigator.serviceWorker.controller)?.postMessage({ type: "cache", urls: [...urls, location.href] });
        })
        .catch(() => {});
    }
  }, [shopId, initial]);

  const sync = useCallback(async () => {
    if (syncingRef.current) return;
    const pending = loadQueue(shopId).filter((b) => !b.error);
    if (!pending.length || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const r = await api<{ saved: { clientId: string; id: string; number: number }[] }>("/shop/billing/bills", {
        body: {
          bills: pending.map(({ subtotal: _s, total: _t, cashierName: _c, error: _e, ...b }) => b),
        },
      });
      const done = new Set(r.saved.map((s) => s.clientId));
      markRecentSynced(shopId, r.saved);
      const left = loadQueue(shopId).filter((b) => !done.has(b.clientId));
      saveQueue(shopId, left);
      setQueue(left);
      setReceipt((cur) => (cur && !cur.number ? { ...cur, number: r.saved.find((s) => s.clientId === cur.localRef)?.number ?? null } : cur));
    } catch (e) {
      // A bill the server refuses (not a connection problem) is set aside so it doesn't block the rest.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
        const all = loadQueue(shopId).map((b, i) => (i === 0 ? { ...b, error: e.message } : b));
        saveQueue(shopId, all);
        setQueue(all);
        toast.error(`A bill couldn't be saved: ${e.message}`);
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [shopId]);

  // Refresh prices/stock when online; keep syncing in the background.
  useEffect(() => {
    const up = () => {
      setOnline(true);
      void sync();
      api<BillingContext>("/shop/billing/context")
        .then((c) => {
          setCtx(c);
          saveContext(c.shop.id, c);
        })
        .catch(() => {});
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const t = setInterval(() => void sync(), 20_000);
    void sync();
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      clearInterval(t);
    };
  }, [sync]);

  // If the page itself was served from the offline cache, the newest saved catalogue may be fresher.
  useEffect(() => {
    const saved = loadContext<BillingContext>(shopId);
    if (saved && saved.serverTime > initial.serverTime) setCtx(saved);
  }, [shopId, initial.serverTime]);

  const categories = useMemo(() => [...new Set(ctx.catalog.map((c) => c.category))], [ctx.catalog]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return ctx.catalog.filter(
      (i) => (!cat || i.category === cat) && (!t || `${i.name} ${i.variant ?? ""} ${i.barcode ?? ""} ${i.sku ?? ""}`.toLowerCase().includes(t)),
    );
  }, [ctx.catalog, q, cat]);

  const subtotal = lines.reduce((s, l) => s + Math.round(l.unitPrice * l.quantity), 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);

  function add(i: Item) {
    setLines((ls) => {
      const found = ls.find((l) => l.inventoryId === i.id);
      if (found) return ls.map((l) => (l === found ? { ...l, quantity: Math.round((l.quantity + 1) * 1000) / 1000 } : l));
      return [
        ...ls,
        {
          key: i.id,
          inventoryId: i.id,
          source: i.source,
          name: i.name,
          variant: i.variant ?? (menu ? null : i.unit),
          unitPrice: i.price,
          quantity: 1,
          trackStock: i.trackStock,
          stock: i.stock,
        },
      ];
    });
  }
  const setQty = (key: string, quantity: number) =>
    setLines((ls) =>
      quantity <= 0 ? ls.filter((l) => l.key !== key) : ls.map((l) => (l.key === key ? { ...l, quantity: Math.round(quantity * 1000) / 1000 } : l)),
    );

  // Barcode scanners type the code and press Enter.
  function onSearchEnter() {
    const t = q.trim().toLowerCase();
    if (!t) return;
    const exact = ctx.catalog.find((i) => i.barcode?.toLowerCase() === t || i.sku?.toLowerCase() === t);
    const pick = exact ?? (shown.length === 1 ? shown[0] : null);
    if (pick) {
      add(pick);
      setQ("");
    }
  }

  async function complete(p: { paymentMode: Pay; discount: number; cashReceived: number | null; customerName: string; customerPhone: string }) {
    const today = istToday();
    const token = ctx.shop.tokensEnabled ? nextToken(tokenKey, today, ctx.today === today ? ctx.lastToken : 0) : null;
    const bill: QueuedBill = {
      clientId: newClientId(),
      ...(ctx.branch ? { branchId: ctx.branch.id } : {}),
      billedAt: new Date().toISOString(),
      token,
      items: lines.map((l) => ({
        inventoryId: l.source === "inv" ? l.inventoryId : null,
        menuItemId: l.source === "menu" ? l.inventoryId : null,
        stockItemId: l.source === "stock" ? l.inventoryId : null,
        name: l.name,
        variant: l.variant,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
      })),
      discount: p.discount,
      paymentMode: p.paymentMode,
      cashReceived: p.paymentMode === "CASH" ? p.cashReceived : null,
      customerName: p.customerName || null,
      customerPhone: p.customerPhone || null,
      subtotal,
      total: subtotal - p.discount,
      cashierName: ctx.cashier.name,
    };
    const nextQueue = [...loadQueue(shopId), bill];
    saveQueue(shopId, nextQueue);
    setQueue(nextQueue);
    pushRecent(shopId, { ...bill, number: null, id: null });
    // Show stock going down right away (the server does the same when the bill syncs).
    setCtx((c) => ({
      ...c,
      catalog: c.catalog.map((i) => {
        const l = lines.find((x) => x.inventoryId === i.id);
        return l && i.trackStock ? { ...i, stock: Math.max(0, i.source === "stock" ? Math.round((i.stock - l.quantity) * 1000) / 1000 : i.stock - Math.round(l.quantity)) } : i;
      }),
    }));
    const r: ReceiptBill = {
      number: null,
      localRef: bill.clientId,
      token,
      billedAt: bill.billedAt,
      cashierName: bill.cashierName,
      items: bill.items,
      subtotal: bill.subtotal,
      discount: bill.discount,
      total: bill.total,
      paymentMode: bill.paymentMode,
      cashReceived: bill.cashReceived,
      customerName: bill.customerName,
      customerPhone: bill.customerPhone,
    };
    setLines([]);
    setDiscount("");
    setCharge(false);
    setCartOpen(false);
    setReceipt(r);
    void sync();
    const printer = loadPrinter();
    if (printer.autoPrint && printer.address && canUseBluetooth()) void print(r);
  }

  async function print(r: ReceiptBill) {
    const printer = loadPrinter();
    const width = printer.width === 80 ? 48 : 32;
    const shopR = { name: ctx.shop.name, address: ctx.shop.address, phone: ctx.shop.phone, gstin: ctx.shop.gstin, footer: ctx.shop.footer, nonGst: ctx.shop.nonGst };
    const body = receiptLines(shopR, { ...r, localRef: r.localRef.slice(0, 8).toUpperCase() }, width);
    if (canUseBluetooth() && printer.address) {
      try {
        await printBytes(printer.address, toBase64(receiptEscPos(body)));
        toast.success("Printed");
      } catch (e) {
        toast.error(`Printer: ${errorMessage(e)}. Check it's on and paired.`);
      }
      return;
    }
    if (canUseBluetooth() && !printer.address) toast.message("Choose your Bluetooth printer in Printer & settings. Opening the phone's print screen instead.");
    printReceiptInBrowser(body, printer.width);
  }

  function share(r: ReceiptBill) {
    const shopR = { name: ctx.shop.name, address: ctx.shop.address, phone: ctx.shop.phone, gstin: ctx.shop.gstin, footer: ctx.shop.footer, nonGst: ctx.shop.nonGst };
    const text = receiptText(receiptLines(shopR, { ...r, localRef: r.localRef.slice(0, 8).toUpperCase() }, 32));
    const phone = (r.customerPhone ?? "").replace(/\D/g, "");
    const url = `https://wa.me/${phone ? (phone.length === 10 ? `91${phone}` : phone) : ""}?text=${encodeURIComponent("```\n" + text + "\n```")}`;
    window.open(url, "_blank");
  }

  const failed = queue.filter((b) => b.error);
  const waiting = queue.length - failed.length;

  const cart = (
    <CartPanel
      lines={lines}
      subtotal={subtotal}
      count={count}
      onQty={setQty}
      discount={discount}
      onDiscount={setDiscount}
      onClear={() => (setLines([]), setDiscount(""))}
      onCharge={() => (setDialogKey((k) => k + 1), setCharge(true))}
      onCustom={() => (setDialogKey((k) => k + 1), setCustom(true))}
    />
  );

  return (
    <div className="space-y-3">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-3">
      {/* Connection & sync status */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {online ? (
          <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            <Wifi className="size-3.5" /> Online
          </span>
        ) : (
          <span className="flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <CloudOff className="size-3.5" /> Offline: bills are saved on this device
          </span>
        )}
        {waiting > 0 && (
          <button
            type="button"
            onClick={() => void sync()}
            className="flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-1 font-semibold text-sky-900 dark:bg-sky-950 dark:text-sky-200"
          >
            {syncing ? <Loader2 className="size-3.5 animate-spin" /> : <CloudUpload className="size-3.5" />} {waiting} bill{waiting === 1 ? "" : "s"} waiting to
            sync
          </button>
        )}
        {failed.length > 0 && (
          <span className="rounded-full bg-red-100 px-2.5 py-1 font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
            {failed.length} bill{failed.length === 1 ? "" : "s"} couldn&apos;t be saved: {failed[0].error}
          </span>
        )}
      </div>
          <div className="flex items-center gap-2">
            <h1 className="hidden text-2xl font-bold md:block">New bill</h1>
            {ctx.branch?.multi && <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white">{ctx.branch.name}</span>}
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1">
              {menu ? (
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              ) : (
                <ScanLine className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              )}
              <Input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), onSearchEnter())}
                placeholder={menu ? "Search the menu" : "Search item or scan barcode…"}
                className="pl-9 md:h-12 md:rounded-xl md:bg-card md:text-base"
                autoComplete="off"
              />
            </div>
            {/* Billing-only kiranas bill from Inventory: items are added there, with a selling price. */}
            {ctx.cashier.isOwner && !(ctx.shop.mode === "BILLING" && !menu) && (
              <QuickAdd
                menu={menu}
                online={online}
                onAdded={() =>
                  api<BillingContext>("/shop/billing/context")
                    .then(setCtx)
                    .catch(() => {})
                }
              />
            )}
          </div>

          {categories.length > 1 && (
            <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
              <div className="flex w-max gap-1.5">
                {[null, ...categories].map((c) => (
                  <button
                    key={c ?? "all"}
                    type="button"
                    onClick={() => setCat(c)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-semibold md:px-4 md:py-2 md:text-sm",
                      cat === c ? "border-primary bg-primary/10 text-primary md:bg-primary md:text-primary-foreground" : "bg-card text-muted-foreground md:border-transparent md:bg-muted",
                    )}
                  >
                    {c ?? "All"}
                  </button>
                ))}
              </div>
            </div>
          )}

          {ctx.catalog.length === 0 ? (
            <Card className="items-center gap-2 p-8 text-center text-sm text-muted-foreground">
              <ReceiptText className="size-8" />
              {menu
                ? "No menu items yet. Add your first item with “Add item”."
                : ctx.shop.mode === "BILLING"
                  ? "Nothing to bill yet. In Inventory, add a category and items with a selling price, or use “Custom item” on the bill."
                  : "No products yet. Add products in Inventory, or use “Custom item” on the bill."}
            </Card>
          ) : (
            <>
              {/* Tiles: always for menus; for products on the web (phones keep the compact list). */}
              <div className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3 md:gap-3 xl:grid-cols-4 2xl:grid-cols-5", !menu && "hidden md:grid")}>
                {shown.slice(0, 200).map((i) => {
                  const n = lines.find((l) => l.inventoryId === i.id)?.quantity ?? 0;
                  const out = !menu && i.trackStock && i.stock <= 0;
                  return (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => add(i)}
                      className={cn(
                        "relative flex min-h-20 flex-col justify-between rounded-xl border bg-card p-3 text-left shadow-sm transition hover:border-primary/50 active:scale-[0.98] md:min-h-32 md:p-4",
                        n > 0 && "border-primary bg-primary/5 ring-1 ring-primary",
                      )}
                    >
                      <span className="line-clamp-2 pr-6 text-sm leading-tight font-semibold md:text-base">{i.name}</span>
                      {!menu && (
                        <span className={cn("mt-1 text-xs", out ? "text-red-600" : "text-muted-foreground")}>
                          {i.variant ?? i.unit}
                          {i.trackStock ? ` · ${out ? "out of stock" : `${i.stock} left`}` : ""}
                        </span>
                      )}
                      <span className="mt-1 text-sm font-bold text-primary md:text-base">{formatINR(i.price)}</span>
                      {n > 0 && (
                        <span className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                          {n}
                        </span>
                      )}
                    </button>
                  );
                })}
                {shown.length === 0 && <p className="col-span-full p-6 text-center text-sm text-muted-foreground">Nothing matches “{q}”.</p>}
              </div>
              {!menu && (
            <Card className="gap-0 divide-y overflow-hidden p-0 md:hidden">
              {shown.slice(0, 200).map((i) => {
                const n = lines.find((l) => l.inventoryId === i.id)?.quantity ?? 0;
                const out = i.trackStock && i.stock <= 0;
                return (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => add(i)}
                    className={cn("flex items-center gap-3 px-3 py-2 text-left transition hover:bg-muted/60", n > 0 && "bg-primary/5")}
                  >
                    {i.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={i.image} alt="" className="size-10 shrink-0 rounded-lg border bg-white object-contain" loading="lazy" />
                    ) : (
                      <span className="size-10 shrink-0 rounded-lg bg-muted" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{i.name}</span>
                      <span className={cn("text-xs", out ? "text-red-600" : "text-muted-foreground")}>
                        {i.variant ?? i.unit}
                        {i.trackStock ? ` · ${out ? "out of stock" : `${i.stock} in stock`}` : ""}
                      </span>
                    </span>
                    <span className="text-sm font-bold tabular-nums">{formatINR(i.price)}</span>
                    {n > 0 && <span className="grid size-6 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{n}</span>}
                  </button>
                );
              })}
              {shown.length > 200 && <p className="p-3 text-center text-xs text-muted-foreground">Showing 200 of {shown.length}. Search to narrow down.</p>}
              {shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches “{q}”.</p>}
            </Card>
              )}
              {shown.length > 200 && <p className="hidden p-3 text-center text-xs text-muted-foreground md:block">Showing 200 of {shown.length}. Search to narrow down.</p>}
            </>
          )}
        </div>

        {/* Cart: side panel on wide screens, bottom bar + sheet on phones */}
        <div className="hidden lg:block">
          <div className="sticky top-[4.5rem] h-[calc(100dvh-7rem)]">{cart}</div>
        </div>
      </div>

      {lines.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.25rem+var(--sab))] z-30 px-4 md:bottom-4 lg:hidden">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex w-full max-w-6xl items-center gap-3 rounded-2xl bg-slate-900 p-3 pl-4 text-left text-white shadow-2xl"
          >
            <ShoppingCart className="size-5 shrink-0" />
            <span className="flex-1 text-sm">
              <b>{formatINR(subtotal)}</b> · {count} item{count === 1 ? "" : "s"}
            </span>
            <span className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-slate-900">View bill</span>
          </button>
        </div>
      )}
      <Dialog open={cartOpen} onOpenChange={setCartOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto p-4">
          <DialogHeader>
            <DialogTitle>Current bill</DialogTitle>
            <DialogDescription className="sr-only">Items on this bill</DialogDescription>
          </DialogHeader>
          {cart}
        </DialogContent>
      </Dialog>

      <ChargeDialog key={`c${dialogKey}`} open={charge} onOpenChange={setCharge} subtotal={subtotal} initialDiscount={discount} onComplete={complete} />
      <CustomItemDialog
        key={`i${dialogKey}`}
        open={custom}
        onOpenChange={setCustom}
        onAdd={(name, price, quantity) =>
          setLines((ls) => [...ls, { key: newClientId(), inventoryId: null, source: null, name, variant: null, unitPrice: price, quantity, trackStock: false, stock: 0 }])
        }
      />
      <ReceiptDialog receipt={receipt} onClose={() => (setReceipt(null), setTimeout(() => searchRef.current?.focus(), 50))} onPrint={print} onShare={share} />
    </div>
  );
}

function CartPanel(p: {
  lines: Line[];
  subtotal: number;
  count: number;
  discount: string;
  onDiscount: (v: string) => void;
  onQty: (key: string, q: number) => void;
  onClear: () => void;
  onCharge: () => void;
  onCustom: () => void;
}) {
  const total = p.subtotal - Math.min(rupeesToPaise(p.discount), p.subtotal);
  return (
    <Card className="h-full gap-0 overflow-hidden p-0 lg:flex lg:flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3 lg:py-4">
        <p className="flex items-center gap-2 font-semibold lg:text-lg lg:font-bold">
          <ShoppingCart className="size-4 lg:hidden" /> Current bill
        </p>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={p.onCustom}>
            <Plus className="size-4" /> Custom item
          </Button>
          {p.lines.length > 0 && (
            <Button size="sm" variant="ghost" onClick={p.onClear} aria-label="Clear bill">
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      </div>
      {p.lines.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground lg:flex-1 lg:pt-16">Tap items to add them to the bill.</p>
      ) : (
        <ul className="max-h-[50dvh] divide-y overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1">
          {p.lines.map((l) => (
            <li key={l.key} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{l.name}</span>
                <span className="text-xs text-muted-foreground">
                  {formatINR(l.unitPrice)}
                  {l.variant ? ` · ${l.variant}` : ""}
                </span>
              </span>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="outline" className="size-7" onClick={() => p.onQty(l.key, l.quantity - 1)} aria-label={`Less ${l.name}`}>
                  <Minus className="size-3.5" />
                </Button>
                <Input
                  value={l.quantity}
                  onChange={(e) => {
                    const v = Number(e.target.value.replace(/[^\d.]/g, ""));
                    if (!Number.isNaN(v)) p.onQty(l.key, v);
                  }}
                  inputMode="decimal"
                  className="h-7 w-14 px-1 text-center text-sm"
                  aria-label={`Quantity of ${l.name}`}
                />
                <Button size="icon" variant="outline" className="size-7" onClick={() => p.onQty(l.key, l.quantity + 1)} aria-label={`More ${l.name}`}>
                  <Plus className="size-3.5" />
                </Button>
              </div>
              <span className="w-20 text-right text-sm font-semibold tabular-nums">{formatINR(Math.round(l.unitPrice * l.quantity))}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-3 border-t bg-muted/40 p-4">
        <p className="flex justify-between text-sm">
          <span className="text-muted-foreground">
            Subtotal · {p.count} item{p.count === 1 ? "" : "s"}
          </span>
          <span className="font-semibold tabular-nums">{formatINR(p.subtotal)}</span>
        </p>
        <div className="flex items-center justify-between gap-2 text-sm">
          <Label htmlFor="cart-disc" className="font-normal text-muted-foreground">
            Discount
          </Label>
          <span className="flex items-center gap-1">
            ₹
            <Input
              id="cart-disc"
              value={p.discount}
              onChange={(e) => p.onDiscount(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              placeholder="0"
              className="h-9 w-28 bg-background text-right"
            />
          </span>
        </div>
        <p className="flex items-baseline justify-between border-t pt-3">
          <span className="font-bold">Total</span>
          <span className="text-2xl font-bold text-primary tabular-nums">{formatINR(total)}</span>
        </p>
        <Button size="lg" className="h-12 w-full text-base" disabled={!p.lines.length} onClick={p.onCharge}>
          Checkout · {formatINR(total)}
        </Button>
      </div>
    </Card>
  );
}

function ChargeDialog({
  open,
  onOpenChange,
  subtotal,
  initialDiscount,
  onComplete,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  subtotal: number;
  initialDiscount: string;
  onComplete: (p: { paymentMode: Pay; discount: number; cashReceived: number | null; customerName: string; customerPhone: string }) => void;
}) {
  const [mode, setMode] = useState<Pay>("CASH");
  const [discount, setDiscount] = useState(initialDiscount);
  const [cash, setCash] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const d = Math.min(rupeesToPaise(discount), subtotal);
  const total = subtotal - d;
  const received = rupeesToPaise(cash);
  const change = received - total;
  const quick = [...new Set([total, Math.ceil(total / 5000) * 5000, Math.ceil(total / 10000) * 10000, Math.ceil(total / 50000) * 50000])]
    .filter((x) => x >= total)
    .slice(0, 4);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Collect {formatINR(total)}</DialogTitle>
          <DialogDescription>Choose how the customer is paying.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-4 gap-2">
          {PAY.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setMode(p.key)}
              className={cn(
                "rounded-xl border py-3 text-sm font-bold transition",
                mode === p.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        {mode === "CASH" && (
          <div className="space-y-2">
            <Label htmlFor="cash">Cash received (₹)</Label>
            <Input
              id="cash"
              value={cash}
              onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              placeholder={String(total / 100)}
              className="text-lg"
            />
            <div className="flex flex-wrap gap-1.5">
              {quick.map((v) => (
                <Button key={v} type="button" size="sm" variant="outline" onClick={() => setCash(String(v / 100))}>
                  {formatINR(v)}
                </Button>
              ))}
            </div>
            {received > 0 && (
              <p
                className={cn(
                  "rounded-lg p-2 text-sm font-semibold",
                  change >= 0 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" : "bg-red-50 text-red-800",
                )}
              >
                {change >= 0 ? `Give back ${formatINR(change)}` : `${formatINR(-change)} short`}
              </p>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="disc" className="text-xs">
              Discount (₹)
            </Label>
            <Input id="disc" value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="0" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cphone" className="text-xs">
              Customer mobile (optional)
            </Label>
            <Input id="cphone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} inputMode="numeric" />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="cname" className="text-xs">
              Customer name (optional)
            </Label>
            <Input id="cname" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </div>
        </div>
        <Button
          size="lg"
          className="text-base"
          disabled={mode === "CASH" && received > 0 && change < 0}
          onClick={() =>
            onComplete({
              paymentMode: mode,
              discount: d,
              cashReceived: mode === "CASH" ? received || total : null,
              customerName: name.trim(),
              customerPhone: phone,
            })
          }
        >
          Complete bill · {formatINR(total)}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function CustomItemDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdd: (name: string, price: number, qty: number) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("1");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Custom item</DialogTitle>
          <DialogDescription>For something that isn&apos;t in your list. It&apos;s only added to this bill.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const p = rupeesToPaise(price);
            const q = Number(qty) || 1;
            if (name.trim().length < 1 || p <= 0) return toast.error("Enter a name and price");
            onAdd(name.trim(), p, q);
            onOpenChange(false);
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Item name" autoFocus maxLength={120} />
          <div className="grid grid-cols-2 gap-2">
            <Input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Price ₹" />
            <Input value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Qty" />
          </div>
          <Button type="submit" className="w-full">
            Add to bill
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function QuickAdd({ menu, online, onAdded }: { menu: boolean; online: boolean; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/shop/billing/items", { body: { name: name.trim(), price: rupeesToPaise(price), ...(menu ? {} : { stock: Number(stock) || 0 }) } });
      toast.success(`${name.trim()} added`);
      setName("");
      setPrice("");
      setStock("");
      setOpen(false);
      onAdded();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={!online} title={online ? undefined : "Needs internet"}>
        <Plus className="size-4" /> <span className="hidden sm:inline">Add {menu ? "item" : "product"}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add {menu ? "a menu item" : "a product"}</DialogTitle>
            <DialogDescription>
              {menu
                ? "It's added to your menu right away. You can add a photo and more details in Inventory."
                : "Quick add with name, price and stock. Edit details in Inventory later."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={menu ? "e.g. Masala Dosa" : "e.g. Parle-G 100g"}
              autoFocus
              required
              minLength={2}
              maxLength={120}
            />
            <div className="grid grid-cols-2 gap-2">
              <Input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Price ₹" required />
              {!menu && <Input value={stock} onChange={(e) => setStock(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="Stock (units)" />}
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Add
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReceiptDialog({
  receipt,
  onClose,
  onPrint,
  onShare,
}: {
  receipt: ReceiptBill | null;
  onClose: () => void;
  onPrint: (r: ReceiptBill) => void;
  onShare: (r: ReceiptBill) => void;
}) {
  return (
    <Dialog open={!!receipt} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        {receipt && (
          <>
            <DialogHeader>
              <DialogTitle>Bill complete</DialogTitle>
              <DialogDescription>
                {receipt.number ? `Bill no. ${receipt.number}` : "Saved on this device. It gets a bill number when it syncs."} · {receipt.paymentMode}
              </DialogDescription>
            </DialogHeader>
            {receipt.token && (
              <div className="rounded-2xl bg-primary py-4 text-center text-primary-foreground">
                <p className="text-xs font-semibold tracking-widest uppercase opacity-80">Token</p>
                <p className="text-5xl font-black tabular-nums">{receipt.token}</p>
              </div>
            )}
            <div className="space-y-1 rounded-xl border p-3 text-sm">
              {receipt.items.map((i, n) => (
                <p key={n} className="flex justify-between gap-2">
                  <span className="truncate">
                    {i.quantity} × {i.name}
                  </span>
                  <span className="tabular-nums">{formatINR(Math.round(i.quantity * i.unitPrice))}</span>
                </p>
              ))}
              {receipt.discount > 0 && (
                <p className="flex justify-between text-muted-foreground">
                  <span>Discount</span>
                  <span>-{formatINR(receipt.discount)}</span>
                </p>
              )}
              <p className="flex justify-between border-t pt-1 text-base font-bold">
                <span>Total</span>
                <span>{formatINR(receipt.total)}</span>
              </p>
              {receipt.paymentMode === "CASH" && receipt.cashReceived && receipt.cashReceived > receipt.total && (
                <p className="flex justify-between font-semibold text-emerald-700">
                  <span>Change</span>
                  <span>{formatINR(receipt.cashReceived - receipt.total)}</span>
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => onPrint(receipt)}>
                <Printer className="size-4" /> Print
              </Button>
              <Button variant="outline" onClick={() => onShare(receipt)}>
                <Share2 className="size-4" /> WhatsApp
              </Button>
            </div>
            <Button size="lg" onClick={onClose}>
              New bill
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
