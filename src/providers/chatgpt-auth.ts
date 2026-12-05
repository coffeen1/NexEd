import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isHosted } from "../platform/hosting";
import type { ChatGPTConnection } from "./settings";

/**
 * "Continue with ChatGPT": OpenAI's official OAuth flow that lets a Plus or Pro
 * subscriber spend their own ChatGPT plan usage in an open-source or locally
 * hosted app. Public client with PKCE; no client secret or API key.
 * Docs: https://developers.openai.com/siwc/token-sharing-open-source/sign-in
 *
 * Paid or remotely hosted apps must apply to OpenAI first, so this flow is
 * only enabled for self-hosted installs (see isChatGPTSignInAllowed).
 */

export const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
export const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
export const RESOURCE = "https://api.openai.com/v1";
export const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
/** First-time registration entrypoint; the real client id comes back on the callback. */
export const REGISTRATION_CLIENT_ID = "dynamic_agent_client";
export const CALLBACK_PATH = "/api/auth/chatgpt/callback";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";

export function isChatGPTSignInAllowed(): boolean {
  // OpenAI allows this flow for open-source and locally hosted apps. A paid or
  // remotely hosted NexEd needs OpenAI's approval first, so hosted mode is off.
  return !isHosted();
}

const b64url = (buf: Buffer) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * This install's ext_agent_host_id. OpenAI only accepts a UUID URN
 * ("urn:uuid:<uuid>"); anything else is rejected with "Invalid authorize request".
 */
export function newHostId(): string {
  return `urn:uuid:${randomUUID()}`;
}

const HOST_ID_RE = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidHostId(id: string | null | undefined): boolean {
  return !!id && HOST_ID_RE.test(id);
}

export type PendingSignIn = { state: string; nonce: string; verifier: string; redirectUri: string; createdAt: number; returnTo?: string };

/**
 * OpenAI requires an http loopback callback on 127.0.0.1 (not "localhost").
 * Only the port may change between sign-ins.
 */
export function loopbackRedirectUri(port: number | string): string {
  return `http://127.0.0.1:${port}${CALLBACK_PATH}`;
}

export function buildAuthorizeUrl(conn: ChatGPTConnection, redirectUri: string, appName = "NexEd"): { url: string; pending: PendingSignIn } {
  const verifier = b64url(randomBytes(32));
  const pending: PendingSignIn = {
    state: b64url(randomBytes(16)),
    nonce: b64url(randomBytes(16)),
    verifier,
    redirectUri,
    createdAt: Date.now(),
  };
  const params = new URLSearchParams({
    client_id: conn.clientId ?? REGISTRATION_CLIENT_ID,
    ext_agent_host_id: conn.hostId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SCOPES,
    resource: RESOURCE,
    state: pending.state,
    nonce: pending.nonce,
    code_challenge: b64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
  });
  if (!conn.clientId) params.set("agent_name_hint", appName);
  if (conn.email) params.set("login_hint", conn.email);
  return { url: `${AUTHORIZE_URL}?${params.toString()}`, pending };
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
};

export class ChatGPTAuthError extends Error {}

async function postToken(body: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenResponse> {
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse & { error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new ChatGPTAuthError(data.error_description || data.error || `ChatGPT sign-in failed (${res.status})`);
  }
  return data;
}

function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8")) as { email?: string };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

/** Handle the callback: validate state, require plan-usage consent, exchange the code. */
export async function completeSignIn(
  conn: ChatGPTConnection,
  pending: PendingSignIn | undefined,
  query: URLSearchParams,
  fetchImpl: typeof fetch = fetch,
): Promise<ChatGPTConnection> {
  if (query.get("error")) {
    throw new ChatGPTAuthError(query.get("error") === "access_denied" ? "You cancelled the ChatGPT sign-in." : `ChatGPT sign-in failed: ${query.get("error")}`);
  }
  if (!pending || query.get("state") !== pending.state) throw new ChatGPTAuthError("This sign-in link expired. Please try again.");
  if (Date.now() - pending.createdAt > 10 * 60 * 1000) throw new ChatGPTAuthError("The sign-in took too long. Please try again.");
  const code = query.get("code");
  if (!code) throw new ChatGPTAuthError("ChatGPT didn't return an authorization code.");

  const issued = query.get("client_id");
  if (conn.clientId && issued && issued !== conn.clientId) throw new ChatGPTAuthError("ChatGPT returned an unexpected client id. Please disconnect and sign in again.");
  const clientId = conn.clientId ?? issued;
  if (!clientId) throw new ChatGPTAuthError("ChatGPT didn't return a client id for this installation.");

  const granted = query.get("scope");
  if (granted && !granted.split(/\s+/).includes(PLAN_SCOPE)) {
    throw new ChatGPTAuthError("ChatGPT sign-in worked, but plan usage wasn't approved. Sign in again and allow NexEd to use your plan.");
  }

  const tokens = await postToken(
    { grant_type: "authorization_code", client_id: clientId, code, code_verifier: pending.verifier, redirect_uri: pending.redirectUri, resource: RESOURCE },
    fetchImpl,
  );
  if (tokens.scope && !tokens.scope.split(/\s+/).includes(PLAN_SCOPE)) {
    throw new ChatGPTAuthError("Plan usage wasn't approved for NexEd. Check that you have ChatGPT Plus or Pro and allowed plan usage.");
  }
  return {
    ...conn,
    clientId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? conn.refreshToken,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    email: emailFromIdToken(tokens.id_token) ?? conn.email,
    connectedAt: new Date().toISOString(),
  };
}

/** Refresh tokens rotate on every use, so the new refresh token must be saved. */
export async function refreshConnection(conn: ChatGPTConnection, fetchImpl: typeof fetch = fetch): Promise<ChatGPTConnection> {
  if (!conn.refreshToken || !conn.clientId) throw new ChatGPTAuthError("Your ChatGPT connection expired. Reconnect it in Settings.");
  const tokens = await postToken({ grant_type: "refresh_token", client_id: conn.clientId, refresh_token: conn.refreshToken, resource: RESOURCE }, fetchImpl);
  return {
    ...conn,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? conn.refreshToken,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
  };
}
