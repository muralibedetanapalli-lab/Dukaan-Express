"use client";

/* eslint-disable react-hooks/set-state-in-effect -- these effects load bills and settings kept on this device, which the server can't render */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CloudOff, CloudUpload, LayoutGrid, Loader2, Minus, Pause, Pencil, Play, Plus, Printer, ReceiptText, ScanLine, Scale, Search, Share2, ShoppingCart, Trash2, UserPlus, Wifi, X } from "lucide-react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, errorMessage } from "@/lib/api-client";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { BillingContext } from "@/server/services/billing";
import { logoEscPos, printReceiptInBrowser, receiptEscPos, receiptLines, receiptText, toBase64, type ReceiptBill } from "@/lib/pos/receipt";
import { upiPayLink } from "@/lib/pos/upi";
import { flushEvents, logEvent } from "@/lib/pos/events";
import { overDiscountLimit, removedFromOrder, type RemovedLine } from "@/lib/bill-checks";
import type { ApprovalView } from "@/server/services/bill-control";
import { canPrintDirect, desktopApp, loadPrinter, openDrawer, printBytes } from "@/lib/pos/printer";
import { billErrorText, MAX_BILL_TOTAL, isRefused, MAX_ITEM_PRICE, sendBills } from "@/lib/pos/sync";
import {
  istToday,
  loadContext,
  loadQueue,
  loadRecent,
  markRecentSynced,
  newClientId,
  nextToken,
  pushRecent,
  rememberShop,
  saveContext,
  saveQueue,
  type QueuedBill,
} from "@/lib/pos/store";

import { OpenShiftDialog } from "./shift/shift-dialogs";
import { HoldDialog, type HoldNames } from "@/components/shop/hold-dialog";
import type { HoldLine } from "@/lib/pos/hold";
import type { HoldView } from "@/server/services/holds";
import { HoldsBar, HoldsDialog, useHolds, type HoldRow } from "./holds";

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
  /** Sold loose: quantity is a weight/volume in this unit, entered in the weigh dialog. */
  measure?: Measure | null;
};
type FromHold = { id: string | null; version: number; code: string; name: string; customerName: string | null; customerPhone: string | null };
type Measure = "kg" | "g" | "l" | "ml";
type Pay = "CASH" | "UPI" | "CARD" | "OTHER" | "CREDIT";
type KhataCust = BillingContext["khata"][number];
/** Khata details chosen at checkout. */
type KhataPick = { customerId: string | null; name: string; phone: string | null; paidNow: number; paidMode: "CASH" | "UPI" };
type Completed = { paymentMode: Pay; discount: number; cashReceived: number | null; customerName: string; customerPhone: string; khata: KhataPick | null; clientId: string; reason: string; approvalId: string | null; offline: boolean };
type Controls = { on: boolean; limitBps: number };
/** A shop's details saved on the device by an older version don't have these. */
const NO_CONTROLS: Controls = { on: false, limitBps: 500 };

const PAY: { key: Pay; label: string }[] = [
  { key: "CASH", label: "Cash" },
  { key: "UPI", label: "UPI" },
  { key: "CARD", label: "Card" },
  { key: "OTHER", label: "Other" },
  { key: "CREDIT", label: "Khata" },
];
const rupeesToPaise = (s: string) => Math.round((Number(s) || 0) * 100);
const fmtQty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));

const linesOfOrder = (order: TableOrderToBill, catalog: Item[]): Line[] =>
  order.items.map((i, n) => {
    const source = i.source === "menu" || i.source === "stock" || i.source === "inv" ? i.source : null;
    const c = source ? catalog.find((x) => x.id === i.refId && x.source === source) : null;
    return {
      key: `table-${n}-${i.refId ?? i.name}`,
      inventoryId: source ? i.refId : null,
      source,
      name: i.name,
      variant: i.variant,
      unitPrice: i.unitPrice,
      quantity: i.quantity,
      trackStock: c?.trackStock ?? false,
      stock: c?.stock ?? 0,
    };
  });

/** Counter billing. Works offline once opened: bills are saved on the device and sent when the internet is back. */
/** A table's running order being billed here (Table management). */
export type TableOrderToBill = {
  id: string;
  tableName: string;
  waiterName: string | null;
  hold: { code: string; name: string } | null;
  items: { source: string | null; refId: string | null; name: string; variant: string | null; quantity: number; unitPrice: number }[];
};

