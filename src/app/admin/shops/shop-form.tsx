"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CopyCheck, Globe, Loader2, LocateFixed, MapPin, Package, Receipt, Store, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ImageUploader } from "@/components/shared/image-uploader";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { DeliveryModeKey } from "@/lib/delivery-mode";
import { MapPicker, type PickedPlace } from "@/components/customer/map-picker";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface ShopFormValue {
  id?: string;
  name: string;
  description: string;
  categoryId: string;
  ownerId: string;
  contactPhone: string;
  contactEmail: string;
  gstNumber: string;
  nonGst: boolean;
  logoUrl: string | null;
  images: string[];
  deliveryRadiusKm: string;
  commissionPercent: string; // blank → platform default
  avgPrepMinutes: string;
  deliveryMode: DeliveryModeKey;
  shopMode: ShopModeKey;
  billingStyle: "PRODUCTS" | "MENU";
  address: { line1: string; line2: string; landmark: string; city: string; state: string; pincode: string; latitude: string; longitude: string };
  hours: { dayOfWeek: number; openTime: string; closeTime: string; isClosed: boolean }[];
}

export type ShopModeKey = "ONLINE" | "BILLING" | "BOTH";

const SHOP_MODES = [
  { key: "ONLINE" as const, icon: Globe, label: "Online orders only", hint: "Listed in the customer app; customers order for delivery" },
  { key: "BILLING" as const, icon: Receipt, label: "Billing only", hint: "Counter billing (POS) with printed bills; not listed online" },
  { key: "BOTH" as const, icon: Store, label: "Online + billing", hint: "Online orders and counter billing share the same stock" },
];

export const blankShop: ShopFormValue = {
  name: "",
  description: "",
  categoryId: "",
  ownerId: "",
  contactPhone: "",
  contactEmail: "",
  gstNumber: "",
  nonGst: false,
  logoUrl: null,
  images: [],
  deliveryRadiusKm: "5",
  commissionPercent: "",
  avgPrepMinutes: "10",
  deliveryMode: "RIDER",
  shopMode: "ONLINE",
  billingStyle: "PRODUCTS",
  address: { line1: "", line2: "", landmark: "", city: "", state: "", pincode: "", latitude: "", longitude: "" },
  hours: DAYS.map((_, d) => ({ dayOfWeek: d, openTime: "07:00", closeTime: "23:00", isClosed: false })),
};

