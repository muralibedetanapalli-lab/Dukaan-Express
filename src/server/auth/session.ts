import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { ROLE_HOME, SESSION_COOKIE, signSession, verifySession, type Role } from "./jwt";

export interface SessionUser {
  id: string;
  role: Role;
  name: string | null;
  email: string | null;
  phone: string | null;
  customerId: string | null;
  shopOwnerId: string | null;
  dealerId: string | null;
  riderId: string | null;
  /** Cashiers: the one shop they bill for. */
  cashierShopId: string | null;
  /** Cashiers: the branch they bill at (null = the shop's main branch). */
  cashierBranchId: string | null;
  /** Outlet staff: what their login can do (owners can do everything). */
  staffCanBill: boolean;
  staffCanStock: boolean;
  /** Waiter login: takes table orders. */
  staffCanWait: boolean;
  /** Kitchen login: works the kitchen screen (KOT). */
  staffCanKitchen: boolean;
  /** Manager login: approves within a limit and checks shifts at their outlet. */
  staffCanManage: boolean;
}

/** Resolve the current user from the session cookie (validated against the DB). */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies();
  return resolveToken(jar.get(SESSION_COOKIE)?.value);
});

export async function resolveToken(token: string | undefined): Promise<SessionUser | null> {
  const claims = await verifySession(token);
  if (!claims) return null;
  const user = await db.user.findUnique({
    where: { id: claims.sub },
    include: {
      customer: { select: { id: true } },
      shopOwner: { select: { id: true } },
      dealer: { select: { id: true } },
      rider: { select: { id: true } },
      shopStaff: { select: { shopId: true, branchId: true, canBill: true, canStock: true, canWait: true, canKitchen: true, canManage: true } },
    },
  });
  if (!user || user.deletedAt || user.status !== "ACTIVE") return null;
  if (user.sessionVersion !== claims.sv || user.role !== claims.role) return null;
  return {
    id: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
    phone: user.phone,
    customerId: user.customer?.id ?? null,
    shopOwnerId: user.shopOwner?.id ?? null,
    dealerId: user.dealer?.id ?? null,
    riderId: user.rider?.id ?? null,
    cashierShopId: user.shopStaff?.shopId ?? null,
    cashierBranchId: user.shopStaff?.branchId ?? null,
    staffCanBill: user.shopStaff?.canBill ?? false,
    staffCanStock: user.shopStaff?.canStock ?? false,
    staffCanWait: user.shopStaff?.canWait ?? false,
    staffCanKitchen: user.shopStaff?.canKitchen ?? false,
    staffCanManage: user.shopStaff?.canManage ?? false,
  };
}

/** Where a signed-in user belongs, or null when their login can't open its own area (that area would send them back to log in). */
export function signedInHome(user: SessionUser | null): string | null {
  if (!user) return null;
  if (user.role === "DEALER" && !user.dealerId) return null;
  if (user.role === "RIDER" && !user.riderId) return null;
  return ROLE_HOME[user.role];
}

/** For login and signup pages: someone already signed in goes to their home. */
export async function skipIfSignedIn() {
  const home = signedInHome(await getSessionUser());
  if (home) redirect(home);
}

export async function createSessionCookie(user: { id: string; role: Role; sessionVersion: number; name: string | null }) {
  const ttl = env().SESSION_TTL_HOURS;
  const token = await signSession({ sub: user.id, role: user.role, sv: user.sessionVersion, name: user.name }, ttl);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ttl * 3600,
  });
  return token;
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
