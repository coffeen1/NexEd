import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { Usage } from "./usage";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type ChatMessage = { role: "user" | "assistant"; content: string };
/** Called once per model request with the tokens it used. */
export type UsageSink = (usage: Usage) => void | Promise<void>;

type Common = { effort?: Effort; onUsage?: UsageSink };

/**
 * Model port. The engine only talks to this interface, so a hosted service can
 * add metering, per-plan model choice, or another provider without touching
 * teaching logic.
 */
export interface LLM {
  /** One call that returns JSON validated against `schema`. */
  structured<S extends z.ZodType>(args: { system: string; user: string; schema: S } & Common): Promise<z.infer<S>>;
  /** Plain text completion. */
  text(args: { system: string; user: string } & Common): Promise<string>;
  /** Streamed tutor reply. Yields text chunks. */
  stream(args: { system: string; messages: ChatMessage[] } & Common): AsyncIterable<string>;
  /**
   * Optional: a plain-text answer researched with the provider's live web
   * search tool. `sources` are the pages the search tool actually returned or
   * cited (not URLs the model typed), so callers can check grounding.
   * `searched` is false when the provider or model could not search.
   */
  searchText?(args: { system: string; user: string; maxSearches?: number } & Common): Promise<SearchResult>;
}

export type WebSource = { url: string; title: string; pageAge?: string };
export type SearchResult = { text: string; sources: WebSource[]; searched: boolean };

/** Use live web search when the provider has it, otherwise answer from the model's own knowledge. */
export async function searchOrRecall(llm: LLM, args: { system: string; user: string; maxSearches?: number } & Common): Promise<SearchResult> {
  if (llm.searchText) return llm.searchText(args);
  return { text: await llm.text(args), sources: [], searched: false };
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

type ApiUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

function toUsage(model: string, u: ApiUsage): Usage {
  return {
    model,
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

export class AnthropicLLM implements LLM {
  private client: Anthropic;
  constructor(
    private readonly model = process.env.NEXED_MODEL || "claude-opus-5-5",
    client?: Anthropic,
  ) {
    this.client = client ?? new Anthropic();
  }

  // Server-side fallbacks re-run a request on another model if the primary
  // declines it, so a learner's session doesn't dead-end on a false positive.
  private common() {
    return { model: this.model, betas: [FALLBACK_BETA], fallbacks: "default" as const };
  }

  async structured<S extends z.ZodType>({ system, user, schema, effort = "high", onUsage }: { system: string; user: string; schema: S } & Common) {
    // Streaming avoids HTTP timeouts on large outputs such as a full curriculum.
    const stream = this.client.beta.messages.stream({
      ...this.common(),
      max_tokens: 64000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort, format: betaZodOutputFormat(schema) },
    });
    const msg = await stream.finalMessage();
    await onUsage?.(toUsage(msg.model, msg.usage));
    if (msg.stop_reason === "refusal") throw new Error("The model declined this request. Try rephrasing the topic.");
    if (msg.stop_reason === "max_tokens") throw new Error("The response was too long and got cut off. Try a narrower topic.");
    if (msg.parsed_output == null) throw new Error("The model returned output that did not match the expected format.");
    return msg.parsed_output as z.infer<S>;
  }

  /** Web search via Anthropic's server tool; continues through pause_turn. */
  async searchText({ system, user, effort = "medium", maxSearches = 8, onUsage }: { system: string; user: string; maxSearches?: number } & Common): Promise<SearchResult> {
    const sources = new Map<string, WebSource>();
    // Content blocks are passed back unchanged on pause_turn, so keep them loosely typed.
    const paused: unknown[] = [];
    let text = "";
    for (let turn = 0; turn < 5; turn++) {
      let msg;
      try {
        const stream = this.client.beta.messages.stream({
          ...this.common(),
          max_tokens: 32000,
          system,
          messages: [{ role: "user", content: user }, ...(paused.length ? [{ role: "assistant", content: paused }] : [])] as never,
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: maxSearches }] as never,
          output_config: { effort },
        });
        msg = await stream.finalMessage();
      } catch (e) {
        // Web search disabled for the organization (400): research from the model's knowledge instead.
        if (turn === 0 && e instanceof Anthropic.APIError && e.status === 400 && /web.?search/i.test(e.message)) {
          return { text: await this.text({ system, user, effort, onUsage }), sources: [], searched: false };
        }
        throw e;
      }
      await onUsage?.(toUsage(msg.model, msg.usage));
      if (msg.stop_reason === "refusal") throw new Error("The model declined this request. Try rephrasing the topic.");
      for (const block of msg.content as unknown as Record<string, unknown>[]) {
        if (block.type === "text") {
          text += block.text as string;
          for (const c of (block.citations as { url?: string; title?: string }[] | null) ?? []) if (c.url) sources.set(c.url, { url: c.url, title: c.title ?? c.url });
        } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content as { url?: string; title?: string; page_age?: string }[]) {
            if (r.url) sources.set(r.url, { url: r.url, title: r.title ?? r.url, ...(r.page_age ? { pageAge: r.page_age } : {}) });
          }
        }
      }
      if (msg.stop_reason !== "pause_turn") break;
      paused.push(...(msg.content as unknown[]));
    }
    return { text, sources: [...sources.values()], searched: true };
  }

  async text({ system, user, effort = "low", onUsage }: { system: string; user: string } & Common) {
    const msg = await this.client.beta.messages.create({
      ...this.common(),
      max_tokens: 4000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort },
    });
    await onUsage?.(toUsage(msg.model, msg.usage));
    if (msg.stop_reason === "refusal") throw new Error("The model declined this request.");
    return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  }

  async *stream({ system, messages, effort = "medium", onUsage }: { system: string; messages: ChatMessage[] } & Common) {
    const stream = this.client.beta.messages.stream({
      ...this.common(),
      max_tokens: 16000,
      // Cache the system prompt + growing transcript across turns.
      cache_control: { type: "ephemeral" },
      system,
      messages,
      output_config: { effort },
    });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
    }
    const final = await stream.finalMessage();
    await onUsage?.(toUsage(final.model, final.usage));
    if (final.stop_reason === "refusal") yield "\n\n_(The tutor couldn't continue with that message. Try rephrasing.)_";
  }
}
