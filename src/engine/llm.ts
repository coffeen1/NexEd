import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type ChatMessage = { role: "user" | "assistant"; content: string };

/**
 * Model port. The engine only talks to this interface, so a hosted service can
 * add metering, per-plan model choice, or another provider without touching
 * teaching logic.
 */
export interface LLM {
  /** One call that returns JSON validated against `schema`. */
  structured<S extends z.ZodType>(args: { system: string; user: string; schema: S; effort?: Effort }): Promise<z.infer<S>>;
  /** Plain text completion. */
  text(args: { system: string; user: string; effort?: Effort }): Promise<string>;
  /** Streamed tutor reply. Yields text chunks. */
  stream(args: { system: string; messages: ChatMessage[]; effort?: Effort }): AsyncIterable<string>;
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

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

  async structured<S extends z.ZodType>({ system, user, schema, effort = "high" }: { system: string; user: string; schema: S; effort?: Effort }) {
    // Streaming avoids HTTP timeouts on large outputs such as a full curriculum.
    const stream = this.client.beta.messages.stream({
      ...this.common(),
      max_tokens: 64000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort, format: betaZodOutputFormat(schema) },
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("The model declined this request. Try rephrasing the topic.");
    if (msg.stop_reason === "max_tokens") throw new Error("The response was too long and got cut off. Try a narrower topic.");
    if (msg.parsed_output == null) throw new Error("The model returned output that did not match the expected format.");
    return msg.parsed_output as z.infer<S>;
  }

  async text({ system, user, effort = "low" }: { system: string; user: string; effort?: Effort }) {
    const msg = await this.client.beta.messages.create({
      ...this.common(),
      max_tokens: 4000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort },
    });
    if (msg.stop_reason === "refusal") throw new Error("The model declined this request.");
    return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  }

  async *stream({ system, messages, effort = "medium" }: { system: string; messages: ChatMessage[]; effort?: Effort }) {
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
    if (final.stop_reason === "refusal") yield "\n\n_(The tutor couldn't continue with that message. Try rephrasing.)_";
  }
}
