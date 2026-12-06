import { z } from "zod";
import type { ChatMessage, Effort, LLM, SearchResult, UsageSink, WebSource } from "../engine/llm";
import type { Usage } from "../engine/usage";
import { ChatGPTAuthError, RESOURCE, refreshConnection } from "./chatgpt-auth";
import type { ChatGPTConnection, SettingsStore } from "./settings";

/**
 * LLM port backed by the learner's own ChatGPT plan (Sign in with ChatGPT).
 * Constraints of plan-usage tokens on the Responses API:
 *  - `store: false` and `stream: true` are required; success is only the
 *    `response.completed` event.
 *  - No system-role messages and no sampling knobs, so the system prompt is
 *    sent as a clearly labelled first user turn.
 *  - Structured outputs are requested as plain JSON and validated with zod.
 */

export class ChatGPTUsageLimitError extends Error {}

export type ChatGPTModel = { slug: string; displayName: string };

/** Hands out a valid access token, refreshing and saving rotated tokens when needed. */
export class ChatGPTTokens {
  private refreshing: Promise<ChatGPTConnection> | null = null;
  constructor(
    private readonly store: SettingsStore,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async connection(): Promise<ChatGPTConnection> {
    const conn = (await this.store.get()).chatgpt;
    if (!conn?.accessToken) throw new ChatGPTAuthError("ChatGPT isn't connected. Connect it in Settings.");
    if (conn.expiresAt - Date.now() > 60_000) return conn;
    // One refresh at a time: refresh tokens rotate, so a second parallel refresh would fail.
    this.refreshing ??= (async () => {
      try {
        const next = await refreshConnection(conn, this.fetchImpl);
        await this.store.update((s) => {
          s.chatgpt = next;
        });
        return next;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }
}

export async function listChatGPTModels(tokens: ChatGPTTokens, fetchImpl: typeof fetch = fetch): Promise<ChatGPTModel[]> {
  const conn = await tokens.connection();
  const res = await fetchImpl(`${RESOURCE}/models`, { headers: { Authorization: `Bearer ${conn.accessToken}` } });
  if (res.status === 401) throw new ChatGPTAuthError("Your ChatGPT connection expired. Reconnect it in Settings.");
  if (!res.ok) throw new Error(`Couldn't load your ChatGPT models (${res.status}).`);
  const data = (await res.json()) as { models?: { slug: string; display_name?: string; visibility?: string }[] };
  return (data.models ?? []).filter((m) => m.visibility === "list").map((m) => ({ slug: m.slug, displayName: m.display_name || m.slug }));
}

type InputItem = { role: "user" | "assistant"; content: string };

/** A JSON Schema the reply must follow (Responses API structured output). */
type JsonFormat = { name: string; schema: Record<string, unknown> };

/** System prompts aren't allowed, so the instructions travel as the first user turn. */
export function toInput(system: string, messages: ChatMessage[]): InputItem[] {
  const preamble = `Instructions for this conversation (follow them throughout):\n\n${system}`;
  const [first, ...rest] = messages;
  if (first?.role === "user") return [{ role: "user", content: `${preamble}\n\n---\n\n${first.content}` }, ...rest];
  return [{ role: "user", content: preamble }, ...messages];
}

type OutputItem = {
  type?: string;
  action?: { sources?: { url?: string; title?: string }[] };
  content?: { type?: string; annotations?: { type?: string; url?: string; title?: string }[] }[];
};
type Annotation = { type?: string; url?: string; title?: string };
type SseEvent = { type: string; delta?: string; item?: OutputItem; annotation?: Annotation; response?: { usage?: ResponsesUsage; error?: { code?: string; message?: string }; model?: string; output?: OutputItem[] }; error?: { code?: string; message?: string }; code?: string; message?: string };
type ResponsesUsage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };

/** Parse a server-sent event stream into JSON events. */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    buf += decoder.decode(value, { stream: !done });
    let idx: number;
    while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, "");
      const data = raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data || data === "[DONE]") continue;
      try {
        yield JSON.parse(data) as SseEvent;
      } catch {
        // Ignore keep-alives and malformed lines.
      }
    }
    if (done) return;
  }
}

function failure(code: string | undefined, message: string | undefined): Error {
  if (code === "subscription_sharing_usage_limit_exceeded")
    return new ChatGPTUsageLimitError("You've reached your ChatGPT plan's usage limit for now. Try again later, or switch to an Anthropic API key in Settings.");
  if (code === "subscription_sharing_usage_unavailable")
    return new ChatGPTUsageLimitError("ChatGPT plan usage isn't available for your account right now. Check that you're on Plus or Pro, or switch providers in Settings.");
  return new Error(`ChatGPT returned an error${message ? `: ${message}` : code ? ` (${code})` : ""}.`);
}

