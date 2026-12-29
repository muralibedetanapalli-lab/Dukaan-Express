/**
 * Bill receipts for counter billing: one layout, rendered as plain text lines and turned into
 * ESC/POS bytes for Bluetooth thermal printers (58 mm = 32 columns, 80 mm = 48 columns) or HTML for a browser print.
 */

export type ReceiptShop = { name: string; address: string; phone: string; gstin: string | null; footer: string | null; nonGst?: boolean };
export type ReceiptBill = {
  number: number | null; // null while it waits to sync
  localRef: string;
  token: number | null;
  billedAt: string; // ISO
  cashierName: string;
  items: { name: string; variant?: string | null; quantity: number; unitPrice: number }[];
  subtotal: number;
  discount: number;
  total: number;
  paymentMode: string;
  cashReceived: number | null;
  customerName?: string | null;
  customerPhone?: string | null;
  /** Khata bills: what the customer paid at the counter (the rest is on their khata). */
  paidNow?: number | null;
  /** Printed again from the bill list. */
  copy?: boolean;
  cancelled?: boolean;
  /** Given back since. */
  refunded?: number;
};

export type Line = { text: string; align?: "left" | "center" | "right"; bold?: boolean; /** Double width and height: only half as many letters fit. */ big?: boolean; /** Double height, normal width. */ tall?: boolean };

const rs = (paise: number) => (paise / 100).toFixed(2);
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));
// Thermal printer fonts can't print ₹ or most non-ASCII characters.
export const ascii = (s: string) =>
  s
    .replace(/₹/g, "Rs.")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "");

function pair(left: string, right: string, width: number) {
  const space = width - right.length;
  const l = left.length > space - 1 ? left.slice(0, space - 1) : left;
  return l + " ".repeat(Math.max(1, space - l.length)) + right;
}

function wrap(text: string, width: number) {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > width) {
      if (line) out.push(line);
      line = w.length > width ? w.slice(0, width) : w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}

export function receiptLines(shop: ReceiptShop, b: ReceiptBill, width = 32): Line[] {
  const rule = "-".repeat(width);
  const when = new Date(b.billedAt).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
  const L: Line[] = [];
  for (const l of wrap(ascii(shop.name), Math.floor(width / 2))) L.push({ text: l, align: "center", bold: true, big: true });
  for (const l of wrap(ascii(shop.address), width)) L.push({ text: l, align: "center" });
  if (shop.phone) L.push({ text: `Ph: ${shop.phone}`, align: "center" });
  // A shop billing without GST prints a Bill of Supply: no GSTIN, and says no GST is charged.
  if (shop.gstin && !shop.nonGst) L.push({ text: `GSTIN: ${shop.gstin}`, align: "center" });
  L.push({ text: rule });
  if (b.cancelled) L.push({ text: "CANCELLED", align: "center", bold: true, big: true });
  else if (b.copy) L.push({ text: "DUPLICATE COPY", align: "center", bold: true });
  if (shop.nonGst) L.push({ text: "BILL OF SUPPLY", align: "center", bold: true });
  if (b.token) L.push({ text: `TOKEN ${b.token}`, align: "center", bold: true, big: true });
  L.push({ text: pair(b.number ? `Bill No: ${b.number}` : `Ref: ${b.localRef}`, ascii(when), width) });
  L.push({ text: pair(`Cashier: ${ascii(b.cashierName)}`.slice(0, width), "", width).trimEnd() });
  if (b.customerName || b.customerPhone) L.push({ text: `Customer: ${ascii([b.customerName, b.customerPhone].filter(Boolean).join(" "))}`.slice(0, width) });
  L.push({ text: rule });
  L.push({ text: pair("Item", "Amount", width), bold: true });
  for (const i of b.items) {
    // Inventory items carry their unit as "per kg" / "per pcs": print "0.75 kg x 40.00" rather than "Tomato (per kg)".
    const per = i.variant?.match(/^per (\S+)$/)?.[1];
    const name = ascii(i.variant && !per ? `${i.name} (${i.variant})` : i.name);
    for (const l of wrap(name, width)) L.push({ text: l });
    L.push({ text: pair(`  ${qty(i.quantity)}${per ? ` ${ascii(per)}` : ""} x ${rs(i.unitPrice)}`, rs(Math.round(i.quantity * i.unitPrice)), width) });
  }
  L.push({ text: rule });
  if (b.discount) {
    L.push({ text: pair("Subtotal", rs(b.subtotal), width) });
    L.push({ text: pair("Discount", `-${rs(b.discount)}`, width) });
  }
  L.push({ text: pair("TOTAL", `Rs.${rs(b.total)}`, width), bold: true, tall: width >= 40 });
  if (b.refunded) {
    L.push({ text: pair("Refunded", `-${rs(b.refunded)}`, width) });
    L.push({ text: pair("Net", rs(b.total - b.refunded), width), bold: true });
  }
  if (b.paymentMode === "CREDIT") {
    const paid = Math.min(b.paidNow ?? 0, b.total);
    if (paid > 0) L.push({ text: pair("Paid now", rs(paid), width) });
    L.push({ text: pair("On khata", rs(b.total - paid), width), bold: true });
  } else L.push({ text: pair("Paid by", b.paymentMode, width) });
  if (b.paymentMode === "CASH" && b.cashReceived && b.cashReceived > b.total) {
    L.push({ text: pair("Cash received", rs(b.cashReceived), width) });
    L.push({ text: pair("Change", rs(b.cashReceived - b.total), width) });
  }
  if (shop.nonGst) L.push({ text: "No GST charged", align: "center" });
  L.push({ text: rule });
  for (const l of wrap(ascii(shop.footer || "Thank you! Visit again."), width)) L.push({ text: l, align: "center" });
  L.push({ text: "Powered by Dukaan Express", align: "center" });
  return L;
}

