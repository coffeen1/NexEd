import { z } from "zod";
import { isChatGPTSignInAllowed } from "@/src/providers/chatgpt-auth";
import type { ProviderSettings } from "@/src/providers/settings";
import { errorResponse, providers } from "@/src/server";

/** Public view of the provider settings. Tokens never leave the server. */
function view(s: ProviderSettings) {
  const c = s.chatgpt;
  return {
    provider: s.provider,
    anthropic: {
      apiKeySet: Boolean(process.env.ANTHROPIC_API_KEY),
      model: process.env.NEXED_MODEL || "claude-opus-5-5",
      demoMode: process.env.NEXED_FAKE_LLM === "1",
    },
    chatgpt: {
      allowed: isChatGPTSignInAllowed(),
      connected: Boolean(c?.accessToken && c.refreshToken),
      email: c?.email ?? null,
      model: c?.model ?? null,
      connectedAt: c?.connectedAt ?? null,
    },
  };
}

export async function GET() {
  try {
    return Response.json(view(await providers().settings.get()));
  } catch (e) {
    return errorResponse(e);
  }
}

const Patch = z.object({ provider: z.enum(["anthropic", "chatgpt"]).optional(), model: z.string().min(1).max(100).optional() });

export async function PATCH(req: Request) {
  const parsed = Patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { provider, model } = parsed.data;
  try {
    const current = await providers().settings.get();
    if ((provider === "chatgpt" || model) && !isChatGPTSignInAllowed())
      return Response.json({ error: "ChatGPT sign-in is only available on self-hosted installs." }, { status: 403 });
    if ((provider === "chatgpt" || model) && !current.chatgpt?.accessToken) return Response.json({ error: "Connect ChatGPT first." }, { status: 400 });
    if (provider === "chatgpt" && !(model ?? current.chatgpt?.model)) return Response.json({ error: "Pick a ChatGPT model first." }, { status: 400 });
    const next = await providers().settings.update((s) => {
      if (model && s.chatgpt) s.chatgpt.model = model;
      if (provider) s.provider = provider;
    });
    return Response.json(view(next));
  } catch (e) {
    return errorResponse(e);
  }
}
