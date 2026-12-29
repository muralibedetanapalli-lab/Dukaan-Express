import "server-only";
import type { Prisma } from "@/generated/prisma/client";

/** The outlet's next ticket number for the day. Others wanting one wait until this transaction ends, so no two match. */
export async function nextKotNumber(tx: Prisma.TransactionClient, shopId: string, branchKey: string, businessDate: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`kot:${shopId}:${branchKey}`}, 0))`;
  const last = await tx.kot.aggregate({ where: { shopId, branchKey, businessDate }, _max: { number: true } });
  return (last._max.number ?? 0) + 1;
}