/** ESC/POS bytes for a thermal printer. `logo` (from logoEscPos) is printed centred above the text. */
export function receiptEscPos(lines: Line[], logo?: Uint8Array | null) {
  const out: number[] = [0x1b, 0x40]; // initialise
  if (logo?.length) {
    out.push(0x1b, 0x61, 1);
    for (const b of logo) out.push(b);
    out.push(0x0a);
  }
  const enc = (s: string) => {
    for (const ch of s) out.push(ch.charCodeAt(0) & 0x7f);
  };
  for (const l of lines) {
    out.push(0x1b, 0x61, l.align === "center" ? 1 : l.align === "right" ? 2 : 0);
    out.push(0x1b, 0x45, l.bold ? 1 : 0);
    out.push(0x1d, 0x21, l.big ? 0x11 : l.tall ? 0x01 : 0x00);
    enc(l.text);
    out.push(0x0a);
  }
  out.push(0x1b, 0x61, 0, 0x1d, 0x21, 0, 0x1b, 0x45, 0);
  out.push(0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00); // feed and cut (printers without a cutter ignore it)
  return new Uint8Array(out);
}

export function toBase64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** A receipt as plain text, e.g. to share on WhatsApp. */
export function receiptText(lines: Line[]) {
  return lines.map((l) => l.text).join("\n");
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Print in the browser (desktop / no Bluetooth printer), sized for a receipt roll. `columns` letters fit on a line:
 * receipt printers can only print on 48 mm of 58 mm paper and 72 mm of 80 mm paper, and each PC has its own font.
 */
export function printReceiptInBrowser(lines: Line[], widthMm = 58, logoUrl?: string | null, columns = widthMm === 80 ? 48 : 32) {
  const textMm = widthMm === 80 ? 70 : 48;
  const logo = logoUrl && /^(https:\/\/|\/)/.test(logoUrl) ? `<p class="c"><img src="${escapeHtml(logoUrl)}" alt=""></p>` : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bill</title><style>
@page{size:${widthMm}mm auto;margin:2mm}body{margin:0;font:9px/1.35 ui-monospace,Consolas,monospace;width:${textMm}mm;color:#000}
p{margin:0;white-space:pre-wrap}.c{text-align:center}.r{text-align:right}.b{font-weight:700}.g{font-size:1.4em}.t{font-size:1em;line-height:1.8}
img{max-width:60%;max-height:22mm;object-fit:contain;filter:grayscale(1);margin-bottom:1mm}
</style></head><body>${logo}${lines
    .map(
      (l) =>
        `<p class="${[l.align === "center" ? "c" : l.align === "right" ? "r" : "", l.bold ? "b" : "", l.big ? "g" : l.tall ? "t" : ""].join(" ")}">${escapeHtml(l.text) || "&nbsp;"}</p>`,
    )
    .join("")}</body></html>`;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  // Size the letters so a full line just fits.
  const probe = doc.createElement("span");
  probe.style.cssText = "position:absolute;white-space:pre;font-size:100px;font-weight:700";
  probe.textContent = "0".repeat(columns);
  doc.body.appendChild(probe);
  const wide = probe.getBoundingClientRect().width;
  probe.remove();
  if (wide > 0) doc.body.style.fontSize = `${Math.floor((((textMm / 25.4) * 96 * 100) / wide) * 0.985 * 100) / 100}px`;
  // Wait for the logo (if any) so it makes it onto the paper; don't wait forever.
  const img = doc.querySelector("img");
  let printed = false;
  const go = () => {
    if (printed) return;
    printed = true;
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 2000);
  };
  if (img && !img.complete) {
    img.onload = img.onerror = () => setTimeout(go, 50);
    setTimeout(go, 2500);
  } else setTimeout(go, 150);
}

// ───────────────────────── Logo for thermal printers ─────────────────────────

const LOGO_KEY = "dx_logo_raster";

/**
 * The shop logo as an ESC/POS raster image (GS v 0), black and white, at most `maxDots` wide
 * (58 mm paper ≈ 384 dots, 80 mm ≈ 576). Kept on the device so bills still print it offline.
 * Returns null when there's no logo or it can't be loaded; the bill then prints without it.
 */
export async function logoEscPos(url: string | null | undefined, paperMm: 58 | 80): Promise<Uint8Array | null> {
  if (!url || typeof document === "undefined") return null;
  const maxW = paperMm === 80 ? 320 : 240;
  const maxH = 120;
  const cacheKey = `${url}|${maxW}`;
  try {
    const cached = JSON.parse(localStorage.getItem(LOGO_KEY) ?? "null") as { key: string; b64: string } | null;
    if (cached?.key === cacheKey) return Uint8Array.from(atob(cached.b64), (c) => c.charCodeAt(0));
  } catch {
    /* ignore */
  }
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => resolve(i);
    i.onerror = () => resolve(null);
    i.src = url;
    setTimeout(() => resolve(null), 8000);
  });
  if (!img || !img.naturalWidth) return null;
  const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
  const w = Math.max(8, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  let px: Uint8ClampedArray;
  try {
    px = g.getImageData(0, 0, w, h).data;
  } catch {
    return null; // the image host didn't allow reading the pixels
  }
  const bytes = rasterBytes(px, w, h);
  try {
    localStorage.setItem(LOGO_KEY, JSON.stringify({ key: cacheKey, b64: toBase64(bytes) }));
  } catch {
    /* full */
  }
  return bytes;
}

/** GS v 0 raster from RGBA pixels: dark pixels print black. */
export function rasterBytes(px: Uint8ClampedArray | number[], w: number, h: number) {
  const rowBytes = Math.ceil(w / 8);
  const out = new Uint8Array(8 + rowBytes * h);
  out.set([0x1d, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, h & 0xff, h >> 8]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      if (lum < 140) out[8 + y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}
