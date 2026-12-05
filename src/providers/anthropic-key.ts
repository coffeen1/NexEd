import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { AnthropicLLM, type ChatMessage, type Effort, type LLM, type SearchResult, type UsageSink } from "../engine/llm";
import type { SettingsStore } from "./settings";

type Common = { effort?: Effort; onUsage?: UsageSink };

/**
 * Claude via the API key from the environment or, failing that, the one
 * pasted on the AI account page. Reads the key on every call, so saving a
 * key takes effect without a restart.
 */
export class KeyedAnthropicLLM implements LLM {
  private cached: { key: string | undefined; llm: AnthropicLLM } | null = null;
  constructor(private readonly store: SettingsStore) {}

  private async llm(): Promise<AnthropicLLM> {
    const key = (await this.store.get()).anthropic?.apiKey;
    // No saved key: let the SDK find ANTHROPIC_API_KEY or an `ant auth login` profile as before.
    const useKey = process.env.ANTHROPIC_API_KEY ? undefined : key;
    if (!this.cached || this.cached.key !== useKey) {
      this.cached = { key: useKey, llm: new AnthropicLLM(undefined, useKey ? new Anthropic({ apiKey: useKey }) : undefined) };
    }
    return this.cached.llm;
  }

  async structured<S extends z.ZodType>(args: { system: string; user: string; schema: S } & Common): Promise<z.infer<S>> {
    return (await this.llm()).structured(args);
  }
  async text(args: { system: string; user: string } & Common): Promise<string> {
    return (await this.llm()).text(args);
  }
  async *stream(args: { system: string; messages: ChatMessage[] } & Common): AsyncIterable<string> {
    yield* (await this.llm()).stream(args);
  }
  async searchText(args: { system: string; user: string; maxSearches?: number } & Common): Promise<SearchResult> {
    return (await this.llm()).searchText(args);
  }
}

export class InvalidKeyError extends Error {}

/** Check a pasted key with one free request before saving it. */
export async function verifyAnthropicKey(apiKey: string, client = new Anthropic({ apiKey, maxRetries: 1, timeout: 15_000 })): Promise<void> {
  const key = apiKey.trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new InvalidKeyError("That doesn't look like a Claude API key. It should start with sk-ant-.");
  try {
    await client.models.list({ limit: 1 });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || status === 401 || status === 403)
      throw new InvalidKeyError("Anthropic didn't accept that key. Check you copied all of it, or create a new one.");
    throw e;
  }
}
