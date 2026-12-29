"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const net = require("node:net");
const { whereTo, isSite, parseAddress, bluetoothPorts, bluetoothNames, LIVE } = require("../rules");
const { print } = require("../printers");

test("pages stay in the window only when they are ours or a payment", () => {
  const at = `${LIVE}/shop`;
  assert.equal(whereTo(`${LIVE}/shop/billing`, at, LIVE), "stay");
  assert.equal(whereTo("https://payments.cashfree.com/x", at, LIVE), "stay");
  assert.equal(whereTo("https://bank.example/3ds", "https://payments.cashfree.com/x", LIVE), "stay");
  assert.equal(whereTo("https://wa.me/91", at, LIVE), "outside");
  assert.equal(whereTo("tel:123", at, LIVE), "outside");
  for (const bad of ["file:///C:/Windows/System32/calc.exe", "ms-settings:", "javascript:alert(1)", "about:blank", "nonsense"]) assert.equal(whereTo(bad, at, LIVE), "block");
  assert.equal(whereTo("https://cashfree.com.evil.example/", at, LIVE), "outside");
  assert.equal(isSite("https://partner.thedukaanexpress.com.evil.example/shop", LIVE), false);
});

test("printer addresses", () => {
  assert.deepEqual(parseAddress("win:PosBox 3 inch"), { kind: "win", name: "PosBox 3 inch" });
  assert.deepEqual(parseAddress("lan:192.168.1.50"), { kind: "lan", host: "192.168.1.50", port: 9100 });
  assert.deepEqual(parseAddress("bt:COM12"), { kind: "bt", port: "COM12" });
  for (const bad of ["lan:192.168.1.500", "lan:example.com", "bt:COM1\\..\\x", "C:\\x", "", null]) assert.equal(parseAddress(bad), null);
});

test("Bluetooth ports are matched to device names; incoming ports are skipped", () => {
  const ports = bluetoothPorts(
    "HKEY_LOCAL_MACHINE\\SYSTEM\\X\\BTHENUM\\{00001101}_LOCALMFG&0000\\7&14304d5c&0&000000000000_00000000\\Device Parameters\r\n    PortName    REG_SZ    COM14\r\n\r\n" +
      "HKEY_LOCAL_MACHINE\\SYSTEM\\X\\BTHENUM\\{00001101}_LOCALMFG&0002\\7&14304d5c&0&66320B7A1C2D_C00000000\\Device Parameters\r\n    PortName    REG_SZ    COM12\r\n",
  );
  assert.deepEqual(ports, [{ mac: "66320b7a1c2d", port: "COM12" }]);
  assert.deepEqual(bluetoothNames("HKEY_LOCAL_MACHINE\\X\\Devices\\66320b7a1c2d\r\n    Name    REG_BINARY    48353800\r\n"), { "66320b7a1c2d": "H58" });
});

const listen = (onJob) =>
  new Promise((ok, no) => {
    const s = net.createServer((c) => {
      const parts = [];
      c.on("data", (d) => parts.push(d));
      c.on("end", () => (onJob(Buffer.concat(parts)), c.end()));
    });
    s.on("error", no);
    s.listen(9100, "127.0.0.1", () => ok(s));
  });

test("network printing: jobs arrive whole, in order", async () => {
  const jobs = [];
  const s = await listen((b) => jobs.push(b));
  const big = Buffer.alloc(200_000, 0x41);
  await Promise.all([print("lan:127.0.0.1", big), print("lan:127.0.0.1", Buffer.from("two")), print("lan:127.0.0.1", Buffer.from("three"))]);
  s.close();
  assert.deepEqual(jobs.map((j) => j.length), [200_000, 3, 5]);
});

test("a printer that is off gives a clear message and doesn't block the next job", async () => {
  await assert.rejects(print("lan:127.0.0.1", Buffer.from("x")), /Can't reach the printer/);
  await assert.rejects(print("nope", Buffer.from("x")), /Choose the printer again/);
});