export function Pos({ initial, tableOrder: tableOrderIn = null, tableError = null }: { initial: BillingContext; tableOrder?: TableOrderToBill | null; tableError?: string | null }) {
  const router = useRouter();
  const [ctx, setCtx] = useState<BillingContext>(initial);
  const [tableOrder, setTableOrder] = useState<TableOrderToBill | null>(tableOrderIn);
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
  const [checking, setChecking] = useState(false);
  const controls = ctx.shop.controls ?? NO_CONTROLS;
  // Cash shifts on: staff open one first. (Missing in a context saved by an older version.)
  const noShift = !!ctx.shift?.needed && !ctx.shift.openedAt;
  const [openingShift, setOpeningShift] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [discount, setDiscount] = useState("");
  const [receipt, setReceipt] = useState<ReceiptBill | null>(null);
  const [custom, setCustom] = useState(false);
  const [failedOpen, setFailedOpen] = useState(false);
  /** Loose item being weighed (new line, or an existing line being changed). */
  const [weigh, setWeigh] = useState<{ item: Item; key: string | null; quantity: number } | null>(null);
  /** The hold on screen. Completing the bill closes it; holding again puts it back under the same number. */
  const [fromHold, setFromHold] = useState<FromHold | null>(null);
  const holds = useHolds(tokenKey, ctx.branch?.id ?? null, queue, fromHold?.id ?? null);
  const [holdsOpen, setHoldsOpen] = useState(false);
  const [holding, setHolding] = useState(false);
  const [holdBusy, setHoldBusy] = useState<string | null>(null);
  // Fresh dialog fields each time one opens.
  const [dialogKey, setDialogKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const syncingRef = useRef(false);

  // Billing a table: start with its order's items (prices as ordered).
  useEffect(() => {
    if (tableError) toast.error(tableError);
    if (tableOrderIn) {
      setTableOrder(tableOrderIn);
      setLines(linesOfOrder(tableOrderIn, initial.catalog));
      setDiscount("");
      setFromHold(null);
    }
  }, [tableOrderIn, tableError, initial.catalog]);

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
    void flushEvents(shopId);
    if (syncingRef.current) return;
    const pending = loadQueue(shopId).filter((b) => !b.error);
    if (!pending.length || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const r = await sendBills(
        pending.map(({ subtotal: _s, total: _t, cashierName: _c, error: _e, ...b }) => b),
        async (bills) => {
          const res = await api<{ saved: { clientId: string; id: string; number: number }[]; controls?: Controls }>("/shop/billing/bills", { body: { bills }, timeoutMs: 20_000 + bills.length * 1_000 });
          const c = res.controls;
          if (c) setCtx((cur) => (cur.shop.controls?.on === c.on && cur.shop.controls.limitBps === c.limitBps ? cur : { ...cur, shop: { ...cur.shop, controls: c } }));
          return res.saved;
        },
      );
      const done = new Set(r.saved.map((s) => s.clientId));
      markRecentSynced(shopId, r.saved);
      // A bill the server refuses (not a connection problem) is set aside so it doesn't block the rest.
      const left = loadQueue(shopId)
        .filter((b) => !done.has(b.clientId))
        .map((b) => (r.refused.has(b.clientId) ? { ...b, error: r.refused.get(b.clientId) } : b));
      saveQueue(shopId, left);
      setQueue(left);
      setReceipt((cur) => (cur && !cur.number ? { ...cur, number: r.saved.find((s) => s.clientId === cur.localRef)?.number ?? null } : cur));
      const [why] = r.refused.values();
      if (why) {
        toast.error(`A bill couldn't be saved: ${billErrorText(why)}`);
        // The shop's rules may have changed since this screen was opened.
        api<BillingContext>("/shop/billing/context")
          .then((c) => (setCtx(c), saveContext(c.shop.id, c)))
          .catch(() => {});
      }
      // Not allowed to bill any more (login or plan changed): the bills stay here, but say why they aren't going.
      if ((r.error as { status?: number } | null)?.status === 403) toast.error(errorMessage(r.error), { id: "bill-sync" });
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

  // Keep the logo ready for the Bluetooth printer, so bills print it even offline.
  useEffect(() => {
    if (ctx.shop.logoUrl && canPrintDirect()) void logoEscPos(ctx.shop.logoUrl, loadPrinter().width);
  }, [ctx.shop.logoUrl]);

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
  // A weighed line counts as one item (0.75 kg of tomatoes is not "0.75 items").
  const count = lines.reduce((s, l) => s + (l.measure ? 1 : l.quantity), 0);

  function add(i: Item) {
    if (i.measure) {
      const found = lines.find((l) => l.inventoryId === i.id);
      setWeigh({ item: i, key: found?.key ?? null, quantity: found?.quantity ?? 0 });
      return;
    }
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
  function setWeighed(i: Item, key: string | null, quantity: number) {
    setLines((ls) => {
      if (key) return quantity > 0 ? ls.map((l) => (l.key === key ? { ...l, quantity } : l)) : ls.filter((l) => l.key !== key);
      if (quantity <= 0) return ls;
      return [
        ...ls,
        { key: i.id, inventoryId: i.id, source: i.source, name: i.name, variant: i.unit, unitPrice: i.price, quantity, trackStock: i.trackStock, stock: i.stock, measure: i.measure },
      ];
    });
  }
  function editLoose(l: Line) {
    const item = ctx.catalog.find((i) => i.id === l.inventoryId);
    if (item) setWeigh({ item, key: l.key, quantity: l.quantity });
  }

  // ── Hold: park this customer's bill and serve the next one. ──
  function holdCurrent(names: Partial<HoldNames> = {}) {
    if (!lines.length || tableOrder) return; // a table's order is safe on the server
    holds.add({
      id: newClientId(),
      heldAt: new Date().toISOString(),
      lines,
      discount,
      name: names.name || (fromHold ? fromHold.name : null),
      customerName: names.customerName || (fromHold?.customerName ?? null),
      customerPhone: names.customerPhone || (fromHold?.customerPhone ?? null),
      ...(fromHold?.id ? { serverId: fromHold.id, serverVersion: fromHold.version } : {}),
    });
    emptyScreen();
  }
  /** Ready for the next bill. */
  function emptyScreen() {
    setLines([]);
    setDiscount("");
    setFromHold(null);
    setCartOpen(false);
    if (tableOrder) {
      setTableOrder(null);
      router.replace("/shop/billing");
    }
  }
  async function holdTable(names: HoldNames) {
    if (!tableOrder) return;
    try {
      const h = await api<HoldView>("/shop/billing/holds", { body: { clientId: newClientId(), tableOrderId: tableOrder.id, ...names } });
      toast.success(`${h.code} ${h.name} is on hold`);
      emptyScreen();
      void holds.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }
  async function resume(row: HoldRow) {
    setHoldBusy(row.key);
    try {
      const h = await holds.find(row.key);
      if (!h) return void toast.error("This bill isn't on hold any more");
      if ("local" in h) {
        const l = h.local;
        holds.dropLocal(l.id);
        holdCurrent();
        show(l.lines, l.discount, { id: l.serverId ?? null, version: l.serverVersion ?? 0, code: "", name: l.name ?? "", customerName: l.customerName ?? null, customerPhone: l.customerPhone ?? null });
        return;
      }
      let v = h.server;
      // A table's order is shared by everyone and checked again at checkout: nothing to claim.
      if (v.tableOrderId) {
        holdCurrent();
        setHoldsOpen(false);
        return router.push(`/shop/billing?order=${v.tableOrderId}`);
      }
      try {
        v = await holds.act(v, "resume", v.open);
      } catch (e) {
        // Without internet, carry on with a bill held by this login; the server checks when the bill syncs.
        if (isRefused(e) || v.open || v.heldById !== ctx.cashier.id) {
          toast.error(isRefused(e) ? errorMessage(e) : "This bill was held on another counter. It needs internet to open here");
          return;
        }
      }
      holdCurrent();
      show(v.lines, v.discount ? String(v.discount / 100) : "", v);
    } finally {
      setHoldBusy(null);
      void holds.refresh();
    }
  }
  function show(ls: HoldLine[], disc: string, from: FromHold) {
    if (tableOrder) {
      setTableOrder(null);
      router.replace("/shop/billing");
    }
    setLines(ls);
    setDiscount(disc);
    setFromHold({ id: from.id, version: from.version, code: from.code, name: from.name, customerName: from.customerName, customerPhone: from.customerPhone });
    setHoldsOpen(false);
  }
  async function removeHold(row: HoldRow) {
    setHoldBusy(row.key);
    try {
      const h = await holds.find(row.key);
      if (h && "local" in h) {
        logEvent(shopId, { type: "HELD_REMOVED", branchId: ctx.branch?.id ?? null, amount: valueOf(h.local.lines), items: forEvent(h.local.lines), note: row.name });
        holds.dropLocal(row.key);
      } else if (h) await holds.act(h.server, "remove", h.server.open);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setHoldBusy(null);
      void holds.refresh();
    }
  }
  // ── Bills the server refused: correct them, try again, or remove them. ──
  const forEvent = (ls: { name: string; quantity: number; unitPrice: number }[]) => ls.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice }));
  const valueOf = (ls: { quantity: number; unitPrice: number }[]) => ls.reduce((s, l) => s + Math.round(l.unitPrice * l.quantity), 0);
  /** Removed for good: the owner gets a note of it. */
  function removeFailed(b: QueuedBill) {
    logEvent(shopId, { type: "BILL_DROPPED", branchId: b.branchId, billRef: null, tableOrderId: b.tableOrderId, amount: b.total, items: forEvent(b.items), note: billErrorText(b.error ?? "").slice(0, 200) });
    dropFailed(b.clientId);
  }
  function dropFailed(id: string) {
    const rest = loadQueue(shopId).filter((b) => b.clientId !== id);
    saveQueue(shopId, rest);
    setQueue(rest);
  }
  function retryFailed(id: string) {
    const all = loadQueue(shopId).map((b) => (b.clientId === id ? { ...b, error: undefined } : b));
    saveQueue(shopId, all);
    setQueue(all);
    void sync();
  }
  /** Put the bill's items back on screen to correct and complete again (the bill on screen goes on hold). */
  function reopenFailed(b: QueuedBill) {
    holdCurrent();
    // Still that hold's bill, unless the hold was billed elsewhere.
    setFromHold(b.holdId && !/already billed/.test(b.error ?? "") ? { id: b.holdId, version: -1, code: "", name: "", customerName: b.customerName, customerPhone: b.customerPhone } : null);
    setLines(
      b.items.map((i) => {
        const source = i.stockItemId ? "stock" : i.menuItemId ? "menu" : i.inventoryId ? "inv" : null;
        const id = i.stockItemId ?? i.menuItemId ?? i.inventoryId;
        const c = ctx.catalog.find((x) => x.id === id && x.source === source);
        return {
          key: newClientId(),
          inventoryId: id ?? null,
          source,
          name: i.name,
          variant: i.variant,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          trackStock: c?.trackStock ?? false,
          stock: c?.stock ?? 0,
          measure: c?.measure,
        };
      }),
    );
    setDiscount(b.discount ? String(b.discount / 100) : "");
    dropFailed(b.clientId);
    setFailedOpen(false);
    setCartOpen(true);
  }
  function clearBill() {
    if (fromHold?.id) {
      // Not thrown away: back on hold as it was. Removing it for good is done from the list.
      const id = fromHold.id;
      void holds
        .act({ id, version: fromHold.version }, "back")
        .then((h) => toast.success(`${h.code} ${h.name} is back on hold`))
        .catch((e) => isRefused(e) && toast.error(errorMessage(e)))
        .finally(() => void holds.refresh());
    } else if (lines.length && !tableOrder) logEvent(shopId, { type: "CART_CLEARED", branchId: ctx.branch?.id ?? null, amount: subtotal, items: forEvent(lines) });
    setLines([]);
    setDiscount("");
    setFromHold(null);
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

  /** Checkout. For a table, look at its order again first: it may be billed already, or have new items. */
  async function openCharge() {
    if (noShift && navigator.onLine) return setOpeningShift(true);
    if (tableOrder && navigator.onLine) {
      setChecking(true);
      try {
        const now = await api<TableOrderToBill>(`/shop/tables/orders/${tableOrder.id}/bill`, { timeoutMs: 8_000 });
        if (JSON.stringify(now.items) !== JSON.stringify(tableOrder.items)) {
          setTableOrder(now);
          setLines(linesOfOrder(now, ctx.catalog));
          // Wide screens show the bill beside the menu already.
          if (!window.matchMedia("(min-width: 1024px)").matches) setCartOpen(true);
          toast.warning(`${now.tableName}'s order changed. The bill now has its latest items: check it and tap Checkout again.`);
          return;
        }
      } catch (e) {
        if ((e as { status?: number }).status === 409) return void toast.error(`${tableOrder.tableName}: ${errorMessage(e)}`);
        // No connection: carry on, the server checks when the bill syncs.
      } finally {
        setChecking(false);
      }
    }
    if (fromHold?.id && navigator.onLine) {
      setChecking(true);
      try {
        const now = (await api<{ holds: HoldView[] }>("/shop/billing/holds", { timeoutMs: 8_000 })).holds.find((h) => h.id === fromHold.id);
        const who = [fromHold.code, fromHold.name].filter(Boolean).join(" ") || "This bill";
        if (!now) return void toast.error(`${who} was billed or removed on another counter. Clear this bill.`);
        if (now.open && now.openedById !== ctx.cashier.id) return void toast.error(`${who} is now open at ${now.openedByName ?? "another counter"}. Clear this bill, or open it here again from the list.`);
      } catch {
        // No connection: carry on, the server checks when the bill syncs.
      } finally {
        setChecking(false);
      }
    }
    setDialogKey((k) => k + 1);
    setCharge(true);
  }

  async function complete(p: Completed) {
    const today = istToday();
    const token = ctx.shop.tokensEnabled ? nextToken(tokenKey, today, ctx.today === today ? ctx.lastToken : 0) : null;
    const bill: QueuedBill = {
      clientId: p.clientId,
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
      customerName: p.khata ? p.khata.name : p.customerName || null,
      customerPhone: p.khata ? p.khata.phone : p.customerPhone || null,
      ...(p.khata ? { khata: p.khata } : {}),
      subtotal,
      total: subtotal - p.discount,
      cashierName: ctx.cashier.name,
      ...(tableOrder ? { tableOrderId: tableOrder.id } : {}),
      ...(fromHold?.id ? { holdId: fromHold.id } : {}),
      ...(p.reason ? { adjustReason: p.reason } : {}),
      ...(p.approvalId ? { approvalId: p.approvalId } : {}),
      // "false" asks the server to hold this bill to the shop's rules, so only say it when this screen applied them.
      ...(p.offline ? { offline: true } : controls.on || ctx.shift ? { offline: false } : {}),
    };
    const nextQueue = [...loadQueue(shopId), bill];
    saveQueue(shopId, nextQueue);
    setQueue(nextQueue);
    pushRecent(shopId, { ...bill, number: null, id: null });
    // Show stock going down right away (the server does the same when the bill syncs).
    const k = p.khata;
    setCtx((c) => ({
      ...c,
      // The customer's khata goes up on this device too (a new customer shows until the next refresh brings the real one).
      khata: k
        ? (() => {
            const owed = bill.total - Math.min(k.paidNow, bill.total);
            const list = c.khata ?? [];
            const hit = list.find((x) => (k.customerId ? x.id === k.customerId : (k.phone ? x.phone === k.phone : !x.phone && x.name.toLowerCase() === k.name.toLowerCase())));
            return hit
              ? list.map((x) => (x === hit ? { ...x, balance: x.balance + owed } : x))
              : [{ id: "", name: k.name, phone: k.phone, balance: owed, creditLimit: null }, ...list];
          })()
        : c.khata,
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
      paidNow: k?.paidNow ?? null,
    };
    setLines([]);
    setDiscount("");
    if (fromHold?.id) holds.forget(fromHold.id);
    setFromHold(null);
    setCharge(false);
    setCartOpen(false);
    setReceipt(r);
    if (tableOrder) {
      toast.success(`${tableOrder.tableName} billed`);
      setTableOrder(null);
      router.replace("/shop/billing");
    }
    const syncBusy = syncingRef.current; // sending earlier bills: this one needs its own turn after that
    void sync();
    const printer = loadPrinter();
    if (printer.address && canPrintDirect()) {
      if (printer.drawer && r.paymentMode === "CASH") void openDrawer(printer.address).catch(() => {}); // the bill's own print reports a printer problem
      if (printer.autoPrint) {
        setPrinting(r.localRef);
        void billNumber(r.localRef, syncBusy).then((number) => print({ ...r, number }));
      }
    }
  }

  /** The bill's number, so the paper carries it: a moment after saving, or null if it's slow or there's no internet. */
  async function billNumber(ref: string, askAgain: boolean) {
    for (let i = 0; i < 30 && navigator.onLine; i++) {
      const number = loadRecent(shopId).find((b) => b.clientId === ref)?.number;
      if (number) return number;
      if (loadQueue(shopId).some((b) => b.clientId === ref && b.error)) return null;
      if (askAgain && !syncingRef.current) {
        askAgain = false;
        void sync();
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  }

  /** The first print of a bill is its original; any more are recorded and marked as copies. */
  const printedRef = useRef<string | null>(null);
  const [printed, setPrinted] = useState<string | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  async function print(bill: ReceiptBill) {
    const again = printedRef.current === bill.localRef;
    const r = again ? { ...bill, copy: true } : bill;
    const donePrinting = () => {
      if (again) logEvent(shopId, { type: "REPRINT", branchId: ctx.branch?.id ?? null, billRef: bill.localRef, amount: bill.total });
      printedRef.current = bill.localRef;
      setPrinted(bill.localRef);
    };
    const printer = loadPrinter();
    const width = printer.width === 80 ? 48 : 32;
    const shopR = { name: ctx.shop.name, address: ctx.shop.address, phone: ctx.shop.phone, gstin: ctx.shop.gstin, footer: ctx.shop.footer, nonGst: ctx.shop.nonGst };
    const body = receiptLines(shopR, { ...r, localRef: r.localRef.slice(0, 8).toUpperCase() }, width);
    if (canPrintDirect() && printer.address) {
      setPrinting(bill.localRef);
      try {
        const logo = await logoEscPos(ctx.shop.logoUrl, printer.width);
        await printBytes(printer.address, toBase64(receiptEscPos(body, logo)));
        donePrinting();
        toast.success("Printed");
      } catch (e) {
        toast.error(desktopApp() ? errorMessage(e) : `Printer: ${errorMessage(e)}. Check it's on and paired.`, { duration: 15_000 });
      } finally {
        setPrinting((p) => (p === bill.localRef ? null : p));
      }
      return;
    }
    if (canPrintDirect() && !printer.address) toast.message(`Choose your printer in Printer & settings. Opening the ${desktopApp() ? "Windows" : "phone's"} print screen instead.`);
    printReceiptInBrowser(body, printer.width, ctx.shop.logoUrl);
    donePrinting();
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
      onClear={clearBill}
      onCharge={() => void openCharge()}
      checking={checking}
      onCustom={() => (setDialogKey((k) => k + 1), setCustom(true))}
      onHold={() => setHolding(true)}
      onEditLoose={editLoose}
    />
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-3">
      {tableOrder && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-primary bg-primary/5 p-2 text-sm">
          <LayoutGrid className="size-4 text-primary" />
          <span className="flex-1 font-semibold">
            Billing {tableOrder.tableName}
            {tableOrder.waiterName ? ` · ${tableOrder.waiterName}` : ""}
          </span>
          <Button asChild variant="ghost" size="sm">
            <Link href={`/shop/tables/${tableOrder.id}`}>
              <ArrowLeft className="size-4" /> Back to the table
            </Link>
          </Button>
        </div>
      )}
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
          <button
            type="button"
            onClick={() => setFailedOpen(true)}
            className="rounded-xl bg-red-100 px-2.5 py-1 text-left font-semibold text-red-800 dark:bg-red-950 dark:text-red-200"
          >
            {failed.length} bill{failed.length === 1 ? "" : "s"} couldn&apos;t be saved: {billErrorText(failed[0].error!)}. <span className="underline">Fix</span>
          </button>
        )}
      </div>
      {fromHold && (fromHold.id || lines.length > 0) && (
        <div className="flex items-center gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <Play className="size-4" /> Billing {[fromHold.code, fromHold.name || "the bill on hold"].filter(Boolean).join(" ")}
          {fromHold.id && (
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={clearBill} title="Back on hold as it was, and start a new bill">
              <Pause className="size-3.5" /> Put back
            </Button>
          )}
        </div>
      )}
      {noShift && (
        <div className="flex items-center gap-2 rounded-xl border-2 border-sky-400 bg-sky-50 p-2 pl-3 text-sm text-sky-950 dark:bg-sky-950/40 dark:text-sky-100">
          <span className="flex-1">{online ? "Open your shift before you bill." : "No shift is open. You can still bill; the bills will be marked for the owner."}</span>
          {online && (
            <Button size="sm" onClick={() => setOpeningShift(true)}>
              Open shift
            </Button>
          )}
        </div>
      )}
      {openingShift && (
        <OpenShiftDialog
          onClose={() => setOpeningShift(false)}
          onOpened={(openedAt) => {
            const next = { ...ctx, shift: ctx.shift && { ...ctx.shift, openedAt } };
            setCtx(next);
            saveContext(shopId, next);
            setOpeningShift(false);
          }}
        />
      )}
      <HoldsBar rows={holds.rows} busy={holdBusy} onResume={(r) => void resume(r)} onAll={() => setHoldsOpen(true)} />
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
                  const out = i.trackStock && i.stock <= 0;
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
                      <span className="line-clamp-2 pr-6 text-sm leading-tight font-semibold md:text-base">
                        {i.measure && <Scale className="mr-1 inline size-3.5 text-amber-600" aria-label="Sold by weight" />}
                        {i.name}
                      </span>
                      {(!menu || i.trackStock) && (
                        <span className={cn("mt-1 text-xs", out ? "text-red-600" : "text-muted-foreground")}>
                          {menu ? "" : (i.variant ?? i.unit)}
                          {i.trackStock ? `${menu ? "" : " · "}${out ? "out of stock" : `${i.stock} left`}` : ""}
                        </span>
                      )}
                      <span className="mt-1 text-sm font-bold text-primary md:text-base">{formatINR(i.price)}</span>
                      {n > 0 && (
                        <span className="absolute top-1.5 right-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">
                          {fmtQty(n)}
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
                      <span className="block truncate text-sm font-medium">
                        {i.measure && <Scale className="mr-1 inline size-3.5 text-amber-600" aria-label="Sold by weight" />}
                        {i.name}
                      </span>
                      <span className={cn("text-xs", out ? "text-red-600" : "text-muted-foreground")}>
                        {i.variant ?? i.unit}
                        {i.trackStock ? ` · ${out ? "out of stock" : `${i.stock} in stock`}` : ""}
                      </span>
                    </span>
                    <span className="text-sm font-bold tabular-nums">{formatINR(i.price)}</span>
                    {n > 0 && <span className="grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">{fmtQty(n)}</span>}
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
      {holding && (lines.length > 0 || tableOrder) && (
        <HoldDialog
          initial={fromHold?.name ?? tableOrder?.hold?.name ?? ""}
          text={tableOrder ? "The table keeps its order, kitchen tickets and seats." : "It waits with a number on every counter until you resume it."}
          onClose={() => setHolding(false)}
          onHold={async (n) => {
            if (tableOrder) await holdTable(n);
            else holdCurrent(n);
            setHolding(false);
          }}
        />
      )}
      {holdsOpen && <HoldsDialog rows={holds.rows} busy={holdBusy} onClose={() => setHoldsOpen(false)} onResume={(r) => void resume(r)} onRemove={(r) => void removeHold(r)} />}
      <Dialog open={cartOpen} onOpenChange={setCartOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto p-4">
          <DialogHeader>
            <DialogTitle>Current bill</DialogTitle>
            <DialogDescription className="sr-only">Items on this bill</DialogDescription>
          </DialogHeader>
          {cart}
        </DialogContent>
      </Dialog>

      <ChargeDialog
        key={`c${dialogKey}`}
        open={charge}
        onOpenChange={setCharge}
        subtotal={subtotal}
        lines={lines}
        controls={controls}
        online={online}
        tableOrder={tableOrder}
        customer={fromHold}
        initialDiscount={discount}
        onComplete={complete}
        upiId={ctx.shop.upiId ?? null}
        payee={ctx.shop.name}
        isOwner={ctx.cashier.isOwner}
        khata={ctx.khata ?? []}
      />
      {weigh && (
        <WeighDialog
          key={`${weigh.item.id}${weigh.key ?? ""}`}
          item={weigh.item}
          initial={weigh.quantity}
          editing={!!weigh.key}
          onClose={() => setWeigh(null)}
          onSave={(q) => (setWeighed(weigh.item, weigh.key, q), setWeigh(null))}
        />
      )}
      <FailedBillsDialog
        bills={failed}
        open={failedOpen && failed.length > 0}
        onOpenChange={setFailedOpen}
        onReopen={reopenFailed}
        onRetry={retryFailed}
        onRemove={removeFailed}
      />
      <CustomItemDialog
        key={`i${dialogKey}`}
        open={custom}
        onOpenChange={setCustom}
        onAdd={(name, price, quantity) =>
          setLines((ls) => [...ls, { key: newClientId(), inventoryId: null, source: null, name, variant: null, unitPrice: price, quantity, trackStock: false, stock: 0 }])
        }
      />
      <ReceiptDialog receipt={receipt} printing={!!receipt && printing === receipt.localRef} printed={!!receipt && printed === receipt.localRef} onClose={() => (setReceipt(null), setTimeout(() => searchRef.current?.focus(), 50))} onPrint={print} onShare={share} />
    </div>
  );
}

function FailedBillsDialog(p: {
  bills: QueuedBill[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onReopen: (b: QueuedBill) => void;
  onRetry: (id: string) => void;
  onRemove: (b: QueuedBill) => void;
}) {
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bills not saved</DialogTitle>
          <DialogDescription>These bills are only on this device and don&apos;t count in your sales yet.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {p.bills.map((b) => (
            <div key={b.clientId} className="space-y-2 rounded-xl border p-3 text-sm">
              <div className="flex justify-between gap-2 font-semibold">
                <span>
                  {new Date(b.billedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}
                  {b.customerName ? ` · ${b.customerName}` : ""}
                </span>
                <span className="tabular-nums">{formatINR(b.total)}</span>
              </div>
              <ul className="text-muted-foreground">
                {b.items.map((i, n) => (
                  <li key={n} className="flex justify-between gap-2">
                    <span className="min-w-0 break-words">
                      {i.name} × {i.quantity}
                    </span>
                    <span className="tabular-nums">{formatINR(i.unitPrice)}</span>
                  </li>
                ))}
              </ul>
              <p className="font-medium text-red-700 dark:text-red-300">{billErrorText(b.error ?? "")}</p>
              {b.tableOrderId && <p className="text-xs text-muted-foreground">This is a table&apos;s bill. To change it, remove it here and bill the table again from Tables.</p>}
              <div className="flex flex-wrap gap-2">
                {!b.tableOrderId && (
                  <Button size="sm" onClick={() => p.onReopen(b)}>
                    <Pencil className="size-4" /> Correct bill
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => p.onRetry(b.clientId)}>
                  Try again
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-600"
                  onClick={() => confirm(`Remove this bill of ${formatINR(b.total)}? It was never saved, so it can't be brought back. The shop owner will see that it was removed.`) && p.onRemove(b)}
                >
                  <Trash2 className="size-4" /> Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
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
  /** Looking at the table's order before checkout. */
  checking: boolean;
  onCustom: () => void;
  onHold: () => void;
  onEditLoose: (l: Line) => void;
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
            <Button size="sm" variant="ghost" onClick={p.onHold} title="Put this bill on hold and serve the next customer">
              <Pause className="size-4" /> Hold
            </Button>
          )}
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
              {l.measure ? (
                <Button size="sm" variant="outline" className="h-7 gap-1 px-2 tabular-nums" onClick={() => p.onEditLoose(l)} aria-label={`Change weight of ${l.name}`}>
                  <Scale className="size-3.5 text-amber-600" /> {fmtQty(l.quantity)} {l.measure}
                  <Pencil className="size-3 text-muted-foreground" />
                </Button>
              ) : (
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
              )}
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
        <Button size="lg" className="h-12 w-full text-base" disabled={!p.lines.length || p.checking} onClick={p.onCharge}>
          {p.checking && <Loader2 className="size-4 animate-spin" />} Checkout · {formatINR(total)}
        </Button>
      </div>
    </Card>
  );
}

function ChargeDialog({
  open,
  onOpenChange,
  subtotal,
  lines,
  controls,
  online,
  tableOrder,
  customer,
  initialDiscount,
  onComplete,
  upiId,
  payee,
  isOwner,
  khata,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  subtotal: number;
  lines: Line[];
  controls: Controls;
  online: boolean;
  tableOrder: TableOrderToBill | null;
  /** From the bill on hold, if it had them. */
  customer: { customerName: string | null; customerPhone: string | null } | null;
  initialDiscount: string;
  onComplete: (p: Completed) => void;
  upiId: string | null;
  payee: string;
  isOwner: boolean;
  khata: KhataCust[];
}) {
  const [cust, setCust] = useState<KhataCust | { id: ""; name: string; phone: string | null; balance: 0; creditLimit: null } | null>(null);
  const [paidNow, setPaidNow] = useState("");
  const [paidMode, setPaidMode] = useState<"CASH" | "UPI">("CASH");
  const [mode, setMode] = useState<Pay>("CASH");
  const [discount, setDiscount] = useState(initialDiscount);
  const [cash, setCash] = useState("");
  const [phone, setPhone] = useState(customer?.customerPhone ?? "");
  const [name, setName] = useState(customer?.customerName ?? "");
  const d = Math.min(rupeesToPaise(discount), subtotal);
  const total = subtotal - d;
  const received = rupeesToPaise(cash);
  const change = received - total;
  // Taking money off: a reason, and the owner's approval when it's more than staff may give.
  const [billId] = useState(newClientId);
  const [reason, setReason] = useState("");
  const [asked, setAsked] = useState<(ApprovalView & { discount: number }) | null>(null);
  const [cantReach, setCantReach] = useState(false);
  const removed = tableOrder ? removedFromOrder(tableOrder.items, lines) : [];
  const lowers = d > 0 || removed.length > 0;
  const needsOwner = controls.on && !isOwner && (removed.length > 0 || overDiscountLimit(subtotal, d, controls.limitBps));
  // An approval is for the discount it was asked for.
  const ask = asked && asked.discount === d ? asked : null;
  const approved = ask?.status === "APPROVED";
  const offline = !online || cantReach;
  const mustAsk = needsOwner && !approved && !offline;
  const reasonMissing = controls.on && lowers && reason.trim().length < 3;
  function close() {
    if (asked?.status === "PENDING") void api(`/shop/billing/approvals/${asked.id}`, { method: "PATCH", body: { action: "withdraw" } }).catch(() => {});
    onOpenChange(false);
  }
  const quick = [...new Set([total, Math.ceil(total / 5000) * 5000, Math.ceil(total / 10000) * 10000, Math.ceil(total / 50000) * 50000])]
    .filter((x) => x >= total)
    .slice(0, 4);

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Collect {formatINR(total)}</DialogTitle>
          <DialogDescription>Choose how the customer is paying.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-5 gap-1.5">
          {PAY.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setMode(p.key)}
              className={cn(
                "rounded-xl border px-1 py-3 text-sm font-bold transition",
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
        {mode === "UPI" &&
          (upiId ? (
            total > 0 && <UpiQr upiId={upiId} payee={payee} amount={total} />
          ) : (
            <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
              {isOwner
                ? "Add your shop's UPI ID in Printer & settings to show a QR here that customers scan to pay this exact amount."
                : "The shop owner can add a UPI ID in Printer & settings to show a pay-by-QR here."}
            </p>
          ))}
        {mode === "CREDIT" && (
          <KhataPicker
            customers={khata}
            picked={cust}
            onPick={setCust}
            total={total}
            paidNow={paidNow}
            setPaidNow={setPaidNow}
            paidMode={paidMode}
            setPaidMode={setPaidMode}
          />
        )}
        <div className="grid grid-cols-2 gap-2">
          <div className={cn("space-y-1", mode === "CREDIT" && "col-span-2")}>
            <Label htmlFor="disc" className="text-xs">
              Discount (₹)
            </Label>
            <Input id="disc" value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="0" />
          </div>
          {mode !== "CREDIT" && (
            <>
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
            </>
          )}
        </div>
        {lowers && (
          <ApprovalBox
            removed={removed}
            tableName={tableOrder?.tableName ?? null}
            required={controls.on}
            needsOwner={needsOwner}
            limitBps={controls.limitBps}
            offline={offline}
            reason={reason}
            setReason={setReason}
            ask={ask}
            request={{ billClientId: billId, tableOrderId: tableOrder?.id ?? null, discount: d, items: lines.map((l) => ({ name: l.name, variant: l.variant, quantity: l.quantity, unitPrice: l.unitPrice })) }}
            onAnswer={(a) => setAsked(a && { ...a, discount: d })}
            onCantReach={() => setCantReach(true)}
          />
        )}
        <Button
          size="lg"
          className="text-base"
          disabled={
            mustAsk ||
            reasonMissing ||
            (mode === "CASH" && received > 0 && change < 0) ||
            (mode === "CREDIT" && (!cust || rupeesToPaise(paidNow) > total || (!!cust.phone && !/^[6-9]\d{9}$/.test(cust.phone))))
          }
          onClick={() =>
            onComplete({
              paymentMode: mode,
              discount: d,
              cashReceived: mode === "CASH" ? received || total : null,
              customerName: name.trim(),
              customerPhone: phone,
              clientId: billId,
              reason: lowers ? reason.trim() : "",
              approvalId: approved ? ask.id : null,
              offline,
              khata:
                mode === "CREDIT" && cust
                  ? { customerId: cust.id || null, name: cust.name.trim(), phone: cust.phone || null, paidNow: Math.min(rupeesToPaise(paidNow), total), paidMode }
                  : null,
            })
          }
        >
          {mode === "CREDIT" ? `Put ${formatINR(total - Math.min(rupeesToPaise(paidNow), total))} on khata` : `Complete bill · ${formatINR(total)}`}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

/** Money coming off a bill: why, and the owner's yes when it's above what staff may give. */
function ApprovalBox({
  removed,
  tableName,
  required,
  needsOwner,
  limitBps,
  offline,
  reason,
  setReason,
  ask,
  request,
  onAnswer,
  onCantReach,
}: {
  removed: RemovedLine[];
  tableName: string | null;
  required: boolean;
  needsOwner: boolean;
  limitBps: number;
  offline: boolean;
  reason: string;
  setReason: (v: string) => void;
  ask: ApprovalView | null;
  request: { billClientId: string; tableOrderId: string | null; discount: number; items: { name: string; variant: string | null; quantity: number; unitPrice: number }[] };
  onAnswer: (a: ApprovalView | null) => void;
  onCantReach: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const pendingId = ask?.status === "PENDING" ? ask.id : null;
  const answer = useRef(onAnswer);
  useEffect(() => {
    answer.current = onAnswer;
  });
  // Waiting at the counter: look for the owner's answer every few seconds.
  useEffect(() => {
    if (!pendingId) return;
    const t = setInterval(() => {
      api<ApprovalView>(`/shop/billing/approvals/${pendingId}`, { timeoutMs: 8_000 })
        .then((a) => a.status !== "PENDING" && answer.current(a))
        .catch(() => {});
    }, 4_000);
    return () => clearInterval(t);
  }, [pendingId]);

  async function send() {
    setBusy(true);
    try {
      onAnswer(await api<ApprovalView>("/shop/billing/approvals", { body: { ...request, reason: reason.trim(), clientRef: newClientId() }, timeoutMs: 15_000 }));
    } catch (e) {
      // The server answered no: say why. No answer at all: let the bill through, marked for the owner.
      if ((e as { status?: number }).status && (e as { status: number }).status < 500) toast.error(errorMessage(e));
      else onCantReach();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
      {removed.length > 0 && (
        <div>
          <p className="font-semibold">
            This bill is below {tableName}&apos;s order by {formatINR(removed.reduce((s, r) => s + r.amount, 0))}
          </p>
          <ul className="text-xs text-muted-foreground">
            {removed.map((r) => (
              <li key={`${r.name}${r.variant}`}>
                {r.name}: ordered {fmtQty(r.ordered)}, on the bill {fmtQty(r.billed)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="why" className="text-xs">
          {removed.length > 0 ? "Why is it lower?" : "Why the discount?"} {required ? "" : "(optional)"}
        </Label>
        <Input id="why" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 200))} placeholder={removed.length > 0 ? "e.g. dish was sent back" : "e.g. regular customer"} disabled={!!pendingId || ask?.status === "APPROVED"} />
      </div>
      {needsOwner &&
        (offline ? (
          <p className="font-medium text-amber-900 dark:text-amber-200">Nobody can be asked without internet. You can complete the bill; it will be marked for the owner to check.</p>
        ) : pendingId ? (
          <p className="flex items-center gap-2 font-medium" role="status">
            <Loader2 className="size-4 shrink-0 animate-spin" /> Waiting for approval. The owner or a manager can answer in Billing → Bill checks.
          </p>
        ) : ask?.status === "APPROVED" ? (
          <p className="font-semibold text-emerald-700 dark:text-emerald-300" role="status">
            Approved by {ask.decidedByName ?? "the owner"}. Complete the bill now.
          </p>
        ) : (
          <>
            <p role="status">
              {ask?.status === "REJECTED"
                ? `${ask.decidedByName ?? "The owner"} declined${ask.decisionNote ? `: ${ask.decisionNote}` : "."}`
                : removed.length > 0
                  ? "This needs approval."
                  : `Above ${limitBps / 100}%, this needs approval.`}
            </p>
            <Button type="button" size="sm" onClick={send} disabled={busy || reason.trim().length < 3}>
              {busy && <Loader2 className="size-4 animate-spin" />} {ask?.status === "REJECTED" ? "Ask again" : "Ask for approval"}
            </Button>
          </>
        ))}
    </div>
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
            if (p > MAX_ITEM_PRICE) return toast.error("The price can't be more than ₹1,00,000. Check the amount");
            if (p * q > MAX_BILL_TOTAL) return toast.error("That amount is too large. Check the price and quantity");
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
  printing,
  printed,
  onClose,
  onPrint,
  onShare,
}: {
  receipt: ReceiptBill | null;
  printing: boolean;
  printed: boolean;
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
                {receipt.number ? `Bill no. ${receipt.number}` : "Saved on this device. It gets a bill number when it syncs."} · {receipt.paymentMode === "CREDIT" ? `Khata · ${receipt.customerName ?? ""}` : receipt.paymentMode}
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
                    {fmtQty(i.quantity)}
                    {i.variant?.startsWith("per ") ? ` ${i.variant.slice(4)}` : " ×"} {i.name}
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
              {receipt.paymentMode === "CREDIT" && (
                <p className="flex justify-between font-semibold text-amber-700">
                  <span>On khata{receipt.paidNow ? ` (paid ${formatINR(Math.min(receipt.paidNow, receipt.total))} now)` : ""}</span>
                  <span>{formatINR(receipt.total - Math.min(receipt.paidNow ?? 0, receipt.total))}</span>
                </p>
              )}
              {receipt.paymentMode === "CASH" && receipt.cashReceived && receipt.cashReceived > receipt.total && (
                <p className="flex justify-between font-semibold text-emerald-700">
                  <span>Change</span>
                  <span>{formatINR(receipt.cashReceived - receipt.total)}</span>
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" disabled={printing} onClick={() => onPrint(receipt)}>
                {printing ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />} {printing ? "Printing…" : printed ? "Print duplicate" : "Print bill"}
              </Button>
              <Button variant="outline" onClick={() => onShare(receipt)}>
                <Share2 className="size-4" /> Share on WhatsApp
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

/** QR for the exact amount: the customer scans it with any UPI app. Works offline (drawn on the device). */
function KhataPicker({
  customers,
  picked,
  onPick,
  total,
  paidNow,
  setPaidNow,
  paidMode,
  setPaidMode,
}: {
  customers: KhataCust[];
  picked: { id: string; name: string; phone: string | null; balance: number; creditLimit: number | null } | null;
  onPick: (c: { id: ""; name: string; phone: string | null; balance: 0; creditLimit: null } | KhataCust | null) => void;
  total: number;
  paidNow: string;
  setPaidNow: (v: string) => void;
  paidMode: "CASH" | "UPI";
  setPaidMode: (m: "CASH" | "UPI") => void;
}) {
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [newPhone, setNewPhone] = useState("");
  const term = q.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const matches = term
    ? customers.filter((c) => c.name.toLowerCase().includes(term) || (digits.length >= 3 && (c.phone ?? "").includes(digits))).slice(0, 6)
    : customers.slice(0, 6);
  const paid = Math.min(rupeesToPaise(paidNow), total);
  const owedNow = total - paid;

  if (picked) {
    const after = picked.balance + owedNow;
    const over = picked.creditLimit != null && after > picked.creditLimit;
    return (
      <div className="space-y-2 rounded-xl border bg-muted/40 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-bold">{picked.name}</p>
            <p className="text-xs text-muted-foreground">
              {picked.phone ?? "No mobile"}
              {picked.id ? ` · owes ${formatINR(picked.balance)}` : " · new customer"}
            </p>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={() => onPick(null)}>
            Change
          </Button>
        </div>
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="paidnow" className="text-xs">
              Paid now (₹, optional)
            </Label>
            <Input id="paidnow" value={paidNow} onChange={(e) => setPaidNow(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="0" />
          </div>
          <div className="flex gap-1">
            {(["CASH", "UPI"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPaidMode(m)}
                className={cn("h-9 rounded-lg border px-3 text-xs font-bold", paidMode === m ? "border-primary bg-primary text-primary-foreground" : "bg-card")}
              >
                {m === "CASH" ? "Cash" : "UPI"}
              </button>
            ))}
          </div>
        </div>
        {rupeesToPaise(paidNow) > total && <p className="text-xs font-semibold text-red-600">Paid now can&apos;t be more than the bill.</p>}
        <p className="flex justify-between border-t pt-2 text-sm">
          <span>Khata after this bill</span>
          <span className="font-bold tabular-nums">{formatINR(after)}</span>
        </p>
        {over && (
          <p className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            Above this customer&apos;s limit of {formatINR(picked.creditLimit!)}.
          </p>
        )}
      </div>
    );
  }

  if (adding) {
    const ok = q.trim().length >= 2 && (newPhone === "" || /^[6-9]\d{9}$/.test(newPhone));
    const dup = newPhone && customers.find((c) => c.phone === newPhone);
    return (
      <div className="space-y-2 rounded-xl border bg-muted/40 p-3">
        <p className="text-sm font-bold">New khata customer</p>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name" maxLength={60} aria-label="Customer name" autoFocus />
        <Input
          value={newPhone}
          onChange={(e) => setNewPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
          inputMode="numeric"
          placeholder="Mobile (for reminders)"
          aria-label="Customer mobile"
        />
        {dup && <p className="text-xs font-semibold text-amber-700">{dup.name} already has this mobile. Their khata will be used.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!ok}
            onClick={() => onPick(dup ? dup : { id: "", name: q.trim(), phone: newPhone || null, balance: 0, creditLimit: null })}
          >
            Use this customer
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border bg-muted/40 p-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search khata customer by name or mobile" className="pl-9" aria-label="Search khata customer" />
      </div>
      <div className="max-h-48 divide-y overflow-y-auto rounded-lg border bg-card">
        {matches.map((c) => (
          <button key={c.id || c.name} type="button" onClick={() => onPick(c)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{c.name}</span>
              <span className="block text-xs text-muted-foreground">{c.phone ?? "No mobile"}</span>
            </span>
            <span className={cn("text-sm font-bold tabular-nums", c.balance > 0 ? "text-red-600" : "text-emerald-700")}>{formatINR(c.balance)}</span>
          </button>
        ))}
        {matches.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">{customers.length ? "No one matches." : "No khata customers yet."}</p>}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => {
          if (/^\d{10}$/.test(digits) && digits === term) {
            setNewPhone(digits);
            setQ("");
          }
          setAdding(true);
        }}
      >
        <UserPlus className="size-4" /> New customer{term && !/^\d+$/.test(term) ? `: ${q.trim()}` : ""}
      </Button>
    </div>
  );
}

function UpiQr({ upiId, payee, amount }: { upiId: string; payee: string; amount: number }) {
  const [svg, setSvg] = useState<string | null>(null);
  const link = upiPayLink({ upiId, payee, amountPaise: amount });
  useEffect(() => {
    let live = true;
    QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M" })
      .then((s) => live && setSvg(s))
      .catch(() => live && setSvg(null));
    return () => {
      live = false;
    };
  }, [link]);
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border bg-white p-3 text-center text-slate-900">
      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Scan with any UPI app</p>
      {svg ? (
        <div className="size-52 [&>svg]:size-full" role="img" aria-label={`UPI QR to pay ${formatINR(amount)}`} dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="grid size-52 place-items-center">
          <Loader2 className="size-6 animate-spin text-slate-400" />
        </div>
      )}
      <p className="text-2xl font-black tabular-nums">{formatINR(amount)}</p>
      <p className="text-xs text-slate-500">
        To <b>{payee}</b> · {upiId}
      </p>
      <p className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900">Check the money has arrived in your UPI app before completing the bill.</p>
    </div>
  );
}

const QUICK_WEIGHTS: Record<Measure, number[]> = { kg: [0.25, 0.5, 1, 2], g: [100, 250, 500, 1000], l: [0.5, 1, 2, 5], ml: [100, 250, 500, 1000] };

/** How much of a loose item: by weight/volume, or "₹50 worth" (works out the quantity). */
function WeighDialog({
  item,
  initial,
  editing,
  onClose,
  onSave,
}: {
  item: Item;
  initial: number;
  editing: boolean;
  onClose: () => void;
  onSave: (quantity: number) => void;
}) {
  const unit = item.measure as Measure;
  const whole = unit === "g" || unit === "ml";
  const [qty, setQty] = useState(initial > 0 ? fmtQty(initial) : "");
  const [amount, setAmount] = useState("");
  const round = (q: number) => (whole ? Math.round(q) : Math.round(q * 1000) / 1000);
  const quantity = round(Number(qty) || 0);
  const line = Math.round(item.price * quantity);
  const over = item.trackStock && quantity > item.stock;

  function byAmount(v: string) {
    setAmount(v);
    const paise = rupeesToPaise(v);
    // Round down, so "₹50 worth" never comes to more than ₹50.
    if (paise > 0 && item.price > 0) setQty(fmtQty(whole ? Math.floor(paise / item.price) : Math.floor((paise / item.price) * 1000) / 1000));
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scale className="size-5 text-amber-600" /> {item.name}
          </DialogTitle>
          <DialogDescription>
            {formatINR(item.price)} per {unit}
            {item.trackStock ? ` · ${fmtQty(item.stock)} ${unit} in stock` : ""}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (quantity <= 0 && !editing) return toast.error(`Enter how many ${unit}`);
            onSave(quantity);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="wq">Quantity ({unit})</Label>
            <Input
              id="wq"
              value={qty}
              onChange={(e) => (setQty(e.target.value.replace(/[^\d.]/g, "")), setAmount(""))}
              inputMode="decimal"
              placeholder={whole ? "e.g. 250" : "e.g. 0.750"}
              className="h-12 text-center text-2xl font-bold tabular-nums"
              autoFocus
            />
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {QUICK_WEIGHTS[unit].map((w) => (
              <Button key={w} type="button" variant="outline" size="sm" onClick={() => (setQty(String(w)), setAmount(""))}>
                {unit === "kg" && w < 1 ? `${w * 1000} g` : unit === "l" && w < 1 ? `${w * 1000} ml` : `${w} ${unit}`}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="wa" className="shrink-0 text-xs text-muted-foreground">
              Or worth ₹
            </Label>
            <Input id="wa" value={amount} onChange={(e) => byAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="e.g. 50" />
          </div>
          <p className="flex items-baseline justify-between rounded-lg bg-muted p-3">
            <span className="text-sm text-muted-foreground">
              {fmtQty(quantity)} {unit} × {formatINR(item.price)}
            </span>
            <span className="text-xl font-bold tabular-nums">{formatINR(line)}</span>
          </p>
          {over && <p className="text-xs font-medium text-amber-700">More than the {fmtQty(item.stock)} {unit} in stock.</p>}
          <div className="grid grid-cols-2 gap-2">
            {editing ? (
              <Button type="button" variant="outline" onClick={() => onSave(0)}>
                <Trash2 className="size-4" /> Remove
              </Button>
            ) : (
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button type="submit">{editing ? "Update" : "Add to bill"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