export class ChatGPTLLM implements LLM {
  constructor(
    private readonly tokens: ChatGPTTokens,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Reasoning efforts the connected model rejected, so later calls skip straight to one it accepts. */
  private rejected = new Map<string, Set<string>>();

  /** Whether this model accepted the hosted web_search tool; false once it refuses. */
  private searchable = new Map<string, boolean>();

  /** Whether this model accepted strict JSON-schema output; false once it refuses. */
  private strictable = new Map<string, boolean>();

  private async *run(input: InputItem[], onUsage?: UsageSink, effort?: Effort, search?: SearchCollector, format?: JsonFormat): AsyncGenerator<string> {
    const conn = await this.tokens.connection();
    if (!conn.model) throw new Error("Pick a ChatGPT model in Settings first.");
    const model = conn.model;
    const rejected = this.rejected.get(model) ?? new Set<string>();
    this.rejected.set(model, rejected);
    // Ask reasoning models to think as hard as the step deserves (curriculum
    // planning asks for the most). Not every model takes every level, or any
    // reasoning setting at all, so step down on a 400 that names it.
    const candidates = [...reasoningLadder(effort), null].filter((e) => e === null || !rejected.has(e));
    // Live web search is the hosted `web_search` tool (as Codex uses it with a
    // ChatGPT sign-in). If the model or plan refuses it, carry on without.
    let withSearch = !!search && this.searchable.get(model) !== false;
    // Structured replies ask for strict JSON-schema output, so ChatGPT can't
    // drop a field or invent a value. A schema or model that refuses it falls
    // back to asking in the prompt (still validated with zod).
    let withFormat = !!format && this.strictable.get(model) !== false;
    let res: Response | null = null;
    for (let i = 0; i < candidates.length; ) {
      const level = candidates[i];
      res = await this.fetchImpl(`${RESOURCE}/responses`, {
        method: "POST",
        headers: { Authorization: `Bearer ${conn.accessToken}`, "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          model,
          input,
          store: false,
          stream: true,
          ...(level ? { reasoning: { effort: level } } : {}),
          ...(withSearch ? { tools: [{ type: "web_search" }], tool_choice: "auto", include: ["web_search_call.action.sources"] } : {}),
          ...(withFormat && format ? { text: { format: { type: "json_schema", name: format.name, strict: true, schema: format.schema } } } : {}),
        }),
      });
      if (res.status !== 400) break;
      const err = (await res.clone().json().catch(() => ({}))) as { error?: { message?: string; param?: string } };
      const why = `${err.error?.param ?? ""} ${err.error?.message ?? ""}`;
      if (withFormat && /text|format|schema/i.test(why)) {
        withFormat = false;
        if (!/schema/i.test(why)) this.strictable.set(model, false);
        console.warn(`[nexed] ChatGPT refused strict JSON output; asking in the prompt instead: ${why.trim()}`);
        continue;
      }
      if (withSearch && /tool|web_search|include/i.test(why)) {
        withSearch = false;
        this.searchable.set(model, false);
        continue;
      }
      if (!level || !/reasoning/i.test(why)) break;
      rejected.add(level);
      i++;
    }
    if (search) search.searched = withSearch;
    if (!res) throw new Error("ChatGPT request failed.");
    if (res.status === 401) throw new ChatGPTAuthError("Your ChatGPT connection expired. Reconnect it in Settings.");
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw failure(err.error?.code, err.error?.message ?? `status ${res.status}`);
    }
    let completed = false;
    for await (const ev of parseSse(res.body)) {
      if (ev.type === "response.output_text.delta" && ev.delta) yield ev.delta;
      else if (ev.type === "response.output_item.done" && ev.item) search?.item(ev.item);
      else if (ev.type === "response.output_text.annotation.added" && ev.annotation) search?.annotation(ev.annotation);
      else if (ev.type === "response.completed") {
        completed = true;
        for (const item of ev.response?.output ?? []) search?.item(item);
        const u = ev.response?.usage ?? {};
        const cached = u.input_tokens_details?.cached_tokens ?? 0;
        const usage: Usage = {
          // Plan usage isn't billed per token, so it is tracked under a model with no list price ($0).
          model: `chatgpt:${ev.response?.model ?? conn.model}`,
          inputTokens: Math.max(0, (u.input_tokens ?? 0) - cached),
          outputTokens: u.output_tokens ?? 0,
          cacheReadTokens: cached,
          cacheWriteTokens: 0,
        };
        await onUsage?.(usage);
      } else if (ev.type === "response.failed" || ev.type === "response.incomplete") {
        const e = ev.response?.error;
        throw failure(e?.code, e?.message ?? (ev.type === "response.incomplete" ? "the response was cut off" : undefined));
      } else if (ev.type === "error") {
        throw failure(ev.error?.code ?? ev.code, ev.error?.message ?? ev.message);
      }
    }
    if (!completed) throw new Error("ChatGPT stopped before finishing its answer. Please try again.");
  }

  private async collect(input: InputItem[], onUsage?: UsageSink, effort?: Effort, format?: JsonFormat): Promise<string> {
    let out = "";
    for await (const chunk of this.run(input, onUsage, effort, undefined, format)) out += chunk;
    return out;
  }

  async structured<S extends z.ZodType>({ system, user, schema, onUsage, effort }: { system: string; user: string; schema: S; onUsage?: UsageSink; effort?: Effort }): Promise<z.infer<S>> {
    const json = z.toJSONSchema(schema) as Record<string, unknown>;
    const format: JsonFormat = { name: "reply", schema: json };
    const ask = `${user}\n\nReply with a single JSON object and nothing else (no prose, no code fences). It must match this JSON Schema:\n${JSON.stringify(json)}`;
    let input = toInput(system, [{ role: "user", content: ask }]);
    let lastError = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await this.collect(input, onUsage, effort, format);
      const parsed = schema.safeParse(extractJson(raw));
      if (parsed.success) return parsed.data as z.infer<S>;
      lastError = parsed.error.message;
      console.warn(`[nexed] ChatGPT reply ${attempt + 1} didn't match the schema:`, lastError.slice(0, 2000));
      input = [...input, { role: "assistant", content: raw }, { role: "user", content: `That didn't match the schema:\n${lastError}\nReply again with only the corrected JSON object.` }];
    }
    throw new Error("ChatGPT returned output that did not match the expected format. Please try again.");
  }

  async searchText({ system, user, onUsage, effort = "medium" }: { system: string; user: string; maxSearches?: number; onUsage?: UsageSink; effort?: Effort }): Promise<SearchResult> {
    const search = new SearchCollector();
    let text = "";
    for await (const chunk of this.run(toInput(system, [{ role: "user", content: user }]), onUsage, effort, search)) text += chunk;
    return { text, sources: search.list(), searched: search.searched };
  }

  async text({ system, user, onUsage, effort }: { system: string; user: string; onUsage?: UsageSink; effort?: Effort }): Promise<string> {
    return this.collect(toInput(system, [{ role: "user", content: user }]), onUsage, effort);
  }

  async *stream({ system, messages, onUsage, effort }: { system: string; messages: ChatMessage[]; onUsage?: UsageSink; effort?: Effort }): AsyncIterable<string> {
    yield* this.run(toInput(system, messages), onUsage, effort);
  }
}