export function ShopForm({
  initial,
  categories,
  owners,
  defaultCommission,
  mode = "admin",
}: {
  initial?: ShopFormValue;
  categories: { id: string; name: string }[];
  owners: { id: string; name: string; email: string }[];
  defaultCommission: number;
  /** "dealer": onboarding by a regional dealer — also creates the owner login; commission stays with the admin. */
  mode?: "admin" | "dealer";
}) {
  const router = useRouter();
  const dealer = mode === "dealer";
  const [v, setV] = useState<ShopFormValue>(initial ?? blankShop);
  const [owner, setOwner] = useState({ name: "", email: "", phone: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);
  // Dealers must drop the pin on the map themselves (riders navigate to it; it also sets the dealer's area).
  const [pinned, setPinned] = useState(!!initial?.address.latitude);
  const hasPin = v.address.latitude !== "" && v.address.longitude !== "";
  const set = <K extends keyof ShopFormValue>(k: K, val: ShopFormValue[K]) => setV((p) => ({ ...p, [k]: val }));
  const setA = (k: keyof ShopFormValue["address"], val: string) => setV((p) => ({ ...p, address: { ...p.address, [k]: val } }));

  /** Fill the address from the map pin; typed fields that are already filled are kept. */
  function applyPin(p: PickedPlace) {
    setV((x) => ({
      ...x,
      address: {
        ...x.address,
        latitude: p.lat.toFixed(6),
        longitude: p.lng.toFixed(6),
        line1: x.address.line1 || p.line1,
        city: x.address.city || p.city,
        state: x.address.state || p.state,
        pincode: p.pincode || x.address.pincode,
      },
    }));
    setPinned(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (dealer && !pinned) {
      toast.error("Pin the shop's exact location on the map first");
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: v.name,
        description: v.description || null,
        categoryId: v.categoryId || null,
        ownerId: v.ownerId || null,
        contactPhone: v.contactPhone,
        contactEmail: v.contactEmail || null,
        gstNumber: v.gstNumber || null,
        nonGst: v.nonGst,
        logoUrl: v.logoUrl,
        images: v.images,
        deliveryRadiusKm: Number(v.deliveryRadiusKm),
        commissionBps: v.commissionPercent === "" ? null : Math.round(Number(v.commissionPercent) * 100),
        avgPrepMinutes: Number(v.avgPrepMinutes) || 10,
        deliveryMode: v.deliveryMode,
        mode: v.shopMode,
        billingStyle: v.billingStyle,
        address: { ...v.address, line2: v.address.line2 || null, landmark: v.address.landmark || null, latitude: Number(v.address.latitude), longitude: Number(v.address.longitude) },
        hours: v.hours,
      };
      if (dealer) {
        const { ownerId: _o, commissionBps: _c, ...rest } = body;
        const created = await api<{ id: string; ownerEmail: string; agreement: { sent: boolean; devLink?: string } | null }>("/dealer/shops", {
          body: { ...rest, owner: { ...owner, phone: owner.phone || v.contactPhone } },
        });
        agreementToast(created.agreement, true);
        router.push(`/dealer/shops/${created.id}`);
        router.refresh();
        return;
      }
      type Created = { id: string; agreement?: { sent: boolean; sentTo: string; devLink?: string } | null };
      const r = v.id ? await api<Created>(`/admin/shops/${v.id}`, { method: "PATCH", body }) : await api<Created>("/admin/shops", { body });
      if (v.id) toast.success("Shop updated");
      else if (r.agreement) agreementToast(r.agreement, false);
      else toast.success("Shop created. Assign an owner to prepare the agreement.");
      router.push(`/admin/shops/${r.id}`);
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const online = v.shopMode !== "BILLING";
  return (
    <form onSubmit={submit} className="space-y-4">
      <Card className="gap-4 p-5">
        <div>
          <p className="font-semibold">How will this shop use Dukaan Express?</p>
          <p className="text-xs text-muted-foreground">You can change this later.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {SHOP_MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => set("shopMode", m.key)}
              className={cn(
                "rounded-xl border p-3 text-left transition",
                v.shopMode === m.key ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted",
              )}
            >
              <m.icon className="mb-1.5 size-5 text-primary" />
              <span className="block text-sm font-semibold">{m.label}</span>
              <span className="block text-xs text-muted-foreground">{m.hint}</span>
            </button>
          ))}
        </div>
        {v.shopMode !== "ONLINE" && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-sm font-medium">What does the shop bill?</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["PRODUCTS", Package, "Products", "Kirana, supermarket, medical, general store: bill from the product list (search or scan)"],
                  ["MENU", UtensilsCrossed, "Menu", "Restaurant, tiffin centre, cafe, juice shop: tap items on a menu, no stock counting"],
                ] as const
              ).map(([k, Icon, label, hint]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => set("billingStyle", k)}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border p-3 text-left transition",
                    v.billingStyle === k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted",
                  )}
                >
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
                  <span>
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="block text-xs text-muted-foreground">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {v.shopMode === "BILLING" && (
          <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
            Billing-only shops aren&apos;t listed for customers. They get a billing agreement (term, fee) to sign; the owner gets their login once they sign it.
          </p>
        )}
      </Card>

      <Card className="gap-4 p-5">
        <p className="font-semibold">Basic details</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Shop name *">
            <Input value={v.name} onChange={(e) => set("name", e.target.value)} required minLength={2} />
          </F>
          <F label="Shop category">
            <Select value={v.categoryId} onValueChange={(x) => set("categoryId", x)}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </F>
          {!dealer && (
            <F label="Shop owner">
              <Select value={v.ownerId} onValueChange={(x) => set("ownerId", x)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Assign owner" />
                </SelectTrigger>
                <SelectContent>
                  {owners.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.name} ({o.email})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </F>
          )}
          <F label="GST number (optional)">
            <Input value={v.gstNumber} onChange={(e) => set("gstNumber", e.target.value.toUpperCase())} maxLength={15} placeholder="29ABCDE1234F1Z5" />
          </F>
          <F label="GST on bills">
            <label className="flex h-9 items-center gap-2 text-sm">
              <input type="checkbox" checked={v.nonGst} onChange={(e) => set("nonGst", e.target.checked)} />
              Bills without GST (Bill of Supply)
            </label>
          </F>
          <F label="Mobile number *">
            <Input value={v.contactPhone} onChange={(e) => set("contactPhone", e.target.value.replace(/\D/g, "").slice(0, 10))} required inputMode="numeric" />
          </F>
          <F label="Email">
            <Input type="email" value={v.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} />
          </F>
        </div>
        <F label="Description">
          <Textarea value={v.description} onChange={(e) => set("description", e.target.value)} rows={2} maxLength={500} />
        </F>
        <div className="grid gap-4 sm:grid-cols-2">
          <F label="Logo">
            <ImageUploader value={v.logoUrl ? [v.logoUrl] : []} onChange={(u) => set("logoUrl", u[0] ?? null)} folder="shops" max={1} />
          </F>
          <F label="Shop images">
            <ImageUploader value={v.images} onChange={(u) => set("images", u)} folder="shops" max={6} />
          </F>
        </div>
      </Card>

      {dealer && (
        <Card className="gap-4 p-5">
          <div>
            <p className="font-semibold">Shop owner login</p>
            <p className="text-xs text-muted-foreground">
              The owner logs in to the Dukaan Partner app with these. Share the password with them; they can change it with “Forgot password”.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Owner name *">
              <Input value={owner.name} onChange={(e) => setOwner({ ...owner, name: e.target.value })} required minLength={2} />
            </F>
            <F label="Owner email *">
              <Input type="email" value={owner.email} onChange={(e) => setOwner({ ...owner, email: e.target.value })} required autoComplete="off" />
            </F>
            <F label="Owner mobile (blank = shop mobile)">
              <Input
                value={owner.phone}
                onChange={(e) => setOwner({ ...owner, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                inputMode="numeric"
                placeholder={v.contactPhone}
              />
            </F>
            <F label="Password * (8+ characters, letters and numbers)">
              <Input value={owner.password} onChange={(e) => setOwner({ ...owner, password: e.target.value })} required minLength={8} autoComplete="new-password" />
            </F>
          </div>
        </Card>
      )}

      <Card className="gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">Address & location</p>
          {!dealer && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                navigator.geolocation?.getCurrentPosition(
                  (p) => setV((x) => ({ ...x, address: { ...x.address, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) } })),
                  () => toast.error("Could not get location"),
                )
              }
            >
              <LocateFixed /> Use my location
            </Button>
          )}
        </div>
        {/* Exact pin: required for dealers (riders navigate to it, and a dealer's first shop sets their area). */}
        <button
          type="button"
          onClick={() => setPicker(true)}
          className={cn(
            "flex items-center gap-3 rounded-xl border-2 p-3 text-left transition-colors",
            pinned && hasPin ? "border-primary/40 bg-secondary/60" : dealer ? "border-dashed border-amber-400 bg-amber-50 dark:bg-amber-950/30" : "border-dashed hover:bg-muted/50",
          )}
        >
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", pinned && hasPin ? "bg-primary text-primary-foreground" : "bg-amber-500 text-white")}>
            {pinned && hasPin ? <CheckCircle2 className="size-5" /> : <MapPin className="size-5" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{pinned && hasPin ? "Shop location pinned" : dealer ? "Pin the shop's exact location *" : "Pin the location on a map"}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {pinned && hasPin
                ? `${Number(v.address.latitude).toFixed(5)}, ${Number(v.address.longitude).toFixed(5)}${v.address.pincode ? ` · ${v.address.pincode}` : ""} · tap to adjust`
                : "Stand at the shop entrance, then drag the map so the pin sits on it"}
            </span>
          </span>
        </button>
        <F label="Address line *">
          <Input value={v.address.line1} onChange={(e) => setA("line1", e.target.value)} required minLength={3} />
        </F>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Address line 2">
            <Input value={v.address.line2} onChange={(e) => setA("line2", e.target.value)} />
          </F>
          <F label="Landmark">
            <Input value={v.address.landmark} onChange={(e) => setA("landmark", e.target.value)} />
          </F>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <F label="City *">
            <Input value={v.address.city} onChange={(e) => setA("city", e.target.value)} required />
          </F>
          <F label="State *">
            <Input value={v.address.state} onChange={(e) => setA("state", e.target.value)} required />
          </F>
          <F label="Pincode *">
            <Input value={v.address.pincode} onChange={(e) => setA("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} required inputMode="numeric" />
          </F>
          {!dealer && (
            <>
              <F label="Latitude *">
                <Input value={v.address.latitude} onChange={(e) => setA("latitude", e.target.value)} required inputMode="decimal" />
              </F>
              <F label="Longitude *">
                <Input value={v.address.longitude} onChange={(e) => setA("longitude", e.target.value)} required inputMode="decimal" />
              </F>
            </>
          )}
        </div>
        {picker && (
          <MapPicker
            start={hasPin ? { lat: Number(v.address.latitude), lng: Number(v.address.longitude), zoom: 18 } : { lat: 12.9716, lng: 77.5946, zoom: 12 }}
            onClose={() => setPicker(false)}
            pinLabel="The shop entrance is here"
            locateOnOpen={!hasPin}
            onConfirm={(p) => {
              applyPin(p);
              setPicker(false);
            }}
          />
        )}
        <p className="text-xs text-muted-foreground">Riders come to this address to pick up orders, so place the pin at the shop entrance.</p>
      </Card>

      <Card className="gap-4 p-5">
        <p className="font-semibold">{online ? "Delivery & commercial" : "Shop hours"}</p>
        <div className={cn("grid gap-3 sm:grid-cols-3", !online && "hidden")}>
          <F label="Delivery radius (km) *">
            <Input value={v.deliveryRadiusKm} onChange={(e) => set("deliveryRadiusKm", e.target.value)} required inputMode="decimal" />
          </F>
          {!dealer && (
            <F label={`Commission % (blank = platform default ${defaultCommission}%)`}>
              <Input value={v.commissionPercent} onChange={(e) => set("commissionPercent", e.target.value)} inputMode="decimal" placeholder={String(defaultCommission)} />
            </F>
          )}
          <F label="Delivery by">
            <Select value={v.deliveryMode} onValueChange={(x) => set("deliveryMode", x as DeliveryModeKey)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="RIDER">Dukaan Express rider</SelectItem>
                <SelectItem value="OWN">Shop&apos;s own staff</SelectItem>
                <SelectItem value="SELF_BOOKED">Shop books Rapido / Ola (no delivery charge)</SelectItem>
              </SelectContent>
            </Select>
            {v.deliveryMode === "SELF_BOOKED" && (
              <p className="mt-1 text-xs text-muted-foreground">Customers pay no delivery fee. The shop books and pays for Rapido, Ola, Porter etc. itself.</p>
            )}
          </F>
          <F label="Avg. prep time (min)">
            <Input value={v.avgPrepMinutes} onChange={(e) => set("avgPrepMinutes", e.target.value)} inputMode="numeric" />
          </F>
        </div>
        <div>
          <Label className="mb-2 block text-xs">Opening & closing hours</Label>
          <ul className="grid gap-2 sm:grid-cols-2 sm:gap-x-6">
            {v.hours.map((h, i) => (
              <li key={h.dayOfWeek} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border p-2 sm:border-0 sm:p-0">
                <span className="w-9 text-sm font-medium">{DAYS[h.dayOfWeek]}</span>
                <Switch
                  checked={!h.isClosed}
                  onCheckedChange={(on) => set("hours", v.hours.map((x, j) => (j === i ? { ...x, isClosed: !on } : x)))}
                  aria-label={`${DAYS[h.dayOfWeek]} open`}
                />
                {i === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      set("hours", v.hours.map((x) => ({ ...x, openTime: h.openTime, closeTime: h.closeTime, isClosed: h.isClosed })));
                      toast.success(`${DAYS[h.dayOfWeek]}'s timing copied to all days`);
                    }}
                    className="ml-auto flex items-center gap-1 text-xs font-semibold text-primary hover:underline sm:order-last sm:basis-full sm:justify-end"
                  >
                    <CopyCheck className="size-3.5" /> Copy to all days
                  </button>
                )}
                {h.isClosed ? (
                  <span className="text-sm text-muted-foreground sm:flex-1">Closed</span>
                ) : (
                  <div className="flex min-w-0 basis-full items-center gap-1.5 sm:flex-1 sm:basis-auto">
                    <Input type="time" value={h.openTime} onChange={(e) => set("hours", v.hours.map((x, j) => (j === i ? { ...x, openTime: e.target.value } : x)))} className="min-w-0 flex-1 px-2 text-sm" aria-label={`${DAYS[h.dayOfWeek]} opens`} />
                    <span className="text-xs text-muted-foreground">to</span>
                    <Input type="time" value={h.closeTime} onChange={(e) => set("hours", v.hours.map((x, j) => (j === i ? { ...x, closeTime: e.target.value } : x)))} className="min-w-0 flex-1 px-2 text-sm" aria-label={`${DAYS[h.dayOfWeek]} closes`} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </Card>
      <div className="flex justify-end">
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} {v.id ? "Save changes" : "Onboard shop"}
        </Button>
      </div>
    </form>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

/** After onboarding: the agreement waits as a draft for the admin to fill in, preview and send. */
function agreementToast(a: { sent: boolean } | null, byDealer: boolean) {
  if (!a) toast.success("Shop onboarded.");
  else if (byDealer) toast.success("Shop onboarded. Dukaan Express will review the agreement and email it to the owner to sign.", { duration: 8000 });
  else toast.success("Shop onboarded. The agreement is ready as a draft: fill in its details, preview and send it below.", { duration: 8000 });
}
