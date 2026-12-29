import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPrinter, savePrinter } from "@/lib/pos/printer";

describe("bills print by themselves unless switched off", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("on for a new device, and for one set up when it was off to start with", () => {
    expect(loadPrinter().autoPrint).toBe(true);
    store.set("dx_printer", JSON.stringify({ address: "win:BILL", name: "BILL", width: 80, autoPrint: false, kitchen: { address: "win:KOT", name: "KOT", auto: false } }));
    expect(loadPrinter()).toMatchObject({ address: "win:BILL", width: 80, autoPrint: true, kitchen: { address: "win:KOT", auto: false } });
  });

  it("stays off once someone switches it off", () => {
    savePrinter({ ...loadPrinter(), address: "win:BILL", autoPrint: false });
    expect(loadPrinter().autoPrint).toBe(false);
  });
});
