import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";
import { ROLE_HOME, SESSION_COOKIE, signSession, type Role } from "@/server/auth/jwt";
import { signedInHome, type SessionUser } from "@/server/auth/session";

const open = async (path: string, role: Role) => {
  const token = await signSession({ sub: "u1", role, sv: 0 }, 1);
  const res = await proxy(new NextRequest(`https://app.test${path}`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }));
  return res.headers.get("location");
};
const user = (u: Partial<SessionUser>) => u as SessionUser;

describe("a login revoked in the database", () => {
  // The proxy can't tell a revoked login from a good one, so it must never send anyone away from these pages.
  it.each(Object.keys(ROLE_HOME) as Role[])("%s can always reach the login and signup pages", async (role) => {
    for (const p of ["/login", "/login/staff?next=/shop", "/signup", "/rider-signup", "/partner-signup", "/refer-signup"]) expect(await open(p, role)).toBeNull();
  });

  it("only a login that can open its own area is sent home", () => {
    expect(signedInHome(null)).toBeNull();
    expect(signedInHome(user({ role: "SHOP_OWNER" }))).toBe("/shop");
    expect(signedInHome(user({ role: "DEALER", dealerId: null }))).toBeNull();
    expect(signedInHome(user({ role: "DEALER", dealerId: "d1" }))).toBe("/dealer");
    expect(signedInHome(user({ role: "RIDER", riderId: null }))).toBeNull();
  });
});
