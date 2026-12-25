"use client";

import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/misc";

const KEY = "dx_reloaded";

/** Part of the app didn't download: weak internet, or a new version was released while the page was open. */
const missingFile = (e: Error) => e.name === "ChunkLoadError" || /loading (css )?chunk|dynamically imported module|importing a module script/i.test(e.message);

export default function ErrorBoundary({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
    if (!missingFile(error)) return;
    // A fresh copy of the page fixes this. Only once a minute, so a page that stays broken doesn't reload forever.
    try {
      if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      return;
    }
    window.location.reload();
  }, [error]);
  return (
    <div className="mx-auto max-w-lg px-4 py-20">
      <EmptyState
        icon={AlertTriangle}
        title="Something went wrong"
        description={`We couldn't load this page. ${error.digest ? `(ref ${error.digest})` : ""}`}
        action={<Button onClick={() => window.location.reload()}>Try again</Button>}
      />
    </div>
  );
}
