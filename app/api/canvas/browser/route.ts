import { isOpenToPublic } from "@/src/platform/access-gate";
import { z } from "zod";
import { browserLoginBlockedReason, browserLoginView, forgetBrowserLogin, startBrowserLogin } from "@/src/class/browser-login";
import { canvasBlockedReason, canvasErrorResponse } from "@/src/class/server";
import { errorResponse } from "@/src/server";

/** Where the school sign-in stands: idle, waiting for the student, connected, or failed. Never returns the session. */
export async function GET() {
  return Response.json({ ...browserLoginView(), blocked: canvasBlockedReason() ?? browserLoginBlockedReason() });
}

const Body = z.object({ link: z.string().min(3).max(500) });

/** Open a browser window at the class link so the student can sign in with their school login (and Duo). */
export async function POST(req: Request) {
  const blocked = canvasBlockedReason() ?? browserLoginBlockedReason();
  if (blocked) return Response.json({ error: blocked }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Paste the link to your class in Canvas." }, { status: 400 });
  try {
    return Response.json(await startBrowserLogin(parsed.data.link));
  } catch (e) {
    return canvasErrorResponse(e) ?? errorResponse(e);
  }
}

/** Sign out: forget the session and delete the sign-in window's saved browser profile. */
export async function DELETE() {
  if (isOpenToPublic()) return Response.json({ error: "Settings can't be changed on the public demo." }, { status: 403 });
  await forgetBrowserLogin({ clearProfile: true });
  return Response.json({ ok: true });
}
