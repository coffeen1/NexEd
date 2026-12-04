import Anthropic from "@anthropic-ai/sdk";
import path from "node:path";
import { FakeLLM } from "./engine/fake-llm";
import { AnthropicLLM, type LLM } from "./engine/llm";
import { ConflictError, NexEd, NotFoundError } from "./engine/service";
import { FileStorage } from "./storage/file-storage";

/**
 * Composition root. Self-hosted: one local learner, file storage, your own key.
 * A hosted build swaps these three lines for auth, a DB-backed Storage and a
 * metered LLM; nothing else changes.
 */
const g = globalThis as unknown as { __nexed?: NexEd };

export function app(): NexEd {
  if (!g.__nexed) {
    const storage = new FileStorage(path.resolve(process.env.NEXED_DATA_DIR || "./data"));
    const llm: LLM = process.env.NEXED_FAKE_LLM === "1" ? new FakeLLM() : new AnthropicLLM();
    g.__nexed = new NexEd(storage, llm);
  }
  return g.__nexed;
}

/** Self-hosted mode has a single learner. Replace with the signed-in user's id when hosting. */
export async function currentLearnerId(_req?: Request): Promise<string> {
  return "local";
}

/** Turn any error into a JSON response with a message a learner can act on. */
export function describeError(e: unknown): { status: number; message: string } {
  if (e instanceof NotFoundError) return { status: 404, message: e.message };
  if (e instanceof ConflictError) return { status: 409, message: e.message };
  if (e instanceof Anthropic.AuthenticationError)
    return { status: 502, message: "NexEd can't reach the AI model: the API key is missing or invalid. Set ANTHROPIC_API_KEY in .env.local and restart." };
  if (e instanceof Anthropic.PermissionDeniedError) return { status: 502, message: "The API key doesn't have access to the configured model (NEXED_MODEL)." };
  if (e instanceof Anthropic.RateLimitError) return { status: 503, message: "The AI model is busy right now. Wait a minute and try again." };
  if (e instanceof Anthropic.APIConnectionError) return { status: 503, message: "Couldn't connect to the AI model. Check your internet connection and try again." };
  if (e instanceof Anthropic.InternalServerError) return { status: 503, message: "The AI model had a temporary problem. Please try again." };
  if (e instanceof Anthropic.APIError) return { status: 502, message: `The AI model returned an error (${e.status ?? "unknown"}).` };
  if (e instanceof Error && /Could not resolve authentication method|apiKey/i.test(e.message))
    return { status: 502, message: "No API key found. Set ANTHROPIC_API_KEY in .env.local (or run `ant auth login`) and restart." };
  return { status: 500, message: e instanceof Error ? e.message : "Unexpected error" };
}

export function errorResponse(e: unknown): Response {
  const { status, message } = describeError(e);
  if (status >= 500) console.error(e);
  return Response.json({ error: message }, { status });
}
