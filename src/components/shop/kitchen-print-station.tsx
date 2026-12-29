"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api-client";
import { KOT_SENT, kotPrintsItself, printTicket, setKotStation, type KotPrint } from "@/lib/pos/kot";

const EVERY = 4000;
const TOAST = "kitchen-printer";

/**
 * In the PC app with a kitchen printer set to print by itself: prints every new kitchen ticket of the outlet, whoever
 * sent it (e.g. a waiter's phone), on whichever screen the PC is showing. The server hands each ticket to one PC at a
 * time, and gives it out again if it didn't print.
 */
export function KitchenPrintStation() {
  useEffect(() => {
    let running = false;
    let stopped = false;
    const printed = new Set<string>(); // printed, but the server may not have heard yet
    async function run() {
      if (running || stopped || !kotPrintsItself()) return;
      running = true;
      try {
        let done: { id: string; printed: boolean } | undefined;
        for (let i = 0; i < 30 && !stopped; i++) {
          const { next }: { next: { id: string; ticket: KotPrint } | null } = await api("/shop/kitchen/print", { method: "POST", body: { done } });
          setKotStation({ checkedAt: Date.now(), ...(!next && done?.printed !== false ? { problem: null } : {}) });
          if (!next) break;
          done = { id: next.id, printed: true };
          if (printed.has(next.id)) continue;
          try {
            await printTicket(next.ticket);
            printed.add(next.id);
            setKotStation({ printed: `KOT ${next.ticket.number} (${next.ticket.tableName})`, problem: null });
            toast.dismiss(TOAST);
          } catch (e) {
            done.printed = false;
            setKotStation({ problem: `KOT ${next.ticket.number}: ${errorMessage(e)}` });
            toast.error(`KOT ${next.ticket.number} (${next.ticket.tableName}) is waiting for the kitchen printer`, {
              id: TOAST,
              description: `${errorMessage(e)} It prints by itself once the printer is back.`,
              duration: Infinity,
            });
          }
        }
      } catch (e) {
        // The next round tries again; Printer & settings says what's wrong meanwhile.
        setKotStation({ problem: e instanceof ApiError ? e.message : "No internet just now. Tickets print once it's back." });
      } finally {
        running = false;
      }
    }
    const now = () => void run();
    const t = setInterval(now, EVERY);
    window.addEventListener(KOT_SENT, now);
    now();
    return () => {
      stopped = true;
      clearInterval(t);
      window.removeEventListener(KOT_SENT, now);
    };
  }, []);
  return null;
}
