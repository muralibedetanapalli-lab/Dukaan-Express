import "server-only";
import type { DbOrTx } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import type { Prisma } from "@/generated/prisma/client";
import type { BillEventType } from "@/lib/bill-checks";

export type BillEventInput = {
  shopId: string;
  branchId: string | null;
  type: BillEventType;
  billId?: string | null;
  billNumber?: number | null;
  tableOrderId?: string | null;
  requestId?: string | null;
  amount?: number | null;
  reason?: string | null;
  details?: unknown;
  /** Worth a look by the owner. */
  flagged?: boolean;
  clientRef?: string | null;
  occurredAt?: Date;
};

const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/**
 * Write to the shop's activity record. Pass the transaction that makes the change: if this can't be written, the
 * change doesn't happen either. The database refuses edits and deletes afterwards.
 */
export async function recordBillEvents(client: DbOrTx, user: Pick<SessionUser, "id" | "name">, events: BillEventInput[]) {
  if (!events.length) return;
  await client.billEvent.createMany({
    skipDuplicates: true, // sent again by the device (same clientRef)
    data: events.map(({ details, occurredAt = new Date(), ...e }) => ({
      ...e,
      details: (details ?? undefined) as Prisma.InputJsonValue | undefined,
      occurredAt,
      businessDate: day(occurredAt),
      staffId: user.id,
      staffName: user.name ?? null,
    })),
  });
}
