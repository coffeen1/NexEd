import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Which AI account powers this NexEd installation. Stored locally in
 * <data>/settings/provider.json (never committed; the data folder is
 * git-ignored). Tokens here are secrets: they never leave the server.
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

export type ProviderSettings = {
  provider: ProviderName;
  chatgpt: ChatGPTConnection | null;
};

export const DEFAULT_SETTINGS: ProviderSettings = { provider: "anthropic", chatgpt: null };

export class SettingsStore {
  private cache: ProviderSettings | null = null;
  constructor(private readonly file: string) {}

  static forDataDir(dataDir: string) {
    return new SettingsStore(path.join(dataDir, "settings", "provider.json"));
  }

  async get(): Promise<ProviderSettings> {
    if (this.cache) return structuredClone(this.cache);
    try {
      this.cache = { ...DEFAULT_SETTINGS, ...(JSON.parse(await fs.readFile(this.file, "utf8")) as Partial<ProviderSettings>) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.cache = structuredClone(DEFAULT_SETTINGS);
    }
    return structuredClone(this.cache);
  }

  async update(fn: (s: ProviderSettings) => ProviderSettings | void): Promise<ProviderSettings> {
    const current = await this.get();
    const next = fn(current) ?? current;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    // 0600: the file holds OAuth tokens.
    await fs.writeFile(tmp, JSON.stringify(next, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, this.file);
    this.cache = structuredClone(next);
    return structuredClone(next);
  }
}
