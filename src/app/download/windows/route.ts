import { NextResponse } from "next/server";
import { WINDOWS_APP_FILE } from "@/lib/windows-app";

export const dynamic = "force-dynamic";

/** Public: the Dukaan Partner installer for Windows. Not a permanent redirect: each version is a new file. */
export const GET = () => NextResponse.redirect(WINDOWS_APP_FILE, { status: 302, headers: { "Cache-Control": "no-store" } });
