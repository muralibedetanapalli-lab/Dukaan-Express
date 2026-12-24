/**
 * Slow moments in the Partner app (the internet stalls, or the server takes long). A stalled request never reaches
 * the server, so the phone notes it and reports it once the connection is back. Shown in Admin → Audit log.
 */
export type SlowNote = { id: string; at: string; what: "page" | "request"; path: string; ms: number; done: boolean; online: boolean; net: string | null };

const KEY = "dx_slow";
const read = (): SlowNote[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const write = (v: SlowNote[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(v.slice(-20)));
  } catch {
    /* storage unavailable */
  }
};

/** Note a slow moment, or update one already noted (same id). `done`: it finished by itself. */
export function noteSlow(n: Pick<SlowNote, "id" | "what" | "path" | "ms" | "done">) {
  const list = read();
  const old = list.find((x) => x.id === n.id);
  const net = (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType ?? null;
  const next: SlowNote = { at: new Date(Date.now() - n.ms).toISOString(), online: navigator.onLine, net, ...old, ...n, path: n.path.slice(0, 200), ms: Math.round(n.ms) };
  write([...list.filter((x) => x.id !== n.id), next]);
}

/** Note that opening this page (or the app) took long before anything came back. */
export function noteSlowOpen() {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (!nav || nav.responseStart < 6_000) return;
  const id = `open-${Math.round(performance.timeOrigin)}`;
  if (opened === id) return;
  opened = id;
  noteSlow({ id, what: "page", path: `${location.pathname} (opening)`, ms: nav.responseStart, done: true });
}
let opened = "";

let sending = false;
/** Send the notes; they stay on the phone if that fails. */
export async function reportSlow(post: (notes: SlowNote[]) => Promise<unknown>) {
  const list = read();
  if (sending || !list.length || !navigator.onLine) return;
  sending = true;
  try {
    await post(list);
    const sent = new Set(list.map((n) => n.id));
    write(read().filter((n) => !sent.has(n.id)));
  } catch {
    /* next time */
  } finally {
    sending = false;
  }
}
