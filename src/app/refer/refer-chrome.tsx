"use client";

import Link from "next/link";
import { ArrowLeft, Gift, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationBell } from "@/components/shared/notification-bell";
import { api } from "@/lib/api-client";

export function ReferChrome({ name, back, children }: { name: string; back: { href: string; label: string } | null; children: React.ReactNode }) {
  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.replace("/login/staff");
  }
  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          {back && (
            <Button asChild variant="ghost" size="icon" aria-label={back.label}>
              <Link href={back.href}>
                <ArrowLeft className="size-5" />
              </Link>
            </Button>
          )}
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Gift className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-tight font-bold">Refer &amp; Earn</span>
            <span className="block truncate text-xs text-muted-foreground">{name}</span>
          </span>
          <NotificationBell />
          {!back && (
            <Button variant="ghost" size="icon" onClick={logout} aria-label="Log out">
              <LogOut className="size-4" />
            </Button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pt-4 pb-10">{children}</main>
    </div>
  );
}
