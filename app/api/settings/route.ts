import { z } from "zod";
import { isChatGPTSignInAllowed } from "@/src/providers/chatgpt-auth";
import { isOpenToPublic } from "@/src/platform/access-gate";
import { maskKey, type ProviderSettings } from "@/src/providers/settings";
import { aiStatus, errorResponse, hasAnthropicCredentials, isDemoMode, providers } from "@/src/server";

/** Public view of the provider settings. Tokens never leave the server. */
async function view(s: ProviderSettings) {
  const c = s.chatgpt;
  return {
    provider: s.provider,
    status: await aiStatus(),
    anthropic: {
      apiKeySet: await hasAnthropicCredentials(),
      /** Where the key comes from: the server environment, one pasted in the app, or none. */
      keySource: process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN ? "server" : s.anthropic?.apiKey ? "app" : (await hasAnthropicCredentials()) ? "server" : null,
      savedKey: s.anthropic?.apiKey ? maskKey(s.anthropic.apiKey) : null,
      canSaveKey: !isOpenToPublic(),
      model: process.env.NEXED_MODEL || "claude-opus-5-5",
      demoMode: isDemoMode(),
    },
    chatgpt: {
      allowed: isChatGPTSignInAllowed(),
      connected: Boolean(c?.accessToken && c.refreshToken),
      email: isOpenToPublic() ? null : (c?.email ?? null),
      model: c?.model ?? null,
      connectedAt: c?.connectedAt ?? null,
    },
  };
}

export async function GET() {
  try {
    return Response.json(await view(await providers().settings.get()));
  } catch (e) {
    return errorResponse(e);
  }
}

const Patch = z.object({ provider: z.enum(["anthropic", "chatgpt"]).optional(), model: z.string().min(1).max(100).optional() });

export async function PATCH(req: Request) {
  if (isOpenToPublic()) return Response.json({ error: "Settings can't be changed on the public demo." }, { status: 403 });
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
    return Response.json(await view(next));
  } catch (e) {
    return errorResponse(e);
  }
}
