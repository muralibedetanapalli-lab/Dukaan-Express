import "server-only";
import { badRequest, conflict, notFound } from "@/server/errors";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Who sits where. A table seats several parties while it has seats left (T7-A, T7-B…), and one party can have several
 * tables (T2+T3). Seats are taken inside a transaction that locks the tables first, so two phones can't both get the
 * last ones. Seats are given back when the party leaves; the rows stay as history.
 */
type Tx = Prisma.TransactionClient;
type Outlet = { shopId: string; branchId: string | null };
export type LockedTable = { id: string; name: string; seats: number };

/** Lock tables of this outlet, always in the same order. */
export async function lockTables(tx: Tx, o: Outlet, ids: string[]): Promise<LockedTable[]> {
  const want = [...new Set(ids)];
  if (!want.length) return [];
  const rows = await tx.$queryRaw<LockedTable[]>`
    SELECT "id", "name", "seats" FROM "DiningTable"
    WHERE "id" = ANY(${want}) AND "shopId" = ${o.shopId} AND "branchId" IS NOT DISTINCT FROM ${o.branchId}::text AND "deletedAt" IS NULL
    ORDER BY "id" FOR UPDATE`;
  if (rows.length !== want.length) throw notFound("Table");
  return want.map((id) => rows.find((r) => r.id === id)!);
}

const seatWord = (n: number) => `${n} seat${n === 1 ? "" : "s"}`;
const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + letter(i % 26));

const taken = (tx: Tx, tableIds: string[], exceptOrder: string) =>
  tx.tableSeating.findMany({ where: { tableId: { in: tableIds }, endedAt: null, orderId: { not: exceptOrder } }, include: { order: { select: { id: true, party: true, tableName: true } } } });

/**
 * Give a party its seats. One table: as many seats as guests (all that's left when the number isn't known), next to
 * other parties if there's room. Several tables: all of them whole, and nobody else may be sitting there.
 * `extra` (counter or owner) allows more guests than seats. The tables must be locked already.
 */
export async function seatParty(tx: Tx, p: { shopId: string; orderId: string; tables: LockedTable[]; guests: number | null; extra: boolean }) {
  const others = await taken(tx, p.tables.map((t) => t.id), p.orderId);
  const [first] = p.tables;
  let seats: number[];
  if (p.tables.length === 1) {
    const used = others.reduce((s, x) => s + x.seats, 0);
    const free = Math.max(0, first.seats - used);
    if (others.length && !free && !p.extra) throw conflict(`${first.name} is full. It already has an open order`);
    const need = p.guests ?? Math.max(1, others.length ? free : first.seats);
    if (need > free && !p.extra) {
      throw conflict(others.length ? `${first.name} has only ${seatWord(free)} free` : `${first.name} has ${seatWord(first.seats)}. Join another table for ${need} guests, or let the counter add chairs`);
    }
    seats = [need];
  } else {
    const busy = p.tables.find((t) => others.some((x) => x.tableId === t.id));
    if (busy) throw conflict(`${busy.name} has other guests. Only free tables can be joined`);
    const total = p.tables.reduce((s, t) => s + t.seats, 0);
    if (p.guests && p.guests > total && !p.extra) throw conflict(`These tables have ${seatWord(total)} for ${p.guests} guests. Add another table, or let the counter add chairs`);
    seats = p.tables.map((t) => t.seats);
  }
  const used = new Set(others.filter((x) => x.tableId === first.id).map((x) => x.order.party));
  let i = 0;
  while (used.has(letter(i))) i++;
  await tx.tableOrder.update({ where: { id: p.orderId }, data: { tableId: first.id, party: letter(i), partyShown: false } });
  await tx.tableSeating.createMany({ data: p.tables.map((t, n) => ({ shopId: p.shopId, orderId: p.orderId, tableId: t.id, tableName: t.name, seats: seats[n], main: n === 0 })) });
  await nameParties(tx, p.tables.map((t) => t.id));
}

/** More tables for a party that is already seated. They must be free, and are taken whole. */
export async function joinTables(tx: Tx, p: { shopId: string; orderId: string; tables: LockedTable[] }) {
  const all = await tx.tableSeating.findMany({ where: { tableId: { in: p.tables.map((t) => t.id) }, endedAt: null } });
  const busy = p.tables.find((t) => all.some((x) => x.tableId === t.id));
  if (busy) throw conflict(all.some((x) => x.orderId === p.orderId) ? `${busy.name} is already part of this order` : `${busy.name} has other guests. Only free tables can be joined`);
  await tx.tableSeating.createMany({ data: p.tables.map((t) => ({ shopId: p.shopId, orderId: p.orderId, tableId: t.id, tableName: t.name, seats: t.seats, main: false })) });
  await nameParties(tx, p.tables.map((t) => t.id));
}

