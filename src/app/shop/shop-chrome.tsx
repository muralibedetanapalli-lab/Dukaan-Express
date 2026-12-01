"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Boxes, Calculator, ClipboardList, IndianRupee, LayoutDashboard, LogOut, MoreHorizontal, Receipt, Settings, Store, Warehouse } from "lucide-react";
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
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";

type Mode = "ONLINE" | "BILLING" | "BOTH";
const ITEMS = {
  home: { href: "/shop", label: "Home", icon: LayoutDashboard },
  orders: { href: "/shop/orders", label: "Orders", icon: ClipboardList },
  billing: { href: "/shop/billing", label: "Billing", icon: Receipt },
  inventory: { href: "/shop/inventory", label: "Inventory", icon: Boxes },
  // Billing-only shops: their own simple inventory (categories → items) and accounts (expenses, P&L).
  stock: { href: "/shop/stock", label: "Inventory", icon: Boxes },
  accounts: { href: "/shop/accounts", label: "Accounts", icon: Calculator },
  bulk: { href: "/shop/bulk", label: "Bulk", icon: Warehouse },
  earnings: { href: "/shop/earnings", label: "Earnings", icon: IndianRupee },
  settings: { href: "/shop/settings", label: "Settings", icon: Settings },
};
/** What the shop panel shows depends on how the shop uses Dukaan: online orders, counter billing or both. */
const NAV: Record<Mode, (typeof ITEMS)[keyof typeof ITEMS][]> = {
  ONLINE: [ITEMS.home, ITEMS.orders, ITEMS.inventory, ITEMS.bulk, ITEMS.earnings, ITEMS.settings],
  BILLING: [ITEMS.billing, ITEMS.stock, ITEMS.accounts, ITEMS.settings],
  BOTH: [ITEMS.home, ITEMS.orders, ITEMS.billing, ITEMS.inventory, ITEMS.accounts, ITEMS.bulk, ITEMS.earnings, ITEMS.settings],
};
const MOBILE_SLOTS = 6;

export function ShopChrome({
  shop,
  shops,
  ownerName,
  cashier = false,
  children,
}: {
  shop: { id: string; name: string; acceptingOrders: boolean; isActive: boolean; approvalStatus: string; agreementSigned: boolean; mode: Mode };
  shops: { id: string; name: string }[];
  ownerName: string;
  /** Cashiers only see billing. */
  cashier?: boolean;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const router = useRouter();
  const [accepting, setAccepting] = useState(shop.acceptingOrders);
  const nav = cashier ? [] : NAV[shop.mode];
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

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login/staff");
    router.refresh();
  }

  const isActive = (href: string) => (href === "/shop" ? path === "/shop" : path.startsWith(href));

  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 text-left">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                {cashier ? <Receipt className="size-4" /> : <Store className="size-4" />}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm leading-tight font-bold">{shop.name}</span>
                <span className="block text-xs text-muted-foreground">{cashier ? `Cashier · ${ownerName}` : ownerName}</span>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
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
              <DropdownMenuItem onClick={logout}>
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <nav className="ml-4 hidden items-center gap-0.5 md:flex">
            {nav.map((n) => (
              <Button key={n.href} asChild variant="ghost" size="sm" className={cn(isActive(n.href) && "bg-secondary text-primary")}>
                <Link href={n.href} title={n.label}>
                  <n.icon /> <span className={cn(nav.length > 6 && "hidden lg:inline")}>{n.label}</span>
                </Link>
              </Button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {online && (
              <label className="flex items-center gap-2 text-xs font-semibold">
                <span className={cn("hidden sm:inline", accepting ? "text-primary" : "text-muted-foreground")}>
                  {accepting ? "Accepting orders" : "Paused"}
                </span>
                <Switch checked={accepting} onCheckedChange={toggle} aria-label="Accepting orders" />
              </label>
            )}
            {cashier ? (
              <Button variant="ghost" size="sm" onClick={logout}>
                <LogOut className="size-4" /> <span className="hidden sm:inline">Log out</span>
              </Button>
            ) : (
              <NotificationBell sound />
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
      <main className={cn("mx-auto max-w-6xl px-4 pt-4 md:pb-10", nav.length ? "pb-24" : "pb-6")}>{children}</main>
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
                  <n.icon className="size-5" />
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
