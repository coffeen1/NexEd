import { buildAuthorizeUrl, isChatGPTSignInAllowed, isValidHostId, loopbackRedirectUri, newHostId } from "@/src/providers/chatgpt-auth";
import { errorResponse, providers } from "@/src/server";

const TEN_MINUTES = 10 * 60 * 1000;

/** Starts "Continue with ChatGPT": saves this install's host id and sends the browser to OpenAI. */
export async function GET(req: Request) {
  if (!isChatGPTSignInAllowed()) return Response.json({ error: "ChatGPT sign-in is only available on self-hosted installs." }, { status: 403 });
  try {
    const url = new URL(req.url);
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    const { settings, pending } = providers();
    const s = await settings.update((s) => {
      s.chatgpt ??= { hostId: newHostId(), clientId: null, accessToken: null, refreshToken: null, expiresAt: 0, email: null, model: null, connectedAt: null };
      // Older builds saved a host id OpenAI rejects ("nexed-<uuid>"). Those sign-ins
      // never completed, so replacing it (and any half-issued client id) is safe.
      if (!isValidHostId(s.chatgpt.hostId)) s.chatgpt = { ...s.chatgpt, hostId: newHostId(), clientId: null };
    });
    const { url: authorizeUrl, pending: p } = buildAuthorizeUrl(s.chatgpt!, loopbackRedirectUri(port));
    for (const [k, v] of pending) if (Date.now() - v.createdAt > TEN_MINUTES) pending.delete(k);
    pending.set(p.state, { ...p, returnTo: `${url.origin}/settings` });
    return Response.redirect(authorizeUrl, 302);
  } catch (e) {
    return errorResponse(e);
  }
}
