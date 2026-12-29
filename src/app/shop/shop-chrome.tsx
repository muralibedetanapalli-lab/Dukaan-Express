"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftRight, BookOpen, Boxes, Calculator, ChefHat, ChevronsUpDown, ClipboardList, FileText, Gift, IndianRupee, LayoutDashboard, LayoutGrid, Lock, LogOut, MapPin, Menu, MoreHorizontal, Receipt, Settings, Sparkles, Store, UserRound, Warehouse } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/shared/notification-bell";
import { LinkIcon } from "@/components/shared/slow-page";
import { KitchenPrintStation } from "@/components/shop/kitchen-print-station";
import { api, errorMessage } from "@/lib/api-client";
import { noteSlowOpen, reportSlow } from "@/lib/slow-log";
import { cn } from "@/lib/utils";
import { billingLinks } from "./billing/billing-tabs";

type Mode = "ONLINE" | "BILLING" | "BOTH";
const ITEMS = {
  home: { href: "/shop", label: "Home", icon: LayoutDashboard },
  orders: { href: "/shop/orders", label: "Orders", icon: ClipboardList },
  billing: { href: "/shop/billing", label: "Billing", icon: Receipt },
  inventory: { href: "/shop/inventory", label: "Inventory", icon: Boxes },
  // Billing-only shops: their own simple inventory (categories → items) and accounts (expenses, P&L).
  stock: { href: "/shop/stock", label: "Inventory", icon: Boxes },
  accounts: { href: "/shop/accounts", label: "Accounts", icon: Calculator },
  transfers: { href: "/shop/stock/transfers", label: "Transfers", icon: ArrowLeftRight },
  branches: { href: "/shop/branches", label: "Branches", icon: MapPin },
  bulk: { href: "/shop/bulk", label: "Bulk", icon: Warehouse },
  earnings: { href: "/shop/earnings", label: "Earnings", icon: IndianRupee },
  // Invoices from Dukaan Express (Veloft) to the shop, read from Veloft One.
  invoices: { href: "/shop/invoices", label: "Invoices", icon: FileText },
  settings: { href: "/shop/settings", label: "Settings", icon: Settings },
  // Restaurant modules (Pro or custom plans).
  tables: { href: "/shop/tables", label: "Tables", icon: LayoutGrid },
  kitchen: { href: "/shop/kitchen", label: "Kitchen", icon: ChefHat },
  waiters: { href: "/shop/tables/waiters", label: "Waiters", icon: UserRound },
  // Manuals and how-to guides.
  help: { href: "/shop/help", label: "Knowledge base", icon: BookOpen },
  refer: { href: "/refer", label: "Refer & earn", icon: Gift },
};
/** What the shop panel shows depends on how the shop uses Dukaan: online orders, counter billing or both. */
const NAV: Record<Mode, (typeof ITEMS)[keyof typeof ITEMS][]> = {
  ONLINE: [ITEMS.home, ITEMS.orders, ITEMS.inventory, ITEMS.bulk, ITEMS.earnings, ITEMS.invoices, ITEMS.settings, ITEMS.help],
  BILLING: [ITEMS.billing, ITEMS.stock, ITEMS.accounts, ITEMS.branches, ITEMS.invoices, ITEMS.settings, ITEMS.help],
  BOTH: [ITEMS.home, ITEMS.orders, ITEMS.billing, ITEMS.inventory, ITEMS.accounts, ITEMS.bulk, ITEMS.earnings, ITEMS.invoices, ITEMS.settings, ITEMS.help],
};
const MOBILE_SLOTS = 6;

/** Paid modules the shop's plan doesn't include show a lock (their screens explain how to get them). */
/** `name`: Free / Standard / Pro, shown as a link to the plan screen (absent for custom plans). */
export type ShopPlanInfo = { free: boolean; inventory: boolean; accounts: boolean; tables?: boolean; kitchen?: boolean; waiters?: boolean; shifts?: boolean; name?: string };
const LOCKS: { href: string; key: "inventory" | "accounts" }[] = [
  { href: "/shop/stock", key: "inventory" },
  { href: "/shop/accounts", key: "accounts" },
];
const lockedBy = (plan: ShopPlanInfo, href: string) => LOCKS.some((l) => href.startsWith(l.href) && !plan[l.key]);

