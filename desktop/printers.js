"use strict";
/** Sends ready-made ESC/POS bytes to a receipt printer: a Windows (USB) printer, a network printer, or a paired Bluetooth one. */
const net = require("node:net");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { parseAddress, bluetoothPorts, bluetoothNames } = require("./rules");

const WAIT = 12000;
const within = (p, ms, message) => {
  let t;
  return Promise.race([p, new Promise((_, no) => (t = setTimeout(() => no(new Error(message)), ms)))]).finally(() => clearTimeout(t));
};

// ───────────── Windows printers (USB and anything else installed in Windows) ─────────────
let api = null;
function spooler() {
  if (api) return api;
  const koffi = require("koffi");
  const lib = koffi.load("winspool.drv");
  const kernel = koffi.load("kernel32.dll");
  koffi.struct("DOC_INFO_1W", { pDocName: "str16", pOutputFile: "str16", pDatatype: "str16" });
  const INFO5 = koffi.struct("PRINTER_INFO_5W", {
    pPrinterName: "str16",
    pPortName: "str16",
    Attributes: "uint32",
    DeviceNotSelectedTimeout: "uint32",
    TransmissionRetryTimeout: "uint32",
  });
  api = {
    koffi,
    INFO5,
    open: lib.func("int __stdcall OpenPrinterW(str16 name, _Out_ void **h, void *defaults)"),
    close: lib.func("int __stdcall ClosePrinter(void *h)"),
    get: lib.func("int __stdcall GetPrinterW(void *h, uint32 level, void *buf, uint32 size, _Out_ uint32 *needed)"),
    startDoc: lib.func("uint32 __stdcall StartDocPrinterW(void *h, uint32 level, DOC_INFO_1W *info)"),
    startPage: lib.func("int __stdcall StartPagePrinter(void *h)"),
    write: lib.func("int __stdcall WritePrinter(void *h, void *buf, uint32 size, _Out_ uint32 *written)"),
    endPage: lib.func("int __stdcall EndPagePrinter(void *h)"),
    endDoc: lib.func("int __stdcall EndDocPrinter(void *h)"),
    abort: lib.func("int __stdcall AbortPrinter(void *h)"),
    lastError: kernel.func("uint32 __stdcall GetLastError()"),
  };
  return api;
}
const WORK_OFFLINE = 0x400;

/** `toFile` (tests only) makes Windows write the job to a file instead of the printer. */
function printWindows(name, bytes, toFile = null) {
  const w = spooler();
  const out = [null];
  if (!w.open(name, out, null)) throw new Error("This printer isn't on this PC any more. Choose it again in Printer & settings.");
  const h = out[0];
  try {
    const need = [0];
    w.get(h, 5, null, 0, need);
    if (need[0]) {
      const buf = Buffer.alloc(need[0]);
      if (w.get(h, 5, buf, buf.length, need) && !toFile && w.koffi.decode(buf, w.INFO5).Attributes & WORK_OFFLINE)
        throw new Error("The printer is off or unplugged. Check its power and cable.");
    }
    const fail = (step) => new Error(`Windows couldn't print (${step}, error ${w.lastError()})`);
    if (!w.startDoc(h, 1, { pDocName: "Dukaan Partner", pOutputFile: toFile, pDatatype: "RAW" })) throw fail("start");
    if (!w.startPage(h)) {
      const e = fail("page");
      w.abort(h);
      throw e;
    }
    const written = [0];
    if (!w.write(h, bytes, bytes.length, written) || written[0] !== bytes.length) {
      const e = fail("send");
      w.abort(h);
      throw e;
    }
    w.endPage(h);
    if (!w.endDoc(h)) throw fail("finish");
  } finally {
    w.close(h);
  }
}

// ───────────── Network printers ─────────────
function printNetwork(host, port, bytes) {
  return new Promise((ok, no) => {
    const s = net.connect({ host, port });
    let sent = false;
    s.setTimeout(6000, () => s.destroy(new Error("timeout")));
    s.on("connect", () => s.end(bytes, () => (sent = true)));
    s.on("error", () => (sent ? ok() : no(new Error(`Can't reach the printer at ${host}. Check it's on and on the same network as this PC.`))));
    s.on("close", (bad) => !bad && ok());
    // Some printers never close their side: everything has been handed over by then.
    s.on("finish", () => setTimeout(() => (ok(), s.destroy()), 1500));
    s.resume();
  });
}

// ───────────── Bluetooth printers (Windows gives a paired one a COM port) ─────────────
const stuck = new Set();
async function printBluetooth(port, bytes) {
  // A port still waiting on an earlier try would only pile up more waiting jobs.
  if (stuck.has(port)) throw new Error("Still waiting for the Bluetooth printer. Switch it off and on, then try again in a moment.");
  stuck.add(port);
  const job = (async () => {
    const f = await fs.promises.open(`\\\\.\\${port}`, "r+");
    try {
      for (let i = 0; i < bytes.length; ) i += (await f.write(bytes, i, Math.min(512, bytes.length - i), null)).bytesWritten;
      await new Promise((r) => setTimeout(r, 400)); // let the last bytes leave before the connection closes
    } finally {
      await f.close();
    }
  })().finally(() => stuck.delete(port));
  job.catch(() => {});
  try {
    await within(job, 25000, "timeout");
  } catch {
    throw new Error("Can't reach the Bluetooth printer. Check it's on, close to this PC and not connected to a phone.");
  }
}

// ───────────── One job at a time per printer ─────────────
const queues = new Map();
function print(address, bytes) {
  const to = parseAddress(address);
  if (!to) return Promise.reject(new Error("Choose the printer again in Printer & settings"));
  if (!bytes.length || bytes.length > 2_000_000) return Promise.reject(new Error("Nothing to print"));
  const run = async () => {
    if (to.kind === "win") return printWindows(to.name, bytes);
    if (to.kind === "lan") return within(printNetwork(to.host, to.port, bytes), WAIT, `The printer at ${to.host} isn't answering`);
    return printBluetooth(to.port, bytes);
  };
  const next = (queues.get(address) ?? Promise.resolve()).catch(() => {}).then(run);
  queues.set(address, next);
  return next;
}

const reg = (key, value) =>
  new Promise((ok) => execFile("reg", ["query", key, "/s", "/v", value], { windowsHide: true, maxBuffer: 4e6, timeout: 8000 }, (_e, out) => ok(out || "")));

async function bluetoothPrinters() {
  const [ports, names] = await Promise.all([
    reg("HKLM\\SYSTEM\\CurrentControlSet\\Enum\\BTHENUM", "PortName"),
    reg("HKLM\\SYSTEM\\CurrentControlSet\\Services\\BTHPORT\\Parameters\\Devices", "Name"),
  ]);
  const byMac = bluetoothNames(names);
  return bluetoothPorts(ports).map((p) => ({ address: `bt:${p.port}`, name: byMac[p.mac] || p.port, kind: "Bluetooth" }));
}

module.exports = { print, printWindows, bluetoothPrinters };
