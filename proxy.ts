import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, gateState, hasAccess } from "./src/platform/access-gate";
import { isVisitorId, newVisitorId, VISITOR_COOKIE } from "./src/platform/identity";

/**
 * Password gate for hosted deployments (see src/platform/access-gate.ts).
 * Self-hosted installs without NEXED_ACCESS_PASSWORD pass straight through.
 */
export async function proxy(req: NextRequest) {
  const res = await gate(req);
  // Lesson pages are cross-origin isolated so the on-device narrator
  // (public/tts-worker.js) can run its model on several CPU threads, which makes
  // it several times faster. "credentialless" still lets the page load the
  // public cross-origin model and runtime files.
  if (res.status < 300 && (LESSON_PAGE.test(req.nextUrl.pathname) || req.nextUrl.pathname === "/tts-worker.js")) {
    res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
    res.headers.set("Cross-Origin-Embedder-Policy", "credentialless");
  }
  return res;
}

const LESSON_PAGE = /^\/courses\/[^/]+\/lesson\/[^/]+\/?$/;

async function gate(req: NextRequest) {
  const state = gateState();
  if (state === "open") return pass(req);

  const isApi = req.nextUrl.pathname.startsWith("/api/");
  if (state === "misconfigured") {
    const message = "This NexEd is hosted but has no access password. The owner needs to set NEXED_ACCESS_PASSWORD and redeploy.";
    return isApi
      ? NextResponse.json({ error: message }, { status: 503 })
      : new NextResponse(message, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  if (await hasAccess(req.cookies.get(ACCESS_COOKIE)?.value, process.env.NEXED_ACCESS_PASSWORD)) return pass(req);

  if (isApi) return NextResponse.json({ error: "Enter the access password to use this NexEd." }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/unlock";
  url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

/**
 * Let the request through. In demo mode, give a new browser its own visitor id
 * (src/platform/identity.ts) so public visitors each get their own courses. The
 * id is added to this request too, so the very first API call already uses it.
 */
function pass(req: NextRequest) {
  if (process.env.NEXED_FAKE_LLM !== "1" || isVisitorId(req.cookies.get(VISITOR_COOKIE)?.value)) return NextResponse.next();
  const id = newVisitorId();
  req.cookies.set(VISITOR_COOKIE, id);
  const res = NextResponse.next({ request: { headers: req.headers } });
  res.cookies.set(VISITOR_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 90 });
  return res;
}

export const config = {
  // Everything except the unlock page itself and static assets.
  matcher: ["/((?!unlock|api/unlock|_next/static|_next/image|favicon.ico).*)"],
};
