"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ChefHat, Loader2, Monitor, Printer, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { desktopApp, openDrawer, printBytes, type DesktopOptions, type PrinterDevice, type PrinterSettings } from "@/lib/pos/printer";
import { kotStation, NOT_CHECKED, watchKotStation } from "@/lib/pos/kot";
import { logoEscPos, receiptEscPos, toBase64, type Line } from "@/lib/pos/receipt";

const IP_RE = /^(\d{1,3})(\.\d{1,3}){3}$/;
const isIp = (s: string) => IP_RE.test(s) && s.split(".").every((n) => Number(n) <= 255);

/** Printer & settings inside the Windows app: a bill printer, a kitchen printer, the cash drawer and how the app starts. */
export function PcPrinters({
  settings: p,
  onChange,
  testLines,
  logoUrl,
}: {
  settings: PrinterSettings;
  onChange: (s: PrinterSettings) => void;
  testLines: Line[];
  logoUrl: string | null;
}) {
  const [found, setFound] = useState<PrinterDevice[] | null>(null);
  const [opts, setOpts] = useState<DesktopOptions | null>(null);

  async function look() {
    setFound(null);
    try {
      setFound((await desktopApp()?.listPrinters()) ?? []);
    } catch (e) {
      setFound([]);
      toast.error(errorMessage(e));
    }
  }
  useEffect(() => {
    let live = true;
    const pc = desktopApp();
    pc?.listPrinters().then((l) => live && setFound(l), () => live && setFound([]));
    pc?.getOptions().then((o) => live && setOpts(o), () => {});
    return () => {
      live = false;
    };
  }, []);

  async function send(job: () => Promise<void>, done: string) {
    try {
      await job();
      toast.success(done);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }
  async function change(o: Partial<DesktopOptions>) {
    try {
      setOpts((await desktopApp()?.setOptions(o)) ?? null);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const k = p.kitchen;
  const station = useSyncExternalStore(watchKotStation, kotStation, () => NOT_CHECKED);
  return (
    <div className="space-y-4">
      <Card className="gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <Printer className="size-4 text-primary" /> Bill printer (this PC)
        </p>
        <PickPrinter id="bill" found={found} value={p.address} name={p.name} onPick={(d) => onChange({ ...p, address: d?.address ?? null, name: d?.name ?? null })} onLook={look} />
        <Paper width={p.width} onChange={(width) => onChange({ ...p, width })} />
        <Toggle label="Print automatically after each bill" checked={p.autoPrint} disabled={!p.address} onChange={(autoPrint) => onChange({ ...p, autoPrint })} />
        <Toggle
          label="Open the cash drawer after a cash bill"
          hint="For a drawer plugged into the bill printer."
          checked={p.drawer}
          disabled={!p.address}
          onChange={(drawer) => onChange({ ...p, drawer })}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!p.address}
            onClick={() => send(async () => printBytes(p.address!, toBase64(receiptEscPos(testLines, await logoEscPos(logoUrl, p.width)))), "Test page sent")}
          >
            <Printer className="size-4" /> Print a test page
          </Button>
          {p.drawer && (
            <Button variant="outline" disabled={!p.address} onClick={() => send(() => openDrawer(p.address!), "Drawer signal sent")}>
              Test the drawer
            </Button>
          )}
        </div>
      </Card>

      <Card className="gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <ChefHat className="size-4 text-primary" /> Kitchen printer
        </p>
        <p className="text-sm text-muted-foreground">The printer in your kitchen. This PC sends the kitchen tickets (KOT) to it, so set it up only here, not on the waiters&apos; phones or tablets.</p>
        <PickPrinter
          id="kitchen"
          found={found}
          value={k?.address ?? null}
          name={k?.name ?? null}
          onPick={(d) => onChange({ ...p, kitchen: d ? { address: d.address, name: d.name, auto: k?.auto ?? true } : null })}
          onLook={look}
        />
        {k && (
          <>
            <Toggle
              label="Print every new ticket by itself"
              hint="Turn this on so tickets from waiters&apos; phones and tablets print too. Keep this app open. Turn Auto-print off on any other kitchen screen, or tickets print twice."
              checked={k.auto}
              onChange={(auto) => onChange({ ...p, kitchen: { ...k, auto } })}
            />
            {!k.auto ? (
              <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <b>Kitchen tickets are not printing.</b> Turn on &quot;Print every new ticket by itself&quot; above. The test ticket prints even while it&apos;s off.
              </p>
            ) : station.problem ? (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                <b>Kitchen tickets are not printing.</b> {station.problem}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {station.checkedAt ? `Ready for tickets. ${station.printed ? `Last printed: ${station.printed}.` : "None printed since the app was opened."}` : "Checking for tickets…"}
              </p>
            )}
            <Button
              variant="outline"
              className="self-start"
              onClick={() => send(() => printBytes(k.address, toBase64(receiptEscPos([{ text: "KITCHEN TEST", align: "center", bold: true, big: true }, { text: "Tickets will print here.", align: "center" }]))), "Test ticket sent")}
            >
              <Printer className="size-4" /> Print a test ticket
            </Button>
          </>
        )}
      </Card>

      {opts && (
        <Card className="gap-3 p-4">
          <p className="flex items-center gap-2 font-semibold">
            <Monitor className="size-4 text-primary" /> This PC
          </p>
          <Toggle label="Open Dukaan Partner when the PC starts" checked={opts.startWithPc} onChange={(startWithPc) => change({ startWithPc })} />
          <Toggle label="Full screen" hint="Press F11 to switch at any time." checked={opts.fullScreen} onChange={(fullScreen) => change({ fullScreen })} />
        </Card>
      )}
    </div>
  );
}

function PickPrinter({
  id,
  found,
  value,
  name,
  onPick,
  onLook,
}: {
  id: string;
  found: PrinterDevice[] | null;
  value: string | null;
  name: string | null;
  onPick: (d: PrinterDevice | null) => void;
  onLook: () => void;
}) {
  const [ip, setIp] = useState("");
  // Keep showing the chosen printer even when it isn't in the list just now (network printers never are).
  const list = [...(found ?? [])];
  if (value && !list.some((d) => d.address === value)) list.unshift({ address: value, name: name || value, kind: value.startsWith("lan:") ? "Network" : "Not found now" });
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select
          id={`printer-${id}`}
          aria-label={id === "bill" ? "Bill printer" : "Kitchen printer"}
          value={value ?? ""}
          onChange={(e) => onPick(list.find((d) => d.address === e.target.value) ?? null)}
          className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm"
        >
          <option value="">No printer chosen</option>
          {list.map((d) => (
            <option key={d.address} value={d.address}>
              {d.name}
              {d.kind && d.kind !== "Windows" ? ` (${d.kind})` : ""}
            </option>
          ))}
        </select>
        <Button variant="outline" size="icon" onClick={onLook} disabled={!found} aria-label="Look for printers again">
          {found ? <RefreshCw className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
        </Button>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Printer not in the list?</summary>
        <div className="space-y-2 pt-2 text-muted-foreground">
          <p>
            <b>USB:</b> install the printer&apos;s Windows driver. <b>Bluetooth:</b> pair it in Windows Settings → Bluetooth. Then press the refresh button.
          </p>
          <Label htmlFor={`ip-${id}`} className="text-xs">
            Network (LAN) printer: its IP address
          </Label>
          <div className="flex gap-2">
            <Input id={`ip-${id}`} value={ip} onChange={(e) => setIp(e.target.value.trim())} placeholder="e.g. 192.168.1.50" inputMode="decimal" maxLength={15} />
            <Button variant="outline" disabled={!isIp(ip)} onClick={() => (onPick({ address: `lan:${ip}`, name: `Printer at ${ip}`, kind: "Network" }), setIp(""))}>
              Use it
            </Button>
          </div>
        </div>
      </details>
    </div>
  );
}

function Paper({ width, onChange }: { width: 58 | 80; onChange: (w: 58 | 80) => void }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">Paper width</Label>
      <div className="grid grid-cols-2 gap-2">
        {([58, 80] as const).map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => onChange(w)}
            className={cn("rounded-lg border py-2 text-sm font-semibold", width === w ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
          >
            {w} mm {w === 58 ? "(2 inch)" : "(3 inch)"}
          </button>
        ))}
      </div>
    </div>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}
