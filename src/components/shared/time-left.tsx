"use client";

import { useEffect, useState } from "react";

const text = (ms: number) => {
  if (ms <= 0) return "Ended";
  const h = Math.floor(ms / 3600_000);
  const d = Math.floor(h / 24);
  const n = (x: number, u: string) => `${x} ${u}${x === 1 ? "" : "s"}`;
  if (d > 0) return `${n(d, "day")}${h % 24 ? ` ${n(h % 24, "hour")}` : ""} left`;
  if (h > 0) return `${n(h, "hour")} left`;
  return `${n(Math.max(1, Math.floor(ms / 60_000)), "minute")} left`;
};

/** "2 days 5 hours left", kept up to date. `now` is the server's time, so the first paint matches. */
export function TimeLeft({ until, now }: { until: string; now: string }) {
  const [at, setAt] = useState(() => new Date(now).getTime());
  useEffect(() => {
    const t = setInterval(() => setAt(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return <>{text(new Date(until).getTime() - at)}</>;
}
