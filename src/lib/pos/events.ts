"use client";

import { api } from "@/lib/api-client";
import type { DeviceEventType } from "@/lib/bill-checks";
import { isRefused } from "./sync";
import { newClientId } from "./store";

/**
 * Things that happen only on this device and matter to the owner (a hold removed, a bill printed again…). Kept here
 * until they reach the server, so they aren't lost without internet.
 */
export type DeviceEvent = {
  clientRef: string;
  type: DeviceEventType;
  at: string;
  branchId?: string | null;
  billRef?: string | null;
  tableOrderId?: string | null;
  amount?: number | null;
  items?: { name: string; quantity: number; unitPrice: number }[];
  note?: string | null;
};

const KEY = "dx_pos_events";
const load = (): Record<string, DeviceEvent[]> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
};
function store(shopId: string, list: DeviceEvent[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...load(), [shopId]: list }));
  } catch {
    /* full or unavailable */
  }
}

export function logEvent(shopId: string, e: Omit<DeviceEvent, "clientRef" | "at">) {
  store(shopId, [...(load()[shopId] ?? []), { ...e, clientRef: newClientId(), at: new Date().toISOString() }]);
  void flushEvents(shopId);
}

let sending = false;
export async function flushEvents(shopId: string) {
  if (sending || !navigator.onLine) return;
  const list = (load()[shopId] ?? []).slice(0, 100);
  if (!list.length) return;
  sending = true;
  const done = new Set<string>();
  const post = (events: DeviceEvent[]) => api("/shop/billing/events", { body: { events }, timeoutMs: 20_000 });
  try {
    await post(list);
    list.forEach((e) => done.add(e.clientRef));
  } catch (e) {
    // One the server can't read mustn't hold back the rest.
    if (isRefused(e)) {
      for (const one of list) {
        try {
          await post([one]);
          done.add(one.clientRef);
        } catch (err) {
          if (!isRefused(err)) break;
          done.add(one.clientRef);
        }
      }
    }
  } finally {
    sending = false;
  }
  if (done.size) store(shopId, (load()[shopId] ?? []).filter((e) => !done.has(e.clientRef)));
}

/** Window event: a table was freed after its screen was already left, so the floor should look again. */
export const TABLES_CHANGED = "dx-tables-changed";
