"use strict";
/** What the website sees inside the PC app: window.DukaanDesktop (types in src/lib/pos/printer.ts). The main process checks every call's page. */
const { contextBridge, ipcRenderer } = require("electron");

const call = async (name, arg) => {
  const r = await ipcRenderer.invoke(`dukaan:${name}`, arg);
  if (r.error) throw new Error(r.error);
  return r.value;
};
contextBridge.exposeInMainWorld("DukaanDesktop", {
  listPrinters: () => call("printers"),
  print: (o) => call("print", { address: String(o.address), data: String(o.data) }),
  getOptions: () => call("options"),
  setOptions: (o) => call("setOptions", { startWithPc: o.startWithPc, fullScreen: o.fullScreen }),
});