/** Gathers the pages the web_search tool consulted or cited during one response. */
export class SearchCollector {
  searched = false;
  private sources = new Map<string, WebSource>();
  private add(url: string | undefined, title: string | undefined) {
    if (!url || !/^https?:\/\//.test(url)) return;
    const prev = this.sources.get(url);
    if (!prev || (prev.title === url && title)) this.sources.set(url, { url, title: title || url });
  }
  annotation(a: Annotation) {
    if (a.type === "url_citation") this.add(a.url, a.title);
  }
  item(item: OutputItem) {
    if (item.type === "web_search_call") for (const s of item.action?.sources ?? []) this.add(s.url, s.title);
    if (item.type === "message") for (const c of item.content ?? []) for (const a of c.annotations ?? []) this.annotation(a);
  }
  list(): WebSource[] {
    return [...this.sources.values()];
  }
}

/**
 * OpenAI reasoning levels to try for an effort, strongest first. "xhigh" only
 * exists on newer models; anything rejected falls through to the next.
 */
export function reasoningLadder(effort: Effort | undefined): string[] {
  switch (effort) {
    case "max":
    case "xhigh":
      return ["xhigh", "high"];
    case "high":
      return ["high"];
    case "medium":
      return ["medium"];
    case "low":
      return ["low"];
    default:
      return [];
  }
}

/**
 * Pull the JSON object out of a reply, tolerating code fences or stray prose.
 * The reply itself is tried first: lesson text often holds Markdown code
 * blocks inside its JSON strings, and those must not be mistaken for a fence
 * wrapped around the whole reply.
 */
export function extractJson(raw: string): unknown {
  const tryParse = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  };
  const text = raw.trim();
  const whole = tryParse(text);
  if (whole !== undefined) return whole;
  // A fence wrapped around the whole reply: ```json ... ``` (greedy, so inner fences stay inside).
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*)```$/);
  if (fenced) {
    const inner = tryParse(fenced[1].trim());
    if (inner !== undefined) return inner;
  }
  // Prose around the object: take the outermost braces.
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) return tryParse(text.slice(start, end + 1));
  return undefined;
}
