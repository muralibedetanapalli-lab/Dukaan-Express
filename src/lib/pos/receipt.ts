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
};

type Line = { text: string; align?: "left" | "center" | "right"; bold?: boolean; big?: boolean };

const rs = (paise: number) => (paise / 100).toFixed(2);
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));
// Thermal printer fonts can't print ₹ or most non-ASCII characters.
const ascii = (s: string) =>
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
  L.push({ text: ascii(shop.name), align: "center", bold: true, big: true });
  for (const l of wrap(ascii(shop.address), width)) L.push({ text: l, align: "center" });
  if (shop.phone) L.push({ text: `Ph: ${shop.phone}`, align: "center" });
  // A shop billing without GST prints a Bill of Supply: no GSTIN, and says no GST is charged.
  if (shop.gstin && !shop.nonGst) L.push({ text: `GSTIN: ${shop.gstin}`, align: "center" });
  L.push({ text: rule });
  if (shop.nonGst) L.push({ text: "BILL OF SUPPLY", align: "center", bold: true });
  if (b.token) L.push({ text: `TOKEN ${b.token}`, align: "center", bold: true, big: true });
  L.push({ text: pair(b.number ? `Bill No: ${b.number}` : `Ref: ${b.localRef}`, ascii(when), width) });
  L.push({ text: pair(`Cashier: ${ascii(b.cashierName)}`.slice(0, width), "", width).trimEnd() });
  if (b.customerName || b.customerPhone) L.push({ text: `Customer: ${ascii([b.customerName, b.customerPhone].filter(Boolean).join(" "))}`.slice(0, width) });
  L.push({ text: rule });
  L.push({ text: pair("Item", "Amount", width), bold: true });
  for (const i of b.items) {
    const name = ascii(i.variant ? `${i.name} (${i.variant})` : i.name);
    for (const l of wrap(name, width)) L.push({ text: l });
    L.push({ text: pair(`  ${qty(i.quantity)} x ${rs(i.unitPrice)}`, rs(Math.round(i.quantity * i.unitPrice)), width) });
  }
  L.push({ text: rule });
  if (b.discount) {
    L.push({ text: pair("Subtotal", rs(b.subtotal), width) });
    L.push({ text: pair("Discount", `-${rs(b.discount)}`, width) });
  }
  L.push({ text: pair("TOTAL", `Rs.${rs(b.total)}`, width), bold: true, big: width >= 40 });
  L.push({ text: pair("Paid by", b.paymentMode, width) });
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

/** ESC/POS bytes for a thermal printer. */
export function receiptEscPos(lines: Line[]) {
  const out: number[] = [0x1b, 0x40]; // initialise
  const enc = (s: string) => {
    for (const ch of s) out.push(ch.charCodeAt(0) & 0x7f);
  };
  for (const l of lines) {
    out.push(0x1b, 0x61, l.align === "center" ? 1 : l.align === "right" ? 2 : 0);
    out.push(0x1b, 0x45, l.bold ? 1 : 0);
    out.push(0x1d, 0x21, l.big ? 0x11 : 0x00);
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

/** Print in the browser (desktop / no Bluetooth printer), sized for a receipt roll. */
export function printReceiptInBrowser(lines: Line[], widthMm = 58) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bill</title><style>
@page{size:${widthMm}mm auto;margin:2mm}body{margin:0;font:12px/1.35 ui-monospace,Consolas,monospace;width:${widthMm - 4}mm;color:#000}
p{margin:0;white-space:pre-wrap}.c{text-align:center}.r{text-align:right}.b{font-weight:700}.g{font-size:16px}
</style></head><body>${lines
    .map(
      (l) =>
        `<p class="${[l.align === "center" ? "c" : l.align === "right" ? "r" : "", l.bold ? "b" : "", l.big ? "g" : ""].join(" ")}">${escapeHtml(l.text) || "&nbsp;"}</p>`,
    )
    .join("")}</body></html>`;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 2000);
  }, 150);
}
