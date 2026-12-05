import { isOpenToPublic } from "../platform/access-gate";
import { providers } from "../server";
import { CanvasClient, CanvasError } from "./canvas";

/** Why live Canvas import is off here, or null when it is allowed. */
export function canvasBlockedReason(): string | null {
  if (isOpenToPublic())
    return "This NexEd is a public demo, so it won't take your Canvas token. Try the sample class here, and connect your own Canvas in NexEd on your computer.";
  return null;
}

/** A Canvas client for the saved connection. */
export async function savedCanvas(): Promise<CanvasClient> {
  const c = (await providers().settings.get()).canvas;
  if (!c) throw new CanvasError("Connect Canvas first.", 400);
  return new CanvasClient(c.baseUrl, c.token);
}

export function canvasErrorResponse(e: unknown): Response | null {
  if (e instanceof CanvasError) return Response.json({ error: e.message }, { status: e.status >= 500 ? 502 : e.status === 401 ? 400 : e.status });
  return null;
}