type Link_ = { href: string; label: string; icon: (typeof ITEMS)["home"]["icon"]; exact?: boolean };
/** Web sidebar: billing screens are listed in it instead of as tabs. */
/** What an outlet staff login can open: billing, inventory (e.g. a central kitchen), or both. */
export type StaffAccess = { bill: boolean; stock: boolean; wait?: boolean; kitchen?: boolean; manage?: boolean };

/** Restaurant screens this person can open (owners see Waiters too). */
function restaurantLinks(plan: ShopPlanInfo, staff: StaffAccess | "owner"): Link_[] {
  const owner = staff === "owner";
  const out: Link_[] = [];
  if (plan.tables && (owner || staff.bill || staff.wait)) out.push({ ...ITEMS.tables, exact: true });
  if (plan.kitchen && (owner || staff.bill || staff.kitchen)) out.push(ITEMS.kitchen);
  if (plan.tables && plan.waiters && owner) out.push(ITEMS.waiters);
  return out;
}

/** Inventory screens for staff whose login includes it. */
const staffStock = (multiBranch: boolean): Link_[] => (multiBranch ? [{ ...ITEMS.stock, exact: true }, ITEMS.transfers] : [ITEMS.stock]);

function webSections(mode: Mode, cashier: boolean, ownMenu: boolean, multiBranch: boolean, plan: ShopPlanInfo, staff: StaffAccess): { title?: string; items: Link_[] }[] {
  const billing = (owner: boolean, transfers = multiBranch && plan.inventory) =>
    billingLinks({ owner, ownMenu, transfers, accounts: plan.accounts, manager: cashier && !!staff.manage, shifts: plan.shifts }).map((t) => ({ ...t, exact: t.href === "/shop/billing" }));
  if (cashier) {
    const stock = staff.stock && plan.inventory;
    const restaurant = restaurantLinks(plan, staff);
    return [
      ...(restaurant.length ? [{ title: "Restaurant", items: restaurant }] : []),
      ...(staff.bill ? [{ title: stock ? "Billing" : undefined, items: billing(false, multiBranch && plan.inventory && !stock) }] : []),
      ...(stock ? [{ title: staff.bill || restaurant.length ? "Inventory" : undefined, items: staffStock(multiBranch) }] : []),
      { title: "Help", items: [ITEMS.help] },
    ];
  }
  const online = [{ ...ITEMS.home, exact: true }, ITEMS.orders, ITEMS.inventory, ITEMS.bulk, ITEMS.earnings];
  if (mode === "ONLINE") return [{ items: online }, { items: [ITEMS.invoices, ITEMS.settings, ITEMS.help] }];
  const restaurant = restaurantLinks(plan, "owner");
  if (mode === "BILLING") {
    const stock = multiBranch ? [{ ...ITEMS.stock, exact: true }, ITEMS.transfers] : [ITEMS.stock];
    return [...(restaurant.length ? [{ title: "Restaurant", items: restaurant }] : []), { title: "Billing", items: billing(true) }, { title: "Shop", items: [...stock, ITEMS.accounts, ITEMS.branches, ITEMS.invoices, ITEMS.settings, ITEMS.help] }];
  }
  return [
    { title: "Online", items: online },
    ...(restaurant.length ? [{ title: "Restaurant", items: restaurant }] : []),
    { title: "Billing", items: billing(true) },
    { title: "Shop", items: [ITEMS.accounts, ITEMS.invoices, ITEMS.settings, ITEMS.help] },
  ];
}

