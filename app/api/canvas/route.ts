import { isOpenToPublic } from "@/src/platform/access-gate";
import { z } from "zod";
import { browserLoginView } from "@/src/class/browser-login";
import { CanvasClient } from "@/src/class/canvas";
import { canvasBlockedReason, canvasErrorResponse } from "@/src/class/server";
import { errorResponse, isDemoMode, providers } from "@/src/server";

/** Is Canvas connected (school sign-in first, then a saved token)? Never returns the token or session. */
export async function GET() {
  try {
    const school = browserLoginView();
    if (school.status === "connected")
      return Response.json({ connected: true, via: "school", baseUrl: school.baseUrl, userName: school.userName, courseId: school.courseId, blocked: canvasBlockedReason(), demo: isDemoMode() });
    const c = (await providers().settings.get()).canvas;
    return Response.json({ connected: !!c, via: c ? "token" : null, baseUrl: isOpenToPublic() ? null : (c?.baseUrl ?? null), userName: isOpenToPublic() ? null : (c?.userName ?? null), courseId: null, blocked: canvasBlockedReason(), demo: isDemoMode() });
  } catch (e) {
    return errorResponse(e);
  }
}

const Body = z.object({ baseUrl: z.string().min(3).max(300), token: z.string().min(10).max(500) });

/** Check the token against the school's Canvas, then save it on this machine. */
export async function POST(req: Request) {
  const blocked = canvasBlockedReason();
  if (blocked) return Response.json({ error: blocked }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Enter your Canvas address and paste an access token." }, { status: 400 });
  try {
    const client = new CanvasClient(parsed.data.baseUrl, parsed.data.token.trim());
    const me = await client.whoAmI();
    await providers().settings.update((s) => {
      s.canvas = { baseUrl: client.baseUrl, token: parsed.data.token.trim(), userName: me.name, addedAt: new Date().toISOString() };
    });
    return Response.json({ connected: true, via: "token", baseUrl: client.baseUrl, userName: me.name, courseId: null });
  } catch (e) {
    return canvasErrorResponse(e) ?? errorResponse(e);
  }
}

/** Forget the token. (To revoke it everywhere, delete it in Canvas under Account → Settings.) */
export async function DELETE() {
  if (isOpenToPublic()) return Response.json({ error: "Settings can't be changed on the public demo." }, { status: 403 });
  try {
    await providers().settings.update((s) => {
      s.canvas = null;
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
