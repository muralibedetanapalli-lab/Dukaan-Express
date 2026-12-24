"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BadgeCheck, Bike, BookOpen, Gift, Handshake, IndianRupee, LayoutDashboard, LogOut, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/shared/notification-bell";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dealer", label: "Home", icon: LayoutDashboard },
  { href: "/dealer/shops", label: "Shops", icon: Store },
  { href: "/dealer/riders", label: "Riders", icon: Bike },
  { href: "/dealer/payouts", label: "Payout approvals", short: "Approvals", icon: BadgeCheck },
  { href: "/dealer/earnings", label: "My earnings", short: "Earnings", icon: IndianRupee },
  { href: "/dealer/help", label: "Knowledge base", short: "Help", icon: BookOpen },
];

export function DealerChrome({ name, regions, pending, ridersToVerify = 0, channel = false, refer = false, children }: { name: string; regions: string[]; pending: number; ridersToVerify?: number; channel?: boolean; refer?: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    // A full page load, not an in-app page change: works even if this page came from an older version of the app.
    window.location.replace("/login/staff");
  }

  const isActive = (href: string) => (href === "/dealer" ? path === "/dealer" : path.startsWith(href));
  const badge = (href: string) =>
    (href === "/dealer/payouts" && pending > 0) || (href === "/dealer/riders" && ridersToVerify > 0) ? <span className="grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-bold text-white">{href === "/dealer/riders" ? ridersToVerify : pending}</span> : null;

  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 text-left">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                <Handshake className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm leading-tight font-bold">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">{channel ? "Channel Partner" : "Dealer"} · {regions.length ? regions.join(", ") : "Area set by first shop"}</span>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel>Regions</DropdownMenuLabel>
              <p className="px-2 pb-1.5 text-xs text-muted-foreground">{regions.length ? regions.join(", ") : "Your first shop's pincode becomes your area"}</p>
              <DropdownMenuSeparator />
              {refer && (
                <DropdownMenuItem asChild>
                  <Link href="/refer">
                    <Gift /> Refer &amp; Earn
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={logout}>
                <LogOut /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <nav className="ml-6 hidden items-center gap-1 md:flex">
            {NAV.map((n) => (
              <Button key={n.href} asChild variant="ghost" size="sm" className={cn(isActive(n.href) && "bg-secondary text-primary")}>
                <Link href={n.href}>
                  <n.icon /> {n.label} {badge(n.href)}
                </Link>
              </Button>
            ))}
          </nav>
          <div className="ml-auto">
            <NotificationBell />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pt-4 pb-24 md:pb-10">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
        <ul className="grid grid-cols-6">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className={cn("relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold", isActive(n.href) ? "text-primary" : "text-muted-foreground")}>
                <n.icon className="size-5" />
                {n.short ?? n.label}
                <span className="absolute top-1 left-1/2 ml-2">{badge(n.href)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
