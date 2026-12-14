import { z } from "zod";
import { zPhone } from "@/server/http";

// Kept apart from khata.ts: billing.ts needs these when it loads, and khata.ts imports billing (through branches).

export const PAY_MODES = ["CASH", "UPI", "CARD", "OTHER"] as const;
export type KhataPayMode = (typeof PAY_MODES)[number];

export const zOptPhone = z.union([z.literal(""), zPhone]).nullable().optional();

export const zBillKhata = z.object({
  /** Known customer (from the device's cached list). */
  customerId: z.string().max(40).nullable().optional(),
  /** New customer added at the counter (maybe offline): matched by mobile, else created. */
  name: z.string().trim().min(1).max(60),
  phone: zOptPhone,
  /** Part paid now; the rest goes on khata. */
  paidNow: z.number().int().min(0).max(100_000_000).default(0),
  paidMode: z.enum(PAY_MODES).default("CASH"),
});
export type BillKhata = z.infer<typeof zBillKhata>;
