import { z } from "zod";
import { CanvasClient } from "@/src/class/canvas";
import { canvasBlockedReason, canvasErrorResponse } from "@/src/class/server";
import { errorResponse, isDemoMode, providers } from "@/src/server";

/** Is Canvas connected? Never returns the token. */
export async function GET() {
  try {
    const c = (await providers().settings.get()).canvas;
    return Response.json({ connected: !!c, baseUrl: c?.baseUrl ?? null, userName: c?.userName ?? null, blocked: canvasBlockedReason(), demo: isDemoMode() });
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
    return Response.json({ connected: true, baseUrl: client.baseUrl, userName: me.name });
  } catch (e) {
    return canvasErrorResponse(e) ?? errorResponse(e);
  }
}

/** Forget the token. (To revoke it everywhere, delete it in Canvas under Account → Settings.) */
export async function DELETE() {
  try {
    await providers().settings.update((s) => {
      s.canvas = null;
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
