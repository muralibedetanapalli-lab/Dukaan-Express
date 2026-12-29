"use client";

/**
 * Printing straight to a receipt printer, without the print window:
 * - Android: Bluetooth, through the Partner app's native "DukaanPrinter" plugin (mobile/shop/android/.../DukaanPrinterPlugin.java).
 *   The printer must be paired in Android's Bluetooth settings first.
 * - Windows: USB, network or Bluetooth, through the PC app (desktop/preload.js).
 * In a normal browser neither exists: bills print through the browser's print dialog instead.
 */

export type PrinterDevice = { name: string; address: string; kind?: string };
export type KitchenPrinter = { address: string; name: string; auto: boolean };
export type PrinterSettings = {
  address: string | null;
  name: string | null;
  width: 58 | 80;
  /** Bills print by themselves once completed. On unless switched off. */
  autoPrint: boolean;
  /** PC app: open the cash drawer plugged into the bill printer after a cash bill. */
  drawer: boolean;
  /** PC app: where kitchen tickets print. `auto`: as soon as they're sent from this PC. */
  kitchen: KitchenPrinter | null;
};
export const NO_PRINTER: PrinterSettings = { address: null, name: null, width: 58, autoPrint: true, drawer: false, kitchen: null };

export type DesktopOptions = { startWithPc: boolean; fullScreen: boolean };
type Desktop = {
  listPrinters: () => Promise<PrinterDevice[]>;
  print: (o: { address: string; data: string }) => Promise<void>;
  getOptions: () => Promise<DesktopOptions>;
  setOptions: (o: Partial<DesktopOptions>) => Promise<DesktopOptions>;
};
/** The Dukaan Partner PC app around this page, if any. */
export const desktopApp = () => (typeof window === "undefined" ? null : ((window as unknown as { DukaanDesktop?: Desktop }).DukaanDesktop ?? null));

type Plugin = {
  listPaired: () => Promise<{ devices: PrinterDevice[] }>;
  print: (o: { address: string; data: string }) => Promise<void>;
};

function plugin(): Plugin | null {
  if (typeof window === "undefined") return null;
  const pc = desktopApp();
  if (pc) return { listPaired: async () => ({ devices: await pc.listPrinters() }), print: (o) => pc.print(o) };
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return (cap.Plugins?.DukaanPrinter as Plugin | undefined) ?? null;
}

/** True inside the PC app, or a Partner app version that can print over Bluetooth. */
export const canPrintDirect = () => !!plugin();

/** True inside any version of the Dukaan Partner app (older versions, before 1.0.3, have no Bluetooth printing). */
export const inPartnerApp = () => typeof navigator !== "undefined" && /DukaanApp\/[^ ]* \(shop;/.test(navigator.userAgent);

const KEY = "dx_printer";
export function loadPrinter(): PrinterSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v === "object") return {
        address: v.address ?? null,
        name: v.name ?? null,
        width: v.width === 80 ? 80 : 58,
        // Saved before bills printed by themselves (no `v`): off was only the starting value then, not a choice.
        autoPrint: v.v === 2 ? !!v.autoPrint : true,
        drawer: !!v.drawer,
        kitchen: v.kitchen?.address ? { address: v.kitchen.address, name: v.kitchen.name ?? "", auto: !!v.kitchen.auto } : null,
      };
  } catch {
    /* private mode / corrupted */
  }
  return NO_PRINTER;
}
export function savePrinter(s: PrinterSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, v: 2 }));
  } catch {
    /* ignore */
  }
}

export async function pairedPrinters() {
  const p = plugin();
  if (!p) throw new Error("Direct printing needs the latest Dukaan Partner app");
  return (await p.listPaired()).devices;
}

export async function printBytes(address: string, base64: string) {
  const p = plugin();
  if (!p) throw new Error("Direct printing needs the latest Dukaan Partner app");
  await p.print({ address, data: base64 });
}

/** ESC p: the pulse that opens a cash drawer plugged into the printer (both drawer pins). */
const DRAWER = btoa(String.fromCharCode(0x1b, 0x70, 0, 25, 250, 0x1b, 0x70, 1, 25, 250));
export const openDrawer = (address: string) => printBytes(address, DRAWER);
