import { errorResponse, providers } from "@/src/server";

/**
 * Forgets the ChatGPT tokens and switches back to the Anthropic API. The host
 * id and issued client id are kept so a later sign-in reuses this installation.
 */
export async function POST() {
  try {
    await providers().settings.update((s) => {
      s.provider = "anthropic";
      if (s.chatgpt) s.chatgpt = { ...s.chatgpt, accessToken: null, refreshToken: null, expiresAt: 0, connectedAt: null };
    });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
