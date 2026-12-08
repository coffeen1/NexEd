import { z } from "zod";
import { isOpenToPublic } from "@/src/platform/access-gate";
import { InvalidKeyError, verifyAnthropicKey } from "@/src/providers/anthropic-key";
import { errorResponse, providers } from "@/src/server";

const Body = z.object({ apiKey: z.string().min(1).max(300) });

/** Save a pasted Claude API key after checking that Anthropic accepts it, and switch to it. */
export async function POST(req: Request) {
  if (isOpenToPublic())
    return Response.json({ error: "This NexEd is open to anyone with the link, so it won't store an API key. Set NEXED_ACCESS_PASSWORD first." }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Paste your API key." }, { status: 400 });
  const apiKey = parsed.data.apiKey.trim();
  try {
    await verifyAnthropicKey(apiKey);
    await providers().settings.update((s) => {
      s.anthropic = { apiKey, addedAt: new Date().toISOString() };
      s.provider = "anthropic";
    });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof InvalidKeyError) return Response.json({ error: e.message }, { status: 400 });
    return errorResponse(e);
  }
}

/** Forget the pasted key. */
export async function DELETE() {
  if (isOpenToPublic()) return Response.json({ error: "Settings can't be changed on the public demo." }, { status: 403 });
  try {
    await providers().settings.update((s) => {
      s.anthropic = null;
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