export function ShopChrome({
  shop,
  shops,
  ownerName,
  plan = { free: false, inventory: true, accounts: true },
  cashier = false,
  staff = { bill: true, stock: false },
  branch = null,
  refer = false,
  children,
}: {
  shop: { id: string; name: string; acceptingOrders: boolean; isActive: boolean; approvalStatus: string; agreementSigned: boolean; mode: Mode; ownMenu?: boolean };
  shops: { id: string; name: string }[];
  ownerName: string;
  plan?: ShopPlanInfo;
  /** Billing-only shops: the branch being worked at, and (owners) the branches to switch between. */
  branch?: { current: string; name: string; list: { key: string; name: string }[] } | null;
  /** Outlet staff logins (not the owner): they see only what their login includes. */
  cashier?: boolean;
  staff?: StaffAccess;
  /** Refer & Earn is open (or the owner already joined). */
  refer?: boolean;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const router = useRouter();
  // Report slow moments noted on this phone, now that pages open again.
  useEffect(() => {
    noteSlowOpen();
    void reportSlow((notes) => api("/shop/slow", { body: { notes }, timeoutMs: 20_000 }));
  }, [path]);
  const [accepting, setAccepting] = useState(shop.acceptingOrders);
  const [collapsed, setCollapsed] = useState(false);
  const multiBranch = !!branch && branch.list.length > 1;
  const sections = webSections(shop.mode, cashier, !!shop.ownMenu, multiBranch, plan, staff);
  if (refer && !cashier) sections.push({ title: "Grow", items: [ITEMS.refer] });
  const branchLabel = multiBranch ? branch!.name : null;
  // Staff with inventory get bottom tabs on phones (billing staff use the billing tabs on each billing screen).
  const staffRestaurant = restaurantLinks(plan, staff);
  const staffNav =
    !staff.bill && (staff.wait || staff.kitchen)
      ? [...staffRestaurant, ...(staff.stock && plan.inventory ? staffStock(multiBranch) : [])]
      : staff.stock && plan.inventory
        ? [...(staff.bill ? [ITEMS.billing, ...staffRestaurant] : []), ...staffStock(multiBranch)]
        : staffRestaurant.length && staff.bill
          ? [ITEMS.billing, ...staffRestaurant]
          : [];
  // Owners of restaurants get Tables and Kitchen next to Billing on phones.
  const ownerNav = shop.mode === "ONLINE" ? NAV[shop.mode] : NAV[shop.mode].flatMap((i) => (i === ITEMS.billing ? [i, ...restaurantLinks(plan, "owner").filter((r) => r.href !== ITEMS.waiters.href)] : [i]));
  const nav = cashier ? staffNav : refer ? [...ownerNav, ITEMS.refer] : ownerNav;
  const online = shop.mode !== "BILLING" && !cashier;
  // Phones: up to 6 tabs; with more, the last slot becomes "More".
  const mobileMain = nav.length > MOBILE_SLOTS ? nav.slice(0, MOBILE_SLOTS - 1) : nav;
  const mobileMore = nav.length > MOBILE_SLOTS ? nav.slice(MOBILE_SLOTS - 1) : [];

  async function toggle(v: boolean) {
    setAccepting(v);
    try {
      await api("/shop/me", { method: "PATCH", body: { acceptingOrders: v } });
      toast.success(v ? "You're now accepting orders" : "Order intake paused");
    } catch (e) {
      setAccepting(!v);
      toast.error(errorMessage(e));
    }
  }

  async function switchShop(id: string) {
    await api("/shop/me", { method: "PATCH", body: { switchToShopId: id } });
    router.refresh();
  }

  async function switchBranch(key: string) {
    try {
      await api("/shop/branches/switch", { body: { branch: key } });
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    // A full page load, not an in-app page change: works even if this page came from an older version of the app.
    window.location.replace("/login/staff");
  }

  const isActive = (href: string) => (href === "/shop" ? path === "/shop" : path.startsWith(href));
  const webActive = (l: Link_) => (l.exact ? path === l.href : path.startsWith(l.href));

  return (
    <div className="min-h-dvh bg-muted/30 md:flex">
      {/* Web: dark sidebar, folded to icons with the menu button */}
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 flex-col bg-slate-900 text-slate-100 transition-[width] md:flex",
          collapsed ? "w-[4.5rem]" : "w-64",
        )}
      >
        <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            {cashier ? <Receipt className="size-5" /> : <Store className="size-5" />}
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate font-bold leading-tight">{shop.name}</span>
              <span className="block truncate text-xs opacity-70">{cashier ? `${staffRole(staff)} · ${ownerName}` : ownerName}</span>
            </span>
          )}
        </div>
        {branchLabel && (
          <div className="border-b border-slate-800 p-3">
            {cashier ? (
              <p title={branchLabel} className={cn("flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2.5 text-sm font-medium", collapsed && "justify-center px-0")}>
                <MapPin className="size-4 shrink-0 text-emerald-400" />
                {!collapsed && <span className="truncate">{branchLabel}</span>}
              </p>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  title="Switch branch"
                  className={cn("flex w-full items-center gap-2 rounded-lg bg-slate-800 px-3 py-2.5 text-left text-sm font-medium", collapsed && "justify-center px-0")}
                >
                  <MapPin className="size-4 shrink-0 text-emerald-400" />
                  {!collapsed && <span className="flex-1 truncate">{branchLabel}</span>}
                  {!collapsed && <ChevronsUpDown className="size-4 opacity-70" />}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuLabel>Working at</DropdownMenuLabel>
                  {branch!.list.map((b) => (
                    <DropdownMenuItem key={b.key} onClick={() => switchBranch(b.key)} className={cn(b.key === branch!.current && "font-semibold text-primary")}>
                      {b.name}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/shop/branches">Manage branches</Link>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
        <nav className="flex-1 space-y-4 overflow-y-auto p-3">
          {sections.map((sec, i) => (
            <div key={i} className="space-y-1">
              {sec.title && !collapsed && <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider uppercase opacity-50">{sec.title}</p>}
              {sec.items.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  title={n.label}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition",
                    collapsed && "justify-center px-0",
                    webActive(n) ? "bg-slate-800 text-white" : "opacity-75 hover:bg-slate-800/70 hover:opacity-100",
                  )}
                >
                  <n.icon className={cn("size-5 shrink-0", webActive(n) && "text-emerald-400")} />
                  {!collapsed && <span className="flex-1 truncate">{n.label}</span>}
                  {!collapsed && lockedBy(plan, n.href) && <Lock className="size-3.5 shrink-0 opacity-60" aria-label="Paid add-on" />}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="space-y-1 border-t border-slate-800 p-3">
          {plan.name && !cashier && (
            <Link
              href="/shop/plan"
              title={`${plan.name} plan`}
              className={cn("flex items-center gap-3 rounded-lg bg-emerald-500/15 px-3 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/25", collapsed && "justify-center px-0")}
            >
              <Sparkles className="size-5 shrink-0" />
              {!collapsed && <span className="truncate">{plan.free ? "Free plan · Upgrade" : `${plan.name} plan`}</span>}
            </Link>
          )}
          {shops.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                title="Switch shop"
                className={cn("flex w-full items-center gap-2 rounded-lg bg-slate-800 px-3 py-2.5 text-left text-sm font-medium", collapsed && "justify-center px-0")}
              >
                {collapsed ? <Store className="size-5" /> : <span className="flex-1 truncate">Switch shop</span>}
                {!collapsed && <ChevronsUpDown className="size-4 opacity-70" />}
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-56">
                {shops.map((s) => (
                  <DropdownMenuItem key={s.id} onClick={() => switchShop(s.id)} className={cn(s.id === shop.id && "font-semibold text-primary")}>
                    {s.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <button
            type="button"
            onClick={logout}
            title="Log out"
            className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm opacity-75 hover:bg-slate-800/70 hover:opacity-100", collapsed && "justify-center px-0")}
          >
            <LogOut className="size-5 shrink-0" />
            {!collapsed && <span>Log out</span>}
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 md:max-w-none md:px-6">
          <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Show menu" : "Hide menu"}>
            <Menu className="size-5" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 text-left md:hidden">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                {cashier ? <Receipt className="size-4" /> : <Store className="size-4" />}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm leading-tight font-bold">{shop.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {branchLabel ? `${branchLabel} · ` : ""}
                  {cashier ? `${staffRole(staff)} · ${ownerName}` : ownerName}
                </span>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {branchLabel && !cashier && (
                <>
                  <DropdownMenuLabel>Working at</DropdownMenuLabel>
                  {branch!.list.map((b) => (
                    <DropdownMenuItem key={b.key} onClick={() => switchBranch(b.key)} className={cn(b.key === branch!.current && "font-semibold text-primary")}>
                      <MapPin /> {b.name}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {shops.length > 1 && (
                <>
                  <DropdownMenuLabel>Switch shop</DropdownMenuLabel>
                  {shops.map((s) => (
                    <DropdownMenuItem key={s.id} onClick={() => switchShop(s.id)} className={cn(s.id === shop.id && "font-semibold text-primary")}>
                      {s.name}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {plan.name && !cashier && (
                <>
                  <DropdownMenuItem asChild>
                    <Link href="/shop/plan">
                      <Sparkles /> {plan.free ? "Free plan · Upgrade" : `${plan.name} plan`}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onClick={logout}>
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="ml-auto flex items-center gap-2">
            {online && (
              <label className="flex items-center gap-2 text-xs font-semibold">
                <span className={cn("hidden sm:inline", accepting ? "text-primary" : "text-muted-foreground")}>
                  {accepting ? "Accepting orders" : "Paused"}
                </span>
                <Switch checked={accepting} onCheckedChange={toggle} aria-label="Accepting orders" />
              </label>
            )}
            {cashier && (
              <Button asChild variant="ghost" size="icon" className="md:hidden" aria-label="Knowledge base">
                <Link href="/shop/help">
                  <BookOpen className="size-4" />
                </Link>
              </Button>
            )}
            {/* Managers get requests and alerts too. */}
            {(!cashier || staff.manage) && <NotificationBell sound />}
            {cashier && (
              <Button variant="ghost" size="sm" onClick={logout} className="md:hidden">
                <LogOut className="size-4" /> <span className="hidden sm:inline">Log out</span>
              </Button>
            )}
          </div>
        </div>
        {online && (!shop.isActive || shop.approvalStatus !== "APPROVED") && shop.agreementSigned && (
          <div className="bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
            {shop.approvalStatus !== "APPROVED"
              ? `Shop is ${shop.approvalStatus.toLowerCase()} — awaiting admin approval.`
              : "Shop is inactive — customers can't see it until the admin activates it."}
          </div>
        )}
      </header>
      {plan.kitchen && <KitchenPrintStation />}
      <main className={cn("mx-auto max-w-6xl px-4 pt-4 md:max-w-none md:px-6 md:pb-10", nav.length ? "pb-24" : "pb-6")}>{children}</main>
      </div>
      {nav.length > 0 && (
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
          <ul className="grid" style={{ gridTemplateColumns: `repeat(${mobileMain.length + (mobileMore.length ? 1 : 0)}, minmax(0, 1fr))` }}>
            {mobileMain.map((n) => (
              <li key={n.href}>
                <Link
                  href={n.href}
                  className={cn(
                    "flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold",
                    isActive(n.href) ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  <LinkIcon icon={n.icon} href={n.href} className="size-5" />
                  {n.label}
                </Link>
              </li>
            ))}
            {mobileMore.length > 0 && (
              <li>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className={cn(
                      "flex w-full flex-col items-center gap-0.5 py-2 text-[11px] font-semibold",
                      mobileMore.some((n) => isActive(n.href)) ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    <MoreHorizontal className="size-5" />
                    More
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" side="top" className="w-48">
                    {mobileMore.map((n) => (
                      <DropdownMenuItem key={n.href} asChild>
                        <Link href={n.href} className={cn(isActive(n.href) && "font-semibold text-primary")}>
                          <n.icon /> {n.label}
                        </Link>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )}
          </ul>
        </nav>
      )}
    </div>
  );
}

/** What a staff login is called in the header. */
function staffRole(s: StaffAccess) {
  if (s.manage) return "Manager";
  if (s.bill) return "Cashier";
  const parts = [s.wait && "Waiter", s.kitchen && "Kitchen", s.stock && "Store"].filter(Boolean);
  return parts.length ? parts.join(" / ") : "Staff";
}
