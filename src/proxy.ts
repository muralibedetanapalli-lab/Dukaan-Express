import { NextResponse, type NextRequest } from "next/server";
import { ROLE_HOME as HOME, SESSION_COOKIE, verifySession, type Role } from "@/server/auth/jwt";

/**
 * Page-level role routing (Next.js 16 "proxy", formerly middleware). This is a fast first line of
 * defence using the signed JWT only; every API route and server page re-validates the session
 * against the database (status, session version) before doing anything.
 */
const RULES: { prefix: string; roles: Role[]; login: string }[] = [
  { prefix: "/admin", roles: ["SUPER_ADMIN"], login: "/login/staff" },
  { prefix: "/shop", roles: ["SHOP_OWNER", "CASHIER"], login: "/login/staff" },
  { prefix: "/dealer", roles: ["DEALER"], login: "/login/staff" },
  { prefix: "/rider", roles: ["RIDER"], login: "/login/staff" },
  { prefix: "/refer", roles: ["REFERRER", "SHOP_OWNER", "DEALER"], login: "/login/staff" },
  { prefix: "/checkout", roles: ["CUSTOMER"], login: "/login" },
  { prefix: "/orders", roles: ["CUSTOMER"], login: "/login" },
  { prefix: "/account", roles: ["CUSTOMER"], login: "/login" },
];

/** Partner pages: on the customer site these move to the partner site (when one is set). */
const PARTNER_AREA = ["/login/staff", "/partner-signup", "/rider-signup", "/agreement", "/shop", "/dealer", "/admin", "/rider", "/refer", "/refer-signup"];
const hostOf = (u: string | undefined) => {
  try {
    return u ? new URL(u).host.toLowerCase() : null;
  } catch {
    return null;
  }
};

/**
 * Two addresses, one app: APP_URL is the customer site (thedukaanexpress.com), PARTNER_URL the partner site
 * (partner.thedukaanexpress.com). Any other host (the Azure address the mobile apps use, localhost) serves
 * everything as before.
 */
function siteRedirect(req: NextRequest, pathname: string, search: string): string | null {
  const partner = hostOf(process.env.PARTNER_URL);
  const main = hostOf(process.env.APP_URL);
  if (!partner || !main || partner === main) return null;
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  const inPartnerArea = PARTNER_AREA.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if ((host === main || host === `www.${main}`) && inPartnerArea) return `${process.env.PARTNER_URL!.replace(/\/$/, "")}${pathname}${search}`;
  if (host === `www.${main}`) return `${process.env.APP_URL!.replace(/\/$/, "")}${pathname}${search}`;
  return null;
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const moved = siteRedirect(req, pathname, search);
  if (moved) return NextResponse.redirect(moved, 308);
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);

  // The partner site opens on the staff login (or the signed-in partner's home).
  const partnerHost = hostOf(process.env.PARTNER_URL);
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  if (pathname === "/" && partnerHost && host === partnerHost && partnerHost !== hostOf(process.env.APP_URL)) {
    return NextResponse.redirect(new URL(session ? HOME[session.role] : "/login/staff", process.env.PARTNER_URL));
  }

  if (pathname === "/login" || pathname === "/login/staff" || pathname === "/signup" || pathname === "/rider-signup" || pathname === "/partner-signup" || pathname === "/refer-signup") {
    if (session) return NextResponse.redirect(new URL(HOME[session.role], req.url));
    return NextResponse.next();
  }

  const rule = RULES.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
  if (!rule) {
    // Staff should not wander into the customer storefront by accident.
    if (session && session.role !== "CUSTOMER" && pathname === "/") {
      return NextResponse.redirect(new URL(HOME[session.role], req.url));
    }
    return NextResponse.next();
  }
  if (!session) {
    const url = new URL(rule.login, req.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  if (!rule.roles.includes(session.role)) {
    return NextResponse.redirect(new URL(HOME[session.role], req.url));
  }
  // Outlet staff stay inside billing and inventory (each screen checks what their login includes).
  const staffArea = (p: string) => pathname === p || pathname.startsWith(p + "/");
  if (session.role === "CASHIER" && !staffArea("/shop/billing") && !staffArea("/shop/stock") && !staffArea("/shop/help") && !staffArea("/shop/tables") && !staffArea("/shop/kitchen")) {
    return NextResponse.redirect(new URL(HOME.CASHIER, req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|uploads|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|gif|ico)$).*)"],
};
