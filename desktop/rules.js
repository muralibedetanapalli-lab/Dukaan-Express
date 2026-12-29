"use strict";
/** Pure rules (no Electron), so they can be tested with plain node. */

/** The live site. DUKAAN_URL points a development copy (npm start) at another server; installed copies ignore it. */
const LIVE = "https://partner.thedukaanexpress.com";

const parse = (url) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};
const isSite = (url, site) => parse(url)?.origin === new URL(site).origin;
const isPayment = (url) => {
  const u = parse(url);
  return !!u && u.protocol === "https:" && (u.hostname === "cashfree.com" || u.hostname.endsWith(".cashfree.com"));
};

/**
 * Where a page may go: "stay" in the window, "outside" in the PC's own browser or mail app, or "block".
 * From our pages: only our site and Cashfree. Once on a payment page, banks may take over the window; those pages get no printer access.
 */
function whereTo(url, from, site) {
  const u = parse(url);
  if (!u) return "block";
  if (isSite(url, site) || isPayment(url)) return "stay";
  if (u.protocol === "https:" && from && !isSite(from, site) && parse(from)?.protocol === "https:") return "stay";
  return ["https:", "http:", "mailto:", "tel:"].includes(u.protocol) ? "outside" : "block";
}

/** "win:<Windows printer name>", "lan:<ip>" or "bt:COM5" → what to print to. Anything else is refused. */
function parseAddress(address) {
  const a = String(address ?? "");
  if (a.startsWith("win:") && a.length > 4 && a.length < 260) return { kind: "win", name: a.slice(4) };
  const lan = /^lan:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (lan && lan.slice(1).every((n) => Number(n) <= 255)) return { kind: "lan", host: a.slice(4), port: 9100 };
  const bt = /^bt:(COM\d{1,3})$/.exec(a);
  if (bt) return { kind: "bt", port: bt[1] };
  return null;
}

/** Paired Bluetooth serial ports from `reg query ...\BTHENUM /s /v PortName`: [{ mac, port }]. Incoming ports (no device) are left out. */
function bluetoothPorts(text) {
  const out = [];
  let mac = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^HKEY/i.test(line)) mac = /&([0-9A-F]{12})_C?[0-9A-F]+\\Device Parameters/i.exec(line)?.[1]?.toLowerCase() ?? null;
    const port = /PortName\s+REG_SZ\s+(COM\d+)/i.exec(line)?.[1];
    if (port && mac && !/^0+$/.test(mac)) out.push({ mac, port });
  }
  return out;
}

/** Device names from `reg query ...\BTHPORT\Parameters\Devices /s /v Name`: { mac: name }. */
function bluetoothNames(text) {
  const out = {};
  let mac = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^HKEY/i.test(line)) mac = /\\Devices\\([0-9a-f]{12})/i.exec(line)?.[1]?.toLowerCase() ?? null;
    const hex = /Name\s+REG_BINARY\s+([0-9A-F]+)/i.exec(line)?.[1];
    if (hex && mac) out[mac] = Buffer.from(hex, "hex").toString("utf8").replace(/\0+$/, "");
  }
  return out;
}

module.exports = { LIVE, isSite, isPayment, whereTo, parseAddress, bluetoothPorts, bluetoothNames };
