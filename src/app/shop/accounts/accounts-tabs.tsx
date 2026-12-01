"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

export function AccountsTabs() {
  const path = usePathname();
  const tabs = [
    { href: "/shop/accounts", label: "Profit & loss", icon: BarChart3, on: path === "/shop/accounts" },
    { href: "/shop/accounts/expenses", label: "Expenses", icon: Wallet, on: path.startsWith("/shop/accounts/expenses") },
  ];
  return (
    <nav className="flex gap-1.5">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold",
            t.on ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted",
          )}
        >
          <t.icon className="size-4" /> {t.label}
        </Link>
      ))}
    </nav>
  );
}
