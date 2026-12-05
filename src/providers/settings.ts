import { FsDocStore, type DocStore } from "../storage/doc-store";

/**
 * Which AI account powers this NexEd installation. Stored in the memory
 * folder at settings/provider.json (locally <data>/settings/provider.json,
 * never committed; the data folder is git-ignored). Tokens here are secrets: they never leave the server.
 */
export type ChatGPTConnection = {
  /** Stable id for this installation, required by OpenAI's flow. */
  hostId: string;
  /** Client id OpenAI issued to this installation on first sign-in (oaiapp_...). */
  clientId: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
  email: string | null;
  /** Model slug chosen from the account's model list. */
  model: string | null;
  connectedAt: string | null;
};

export type ProviderName = "anthropic" | "chatgpt";

/** A Claude API key pasted on the AI account page. A server ANTHROPIC_API_KEY takes priority. */
export type AnthropicConnection = { apiKey: string; addedAt: string };

/**
 * A Canvas LMS personal access token for "study for my class" imports. Stays
 * in this file on the learner's own machine and is only sent to baseUrl.
 */
export type CanvasConnection = { baseUrl: string; token: string; userName: string; addedAt: string };

export type ProviderSettings = {
  provider: ProviderName;
  chatgpt: ChatGPTConnection | null;
  anthropic?: AnthropicConnection | null;
  canvas?: CanvasConnection | null;
};

export const DEFAULT_SETTINGS: ProviderSettings = { provider: "anthropic", chatgpt: null, anthropic: null };

/** Show only enough of a key to recognise it. */
export const maskKey = (key: string) => (key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : "…");

export class SettingsStore {
  private cache: ProviderSettings | null = null;
  constructor(
    private readonly docs: DocStore,
    private readonly key = "settings/provider.json",
  ) {}

  static forDataDir(dataDir: string) {
    return new SettingsStore(new FsDocStore(dataDir));
  }

  async get(): Promise<ProviderSettings> {
    if (this.cache) return structuredClone(this.cache);
    const text = await this.docs.read(this.key);
    this.cache = text === null ? structuredClone(DEFAULT_SETTINGS) : { ...DEFAULT_SETTINGS, ...(JSON.parse(text) as Partial<ProviderSettings>) };
    return structuredClone(this.cache);
  }

  async update(fn: (s: ProviderSettings) => ProviderSettings | void): Promise<ProviderSettings> {
    const current = await this.get();
    const next = fn(current) ?? current;
    // secret: the file holds OAuth tokens (0600 on disk).
    await this.docs.write(this.key, JSON.stringify(next, null, 2) + "\n", { secret: true });
    this.cache = structuredClone(next);
    return structuredClone(next);
  }
}
