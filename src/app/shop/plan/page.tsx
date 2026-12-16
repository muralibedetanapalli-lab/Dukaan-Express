import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/misc";
import { getSessionUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { activeShopFor } from "@/server/services/inventory";
import { branchesOf } from "@/server/services/branches";
import { planOf } from "@/server/services/plan";
import { planPurchases } from "@/server/services/subscription";
import { ContactAdmin } from "../locked-module";
import { PlanPicker } from "./plan-picker";

export const metadata = { title: "Your plan" };
export const dynamic = "force-dynamic";

/** Free, Standard and Pro: pick one (paid plans are bought online for a year). Custom plans are set by the admin. */
export default async function PlanPage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const { welcome } = await searchParams;
  const { shop } = await activeShopFor(user);
  const p = planOf(shop);
  const [outlets, staff, history] = await Promise.all([
    branchesOf(shop).then((b) => b.length),
    db.shopStaff.count({ where: { shopId: shop.id, user: { deletedAt: null, status: "ACTIVE" } } }),
    planPurchases(shop.id),
  ]);
  const welcomeMode = welcome === "1" && shop.plan === "FREE";

  if (shop.plan === "PAID") {
    const rows = [
      ["Inventory", p.inventory ? "On" : "Off"],
      ["Accounts (P&L)", p.accounts ? "On" : "Off"],
      ["Outlets", p.maxOutlets == null ? `${outlets} (no limit)` : `${outlets} of ${p.maxOutlets}`],
      ["Staff logins", p.maxStaff == null ? `${staff} (no limit)` : `${staff} of ${p.maxStaff}`],
      ["Online orders", p.online ? "On" : "Off"],
    ];
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <PageHeader title="Your plan" description="Your shop is on a custom plan set up by Dukaan Express." />
        <Card className="gap-0 p-0">
          <p className="border-b px-5 py-3 font-semibold">Custom plan</p>
          <div className="divide-y">
            {rows.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between px-5 py-2.5 text-sm">
                <span>{k}</span>
                <span className="font-semibold">{v}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-5">
          <ContactAdmin topic="changing my plan" />
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title={welcomeMode ? "Choose your plan" : "Your plan"}
        description={
          welcomeMode
            ? "Your account is ready. Start on Free, or pick a plan with more features. You can upgrade any time."
            : "Free, Standard and Pro. Paid plans are for one year and can be renewed."
        }
      />
      <PlanPicker
        current={shop.plan as "FREE" | "STANDARD" | "PRO"}
        validUntil={p.validUntil?.toISOString() ?? null}
        usage={{ outlets, maxOutlets: p.maxOutlets, staff, maxStaff: p.maxStaff }}
        welcome={welcomeMode}
      />
      {history.length > 0 && (
        <Card className="gap-0 p-0">
          <p className="border-b px-5 py-3 font-semibold">Payments</p>
          <div className="divide-y">
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                <span className="flex items-center gap-2">
                  <Check className="size-4 text-emerald-600" /> {h.plan === "PRO" ? "Pro" : "Standard"} plan, 1 year
                </span>
                <span className="text-muted-foreground">
                  ₹{(h.amount / 100).toLocaleString("en-IN")}
                  {h.gstAmount > 0 ? " incl. GST" : ""} · paid {h.paidAt?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
                  {h.validUntil && ` · until ${h.validUntil.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}`}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card className="p-5">
        <ContactAdmin topic="Dukaan Partner plans" />
      </Card>
    </div>
  );
}
