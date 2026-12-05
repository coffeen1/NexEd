import { isOpenToPublic } from "../platform/access-gate";
import { providers } from "../server";
import { browserCanvas } from "./browser-login";
import { CanvasClient, CanvasError } from "./canvas";

/** Why live Canvas import is off here, or null when it is allowed. */
export function canvasBlockedReason(): string | null {
  if (isOpenToPublic())
    return "This NexEd is a public demo, so it won't connect to your Canvas. Try the sample class here, and connect your own Canvas in NexEd on your computer.";
  return null;
}

/** A Canvas client for the school sign-in (if the student signed in through the window), else the saved token. */
export async function savedCanvas(): Promise<CanvasClient> {
  const session = browserCanvas();
  if (session) return session;
  const c = (await providers().settings.get()).canvas;
  if (!c) throw new CanvasError("Sign in to Canvas first. (If you signed in before, NexEd was restarted since, so sign in again.)", 400);
  return new CanvasClient(c.baseUrl, c.token);
}

export function canvasErrorResponse(e: unknown): Response | null {
  if (e instanceof CanvasError) return Response.json({ error: e.message }, { status: e.status >= 500 ? 502 : e.status === 401 ? 400 : e.status });
  return null;
}
