"use client";

/**
 * Bluetooth thermal printer, through the Partner app's native "DukaanPrinter" plugin
 * (mobile/shop/android/.../DukaanPrinterPlugin.java). The printer must be paired in Android's Bluetooth settings first.
 * In a normal browser there is no Bluetooth: bills print through the browser's print dialog instead.
 */

export type PrinterDevice = { name: string; address: string };
export type PrinterSettings = { address: string | null; name: string | null; width: 58 | 80; autoPrint: boolean };

type Plugin = {
  listPaired: () => Promise<{ devices: PrinterDevice[] }>;
  print: (o: { address: string; data: string }) => Promise<void>;
};

function plugin(): Plugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return (cap.Plugins?.DukaanPrinter as Plugin | undefined) ?? null;
}

/** True inside a Partner app version that can print over Bluetooth. */
export const canUseBluetooth = () => !!plugin();

/** True inside any version of the Dukaan Partner app (older versions, before 1.0.3, have no Bluetooth printing). */
export const inPartnerApp = () => typeof navigator !== "undefined" && /DukaanApp\/[^ ]* \(shop;/.test(navigator.userAgent);

const KEY = "dx_printer";
export function loadPrinter(): PrinterSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v === "object") return { address: v.address ?? null, name: v.name ?? null, width: v.width === 80 ? 80 : 58, autoPrint: !!v.autoPrint };
  } catch {
    /* private mode / corrupted */
  }
  return { address: null, name: null, width: 58, autoPrint: false };
}
export function savePrinter(s: PrinterSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

export async function pairedPrinters() {
  const p = plugin();
  if (!p) throw new Error("Bluetooth printing needs the latest Dukaan Partner app");
  return (await p.listPaired()).devices;
}

export async function printBytes(address: string, base64: string) {
  const p = plugin();
  if (!p) throw new Error("Bluetooth printing needs the latest Dukaan Partner app");
  await p.print({ address, data: base64 });
}
