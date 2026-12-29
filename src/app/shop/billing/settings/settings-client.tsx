"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bluetooth, Loader2, Printer, QrCode, ReceiptText, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { canPrintDirect, desktopApp, inPartnerApp, loadPrinter, NO_PRINTER, pairedPrinters, printBytes, savePrinter, type PrinterDevice, type PrinterSettings } from "@/lib/pos/printer";
import { logoEscPos, printReceiptInBrowser, receiptEscPos, toBase64 } from "@/lib/pos/receipt";
import { WINDOWS_APP_LINK } from "@/lib/windows-app";
import { PcPrinters } from "./pc-printers";
import { upiPayLink, UPI_ID_RE } from "@/lib/pos/upi";
import { ImageUploader } from "@/components/shared/image-uploader";

type S = {
  billingStyle: "PRODUCTS" | "MENU";
  productsLocked?: boolean;
  tokensEnabled: boolean;
  /** Kitchen KOT module. */
  kitchen: boolean;
  kotOnBill: boolean;
  receiptFooter: string;
  nonGst: boolean;
  billUpiId: string;
  logoUrl: string | null;
  shopName: string;
};

export function BillingSettingsClient({ owner, settings }: { owner: boolean; settings: S }) {
  const router = useRouter();
  const [p, setP] = useState<PrinterSettings>(NO_PRINTER);
  const [pc, setPc] = useState(false);
  const [bt, setBt] = useState(false);
  const [oldApp, setOldApp] = useState(false);
  const [devices, setDevices] = useState<PrinterDevice[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [s, setS] = useState(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Read device-only settings after mount (they live in this phone's storage).
    const t = setTimeout(() => {
      setP(loadPrinter());
      setPc(!!desktopApp());
      setBt(canPrintDirect());
      setOldApp(!canPrintDirect() && inPartnerApp());
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const update = (next: PrinterSettings) => {
    setP(next);
    savePrinter(next);
  };

  async function scan() {
    setScanning(true);
    try {
      setDevices(await pairedPrinters());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setScanning(false);
    }
  }

  const testLines = [
    { text: s.shopName.replace(/[^\x20-\x7E]/g, "") || "Dukaan Express", align: "center" as const, bold: true, big: true },
    { text: "Printer test", align: "center" as const },
    { text: "-".repeat(p.width === 80 ? 48 : 32) },
    { text: "If you can read this, billing will print here.", align: "center" as const },
  ];
  async function test() {
    if (bt && p.address) {
      try {
        await printBytes(p.address, toBase64(receiptEscPos(testLines, await logoEscPos(settings.logoUrl, p.width))));
        toast.success("Test page sent");
      } catch (e) {
        toast.error(`Printer: ${errorMessage(e)}`);
      }
    } else printReceiptInBrowser(testLines, p.width, settings.logoUrl);
  }

  const upi = s.billUpiId.replace(/\s+/g, "").toLowerCase();
  const upiOk = !upi || UPI_ID_RE.test(upi);

  async function saveShop() {
    if (!upiOk) return toast.error("Enter a UPI ID like shopname@okaxis");
    setSaving(true);
    try {
      await api("/shop/billing/settings", {
        method: "PATCH",
        body: {
          billingStyle: s.billingStyle,
          tokensEnabled: s.tokensEnabled,
          ...(s.kitchen ? { kotOnBill: s.kotOnBill } : {}),
          receiptFooter: s.receiptFooter.trim() || null,
          nonGst: s.nonGst,
          billUpiId: upi || null,
          logoUrl: s.logoUrl,
        },
      });
      toast.success("Saved");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {pc ? (
        <PcPrinters settings={p} onChange={update} testLines={testLines} logoUrl={settings.logoUrl} />
      ) : (
      <Card className="gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <Printer className="size-4 text-primary" /> Bill printer (this device)
        </p>
        {bt ? (
          <>
            <p className="text-sm text-muted-foreground">
              First pair the printer in your phone&apos;s <b>Settings → Bluetooth</b> (PIN is usually 0000 or 1234), then pick it here.
            </p>
            <div className="rounded-xl border p-3 text-sm">
              <p className="flex items-center gap-2">
                <Bluetooth className="size-4 text-sky-600" /> {p.name ? <b>{p.name}</b> : <span className="text-muted-foreground">No printer chosen</span>}
              </p>
            </div>
            <Button variant="outline" onClick={scan} disabled={scanning}>
              {scanning ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Show paired printers
            </Button>
            {devices && (
              <div className="space-y-1">
                {devices.length === 0 && (
                  <p className="text-sm text-muted-foreground">No paired Bluetooth devices. Pair the printer in phone settings first.</p>
                )}
                {devices.map((d) => (
                  <button
                    key={d.address}
                    type="button"
                    onClick={() => update({ ...p, address: d.address, name: d.name })}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm",
                      p.address === d.address && "border-primary bg-primary/5",
                    )}
                  >
                    <span className="font-medium">{d.name || "Unnamed device"}</span>
                    <span className="text-xs text-muted-foreground">{d.address}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          oldApp ? (
            <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <b>Update the Dukaan Partner app</b> to print bills on a Bluetooth printer. This phone has an older version of the app without Bluetooth
              printing. Install the latest version (1.0.4 or newer). Until then, bills print
              through the normal print screen.
            </p>
          ) : (
            <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
              On this device bills print through the normal print screen. To print straight to a bill printer, use the <b>Dukaan Partner</b> app for Android or{" "}
              <a href={WINDOWS_APP_LINK} className="font-semibold text-primary underline">
                Windows (download)
              </a>
              .
            </p>
          )
        )}
        <div className="space-y-1.5">
          <Label className="text-xs">Paper width</Label>
          <div className="grid grid-cols-2 gap-2">
            {([58, 80] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => update({ ...p, width: w })}
                className={cn(
                  "rounded-lg border py-2 text-sm font-semibold",
                  p.width === w ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {w} mm {w === 58 ? "(2 inch)" : "(3 inch)"}
              </button>
            ))}
          </div>
        </div>
        {bt && (
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Print automatically after each bill</span>
            <Switch checked={p.autoPrint} onCheckedChange={(v) => update({ ...p, autoPrint: v })} />
          </label>
        )}
        <Button onClick={test}>
          <Printer className="size-4" /> Print a test page
        </Button>
      </Card>
      )}

      <Card className="gap-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <ReceiptText className="size-4 text-primary" /> Bills
        </p>
        {!owner && <p className="text-xs text-muted-foreground">Only the shop owner can change these.</p>}
        <div className="space-y-1.5">
          <Label className="text-xs">Billing screen</Label>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["PRODUCTS", "Product list", "Search / scan, stock counted"],
                ["MENU", "Menu", "Tap tiles, no stock counting"],
              ] as const
            ).map(([k, label, hint]) => (
              <button
                key={k}
                type="button"
                disabled={!owner || (k === "PRODUCTS" && s.productsLocked && s.billingStyle !== "PRODUCTS")}
                onClick={() => setS({ ...s, billingStyle: k })}
                className={cn(
                  "rounded-lg border p-2 text-left text-sm disabled:opacity-60",
                  s.billingStyle === k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted",
                )}
              >
                <span className="block font-semibold">{label}</span>
                <span className="text-xs text-muted-foreground">
                  {k === "PRODUCTS" && s.productsLocked && s.billingStyle !== "PRODUCTS" ? "Needs the Inventory add-on" : hint}
                </span>
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Print a token number on each bill (resets daily)</span>
          <Switch checked={s.tokensEnabled} disabled={!owner} onCheckedChange={(v) => setS({ ...s, tokensEnabled: v })} />
        </label>
        {s.kitchen && (
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              Send counter bills to the kitchen (KOT)
              <span className="block text-xs text-muted-foreground">For takeaway: when you save a new bill, its items go to the kitchen too. Bills for tables don&apos;t send again.</span>
            </span>
            <Switch checked={s.kotOnBill} disabled={!owner} onCheckedChange={(v) => setS({ ...s, kotOnBill: v })} />
          </label>
        )}
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Bills without GST (Bill of Supply)
            <span className="block text-xs text-muted-foreground">For shops not registered for GST or on the composition scheme. Bills say &quot;Bill of Supply&quot;, the GSTIN isn&apos;t printed, and no GST is added to online orders.</span>
          </span>
          <Switch checked={s.nonGst} disabled={!owner} onCheckedChange={(v) => setS({ ...s, nonGst: v })} />
        </label>
        <div className="space-y-1.5">
          <Label className="text-xs">Shop logo (printed at the top of bills)</Label>
          {owner ? (
            <ImageUploader value={s.logoUrl ? [s.logoUrl] : []} onChange={(u) => setS({ ...s, logoUrl: u[0] ?? null })} folder="shops" max={1} />
          ) : s.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={s.logoUrl} alt="" className="h-16 rounded border bg-white object-contain p-1" />
          ) : (
            <p className="text-xs text-muted-foreground">No logo</p>
          )}
          <p className="text-xs text-muted-foreground">A simple logo on a white background prints best. Thermal printers print it in black and white.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="footer" className="text-xs">
            Message at the bottom of the bill
          </Label>
          <Input
            id="footer"
            value={s.receiptFooter}
            disabled={!owner}
            onChange={(e) => setS({ ...s, receiptFooter: e.target.value })}
            placeholder="Thank you! Visit again."
            maxLength={200}
          />
        </div>
        <div className="space-y-1.5 rounded-xl border p-3">
          <Label htmlFor="upi" className="flex items-center gap-1.5 text-sm font-semibold">
            <QrCode className="size-4 text-primary" /> Pay by UPI QR
          </Label>
          <p className="text-xs text-muted-foreground">
            Your UPI ID. When a bill is paid by UPI, the checkout shows a QR for the exact amount. The customer scans it with any UPI app and the money comes straight to
            you, with no fees.
          </p>
          <Input
            id="upi"
            value={s.billUpiId}
            disabled={!owner}
            onChange={(e) => setS({ ...s, billUpiId: e.target.value })}
            placeholder="e.g. srilakshmi@okaxis or 98xxxxxxxx@ybl"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            aria-invalid={!upiOk}
          />
          {!upiOk && <p className="text-xs text-red-600">That doesn&apos;t look like a UPI ID (name@bank).</p>}
          {upi && upiOk && <UpiTest upi={upi} payee={s.shopName} />}
        </div>
        {owner && (
          <Button onClick={saveShop} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        )}
      </Card>
    </div>
  );
}

/** A ₹1 test QR, so the owner can scan it with their own phone and check the UPI ID is right. */
function UpiTest({ upi, payee }: { upi: string; payee: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!show) return;
    let live = true;
    QRCode.toString(upiPayLink({ upiId: upi, payee, amountPaise: 100, note: "Test" }), { type: "svg", margin: 1 })
      .then((x) => live && setSvg(x))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [show, upi, payee]);
  if (!show)
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setShow(true)}>
        <QrCode className="size-4" /> Show a ₹1 test QR
      </Button>
    );
  return (
    <div className="flex items-center gap-3 rounded-lg bg-white p-2 text-slate-900">
      {svg ? <div className="size-28 shrink-0 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: svg }} /> : <Loader2 className="size-5 animate-spin" />}
      <p className="text-xs">
        Scan with your phone&apos;s UPI app. It should show <b>{payee}</b> and ₹1. You don&apos;t have to pay. Save once it looks right.
      </p>
    </div>
  );
}
