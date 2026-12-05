import type { z } from "zod";
import { searchOrRecall, type ChatMessage, type Effort, type LLM, type SearchResult, type UsageSink } from "../engine/llm";
import type { SettingsStore } from "./settings";

type Common = { effort?: Effort; onUsage?: UsageSink };

/**
 * Picks the AI account on every call from the saved settings, so switching
 * provider in Settings takes effect immediately without a restart.
 */
export class ProviderRouter implements LLM {
  constructor(
    private readonly store: SettingsStore,
    private readonly providers: { anthropic: LLM; chatgpt: LLM },
    /** Optional pre-flight check; throws (e.g. NoAIAccountError) when no account can answer. */
    private readonly ensureReady?: () => Promise<void>,
  ) {}

  private async pick(): Promise<LLM> {
    await this.ensureReady?.();
    const s = await this.store.get();
    return s.provider === "chatgpt" ? this.providers.chatgpt : this.providers.anthropic;
  }

  async structured<S extends z.ZodType>(args: { system: string; user: string; schema: S } & Common): Promise<z.infer<S>> {
    return (await this.pick()).structured(args);
  }

  async text(args: { system: string; user: string } & Common): Promise<string> {
    return (await this.pick()).text(args);
  }

  async *stream(args: { system: string; messages: ChatMessage[] } & Common): AsyncIterable<string> {
    yield* (await this.pick()).stream(args);
  }

  async searchText(args: { system: string; user: string; maxSearches?: number } & Common): Promise<SearchResult> {
    return searchOrRecall(await this.pick(), args);
  }
}
