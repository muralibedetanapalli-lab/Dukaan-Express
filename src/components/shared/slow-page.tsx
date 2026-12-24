"use client";

import { useEffect, useRef, useState } from "react";
import { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { Loader2, WifiOff, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { noteSlow } from "@/lib/slow-log";

const SLOW_AFTER = 8_000;

/** Calls `onSlow` when something has been loading for 8 seconds, and notes how long it took in the end. */
function useSlow(active: boolean, path: string, onSlow: () => void) {
  const cb = useRef(onSlow);
  useEffect(() => {
    cb.current = onSlow;
  });
  useEffect(() => {
    if (!active) return;
    const id = `${Date.now()}-${path}`;
    const t0 = performance.now();
    let slow = false;
    const t = setTimeout(() => {
      slow = true;
      noteSlow({ id, what: "page", path, ms: performance.now() - t0, done: false });
      cb.current();
    }, SLOW_AFTER);
    return () => {
      clearTimeout(t);
      if (slow) noteSlow({ id, what: "page", path, ms: performance.now() - t0, done: true });
    };
  }, [active, path]);
}

/** Loading screen of the shop pages. If nothing arrives for a while it says so and offers a way out. */
export function PageLoading() {
  const path = usePathname();
  const [slow, setSlow] = useState(false);
  useSlow(true, path, () => setSlow(true));
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      {slow && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <WifiOff className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 font-semibold">The internet is slow. Still loading…</span>
          <Button size="sm" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      )}
      <Skeleton className="h-10 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-20 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** Icon inside a menu <Link>: turns into a spinner while the tapped page hasn't opened yet. */
export function LinkIcon({ icon: Icon, href, className }: { icon: LucideIcon; href: string; className?: string }) {
  const { pending } = useLinkStatus();
  useSlow(pending, href, () =>
    toast.warning("The internet is slow. The page hasn't opened yet.", {
      id: "slow-page",
      duration: 15_000,
      action: { label: "Try again", onClick: () => window.location.assign(href) },
    }),
  );
  return pending ? <Loader2 className={`${className ?? ""} animate-spin`} /> : <Icon className={className} />;
}
