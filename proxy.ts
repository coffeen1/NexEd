import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, gateState, hasAccess } from "./src/platform/access-gate";

/**
 * Password gate for hosted deployments (see src/platform/access-gate.ts).
 * Self-hosted installs without NEXED_ACCESS_PASSWORD pass straight through.
 */
export async function proxy(req: NextRequest) {
  const state = gateState();
  if (state === "open") return NextResponse.next();

  const isApi = req.nextUrl.pathname.startsWith("/api/");
  if (state === "misconfigured") {
    const message = "This NexEd is hosted but has no access password. The owner needs to set NEXED_ACCESS_PASSWORD and redeploy.";
    return isApi
      ? NextResponse.json({ error: message }, { status: 503 })
      : new NextResponse(message, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (await hasAccess(req.cookies.get(ACCESS_COOKIE)?.value, process.env.NEXED_ACCESS_PASSWORD)) return NextResponse.next();

  if (isApi) return NextResponse.json({ error: "Enter the access password to use this NexEd." }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/unlock";
  url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except the unlock page itself and static assets.
  matcher: ["/((?!unlock|api/unlock|_next/static|_next/image|favicon.ico).*)"],
};
