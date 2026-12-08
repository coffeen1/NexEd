import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "@anthropic-ai/sdk/core/credentials";
import path from "node:path";
import { FakeLLM } from "./engine/fake-llm";
import type { LLM } from "./engine/llm";
import { KeyedAnthropicLLM } from "./providers/anthropic-key";
import { ConflictError, NexEd, NotFoundError } from "./engine/service";
import { BlobDocStore, hasBlobStore } from "./storage/blob-doc-store";
import { FsDocStore, type DocStore } from "./storage/doc-store";
import { FolderStorage } from "./storage/file-storage";
import { ChatGPTAuthError, isChatGPTSignInAllowed, type PendingSignIn } from "./providers/chatgpt-auth";
import { ChatGPTLLM, ChatGPTTokens, ChatGPTUsageLimitError } from "./providers/chatgpt-llm";
import { ProviderRouter } from "./providers/router";
import { aiStatusFrom, NoAIAccountError, type AIStatus } from "./providers/status";
import { SettingsStore } from "./providers/settings";
import { DemoVisitorIdentity, LocalIdentity, UnauthorizedError, type Identity } from "./platform/identity";
import { QuotaExceededError } from "./platform/entitlements";

/**
 * Composition root. Self-hosted: one local learner, file storage, your own key.
 * A hosted build swaps these three lines for auth, a DB-backed Storage and a
 * metered LLM; nothing else changes.
 */
type Providers = { settings: SettingsStore; tokens: ChatGPTTokens; pending: Map<string, PendingSignIn> };
const g = globalThis as unknown as { __nexed?: NexEd; __providers?: Providers };

/**
 * In development the cache survives hot reloads (so a sign-in in progress
 * isn't lost), but an object built from a class the reload replaced is stale:
 * without this, `git pull` with the dev server running keeps serving old
 * server code to new pages. Production never hot-reloads, so it keeps the cache.
 */
const stale = (o: object | undefined, cls: abstract new (...args: never[]) => unknown) => !o || (process.env.NODE_ENV !== "production" && !(o instanceof cls));

const dataDir = () => path.resolve(process.env.NEXED_DATA_DIR || "./data");

/**
 * Where the memory folder lives: a private Vercel Blob store when one is
 * connected (hosted; serverless disks don't persist), otherwise ./data.
 */
function docStore(): DocStore {
  return hasBlobStore() ? new BlobDocStore() : new FsDocStore(dataDir());
}

/** Provider settings and the ChatGPT sign-in state for this installation. */
export function providers(): Providers {
  if (!g.__providers || stale(g.__providers.settings, SettingsStore) || stale(g.__providers.tokens, ChatGPTTokens)) {
    const pending = g.__providers?.pending ?? new Map<string, PendingSignIn>();
    const settings = new SettingsStore(docStore());
    g.__providers = { settings, tokens: new ChatGPTTokens(settings), pending };
  }
  return g.__providers!;
}

export function app(): NexEd {
  if (stale(g.__nexed, NexEd)) {
    const storage = new FolderStorage(docStore());
    const { settings, tokens } = providers();
    const anthropic: LLM = isDemoMode() ? new FakeLLM({ planningDelayMs: 2500 }) : new KeyedAnthropicLLM(settings);
    // Hosted installs can't use plan sign-in without OpenAI's approval, so they stay on the API.
    const chatgpt: LLM = isChatGPTSignInAllowed() ? new ChatGPTLLM(tokens) : anthropic;
    g.__nexed = new NexEd(
      storage,
      new ProviderRouter(settings, { anthropic, chatgpt }, async () => {
        const status = await aiStatus();
        if (!status.ready) throw new NoAIAccountError(status.problem ?? undefined);
      }),
    );
  }
  return g.__nexed!;
}

export const isDemoMode = () => process.env.NEXED_FAKE_LLM === "1";

/** An API key (environment or pasted in the app), auth token, or a Claude Console profile from `ant auth login`. */
export async function hasAnthropicCredentials(): Promise<boolean> {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  if ((await providers().settings.get()).anthropic?.apiKey) return true;
  try {
    return (await loadConfig()) !== null;
  } catch {
    return false;
  }
}

/** Is there a real AI (or explicit demo mode) behind this install right now? */
export async function aiStatus(): Promise<AIStatus> {
  return aiStatusFrom({
    settings: await providers().settings.get(),
    demoMode: isDemoMode(),
    anthropicCredentials: await hasAnthropicCredentials(),
    chatgptAllowed: isChatGPTSignInAllowed(),
  });
}

/** Self-hosted mode has a single learner. A hosted build plugs its auth provider in here. */
const identity: Identity = isDemoMode() ? new DemoVisitorIdentity() : new LocalIdentity();

export async function currentLearnerId(req?: Request): Promise<string> {
  return identity.learnerId(req);
}

/** Turn any error into a JSON response with a message a learner can act on. */
export function describeError(e: unknown): { status: number; message: string } {
  if (e instanceof NoAIAccountError) return { status: 428, message: e.message };
  if (e instanceof NotFoundError) return { status: 404, message: e.message };
  if (e instanceof UnauthorizedError) return { status: 401, message: e.message || "Please sign in." };
  if (e instanceof QuotaExceededError) return { status: 402, message: e.message };
  if (e instanceof ConflictError) return { status: 409, message: e.message };
  if (e instanceof ChatGPTAuthError) return { status: 401, message: e.message };
  if (e instanceof ChatGPTUsageLimitError) return { status: 429, message: e.message };
  if (e instanceof Anthropic.AuthenticationError)
    return { status: 502, message: "NexEd can't reach the AI model: the Claude API key is missing or invalid. Paste a new one on the AI account page." };
  if (e instanceof Anthropic.PermissionDeniedError) return { status: 502, message: "The API key doesn't have access to the configured model (NEXED_MODEL)." };
  if (e instanceof Anthropic.RateLimitError) return { status: 503, message: "The AI model is busy right now. Wait a minute and try again." };
  if (e instanceof Anthropic.APIConnectionError) return { status: 503, message: "Couldn't connect to the AI model. Check your internet connection and try again." };
  if (e instanceof Anthropic.InternalServerError) return { status: 503, message: "The AI model had a temporary problem. Please try again." };
  if (e instanceof Anthropic.APIError) return { status: 502, message: `The AI model returned an error (${e.status ?? "unknown"}).` };
  if (e instanceof Error && /Could not resolve authentication method|apiKey/i.test(e.message))
    return { status: 502, message: "No AI account connected. Open the AI account page to connect ChatGPT or paste a Claude API key." };
  return { status: 500, message: e instanceof Error ? e.message : "Unexpected error" };
}

export function errorResponse(e: unknown): Response {
  const { status, message } = describeError(e);
  if (status >= 500) console.error(e);
  return Response.json({ error: message }, { status });
}