/** Give one of a party's tables back. The guests must still fit on the rest. */
export async function unjoinTable(tx: Tx, p: { orderId: string; tableId: string; guests: number | null; extra: boolean }) {
  const mine = await tx.tableSeating.findMany({ where: { orderId: p.orderId, endedAt: null }, orderBy: [{ main: "desc" }, { startedAt: "asc" }] });
  const gone = mine.find((x) => x.tableId === p.tableId);
  if (!gone) throw notFound("Table");
  const rest = mine.filter((x) => x !== gone);
  if (!rest.length) throw badRequest("This is the party's only table. Move them instead");
  const left = rest.reduce((s, x) => s + x.seats, 0);
  if (p.guests && p.guests > left && !p.extra) throw conflict(`${p.guests} guests don't fit without ${gone.tableName}: the rest has ${seatWord(left)}. Change the number of guests first`);
  await tx.tableSeating.update({ where: { id: gone.id }, data: { endedAt: new Date() } });
  if (gone.main) {
    await tx.tableSeating.update({ where: { id: rest[0].id }, data: { main: true } });
    await tx.tableOrder.update({ where: { id: p.orderId }, data: { tableId: rest[0].tableId, party: "A", partyShown: false } });
  }
  await nameParties(tx, rest.map((x) => x.tableId).filter((x): x is string => !!x));
}

/** The number of guests changed: take or give back seats to match. The party's tables must be locked already. */
export async function resizeParty(tx: Tx, p: { orderId: string; tables: LockedTable[]; guests: number | null; extra: boolean }) {
  const mine = await tx.tableSeating.findMany({ where: { orderId: p.orderId, endedAt: null } });
  if (!mine.length) return; // takeaway
  if (mine.length > 1) {
    const total = mine.reduce((s, x) => s + x.seats, 0);
    if (p.guests && p.guests > total && !p.extra) throw conflict(`These tables have ${seatWord(total)} for ${p.guests} guests. Add another table, or let the counter add chairs`);
    return;
  }
  const t = p.tables.find((x) => x.id === mine[0].tableId);
  if (!t) return;
  const used = (await taken(tx, [t.id], p.orderId)).reduce((s, x) => s + x.seats, 0);
  const room = Math.max(0, t.seats - used);
  if (p.guests && p.guests > room && !p.extra) throw conflict(`${t.name} has room for ${room} here. Join another table, or let the counter add chairs`);
  await tx.tableSeating.update({ where: { id: mine[0].id }, data: { seats: p.guests ?? Math.max(1, room) } });
}

/** The party left (or was moved): its seats are free. */
export const freeSeats = (tx: Tx, orderId: string) => tx.tableSeating.updateMany({ where: { orderId, endedAt: null }, data: { endedAt: new Date() } });

/**
 * Names on orders and on tickets still in the kitchen: "T7" alone, "T7-A" / "T7-B" once shared (kept until they leave),
 * "T2+T3" joined. Tickets already served or cancelled keep the name they had.
 */
async function nameParties(tx: Tx, tableIds: string[]) {
  const orders = await tx.tableOrder.findMany({
    where: { seatings: { some: { tableId: { in: tableIds }, endedAt: null } } },
    include: { seatings: { where: { endedAt: null }, orderBy: [{ main: "desc" }, { startedAt: "asc" }, { tableName: "asc" }] } },
    orderBy: { id: "asc" },
  });
  for (const o of orders) {
    const main = o.seatings.find((s) => s.main) ?? o.seatings[0];
    const shown = o.partyShown || orders.some((x) => x.id !== o.id && x.seatings.some((s) => s.tableId === main.tableId));
    const name = [`${main.tableName}${shown && o.party ? `-${o.party}` : ""}`, ...o.seatings.filter((s) => s !== main).map((s) => s.tableName)].join("+");
    if (name === o.tableName && shown === o.partyShown) continue;
    await tx.tableOrder.update({ where: { id: o.id }, data: { tableName: name, partyShown: shown } });
    await tx.kot.updateMany({ where: { orderId: o.id, status: { in: ["NEW", "PREPARING", "READY"] } }, data: { tableName: name } });
  }
}
