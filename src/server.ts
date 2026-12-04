import path from "node:path";
import { FakeLLM } from "./engine/fake-llm";
import { AnthropicLLM, type LLM } from "./engine/llm";
import { NexEd, NotFoundError } from "./engine/service";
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

export function errorResponse(e: unknown): Response {
  const status = e instanceof NotFoundError ? 404 : 500;
  const message = e instanceof Error ? e.message : "Unexpected error";
  console.error(e);
  return Response.json({ error: message }, { status });
}
