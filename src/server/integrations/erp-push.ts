import "server-only";

/**
 * Ask Veloft One to pull the Dukaan feeds now (e.g. a new organization or a paid plan), instead of waiting for its
 * 6-hourly job. Fire and forget: the scheduled sync still picks everything up if this call fails.
 * ERP contract: POST {ERP_URL}/api/integrations/dukaan/push, "Authorization: Bearer <ERP_API_KEY>".
 */
export function pushToErp(reason: string) {
  const base = process.env.ERP_URL?.trim();
  const key = process.env.ERP_API_KEY?.trim();
  if (!base || !key || process.env.NODE_ENV === "test") return;
  // Give the current transaction a moment to be visible to the ERP's read.
  setTimeout(() => {
    fetch(new URL("/api/integrations/dukaan/push", base), {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ reason }),
      signal: AbortSignal.timeout(60_000),
    })
      .then((r) => {
        if (!r.ok && r.status !== 202) console.warn(`[erp] push (${reason}) answered ${r.status}`);
      })
      .catch((e) => console.warn(`[erp] push (${reason}) failed`, e instanceof Error ? e.message : e));
  }, 1500);
}
