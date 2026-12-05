import type { ProviderSettings } from "./settings";

/**
 * Whether NexEd has a real AI behind it right now. Course creation, planning
 * and tutoring are refused when it doesn't, so the app never quietly serves
 * placeholder content as if it were a real course.
 */
export type AIStatus = {
  /** True when a model (or demo mode) can answer. */
  ready: boolean;
  /** True when the active account is the offline demo model (NEXED_FAKE_LLM=1). */
  demo: boolean;
  /** What to tell the learner when `ready` is false. */
  problem: string | null;
};

export type StatusInputs = {
  settings: ProviderSettings;
  demoMode: boolean;
  anthropicCredentials: boolean;
  chatgptAllowed: boolean;
};

export const NO_AI_MESSAGE = "Connect your ChatGPT plan or paste a Claude API key on the AI account page to start learning.";

export function aiStatusFrom({ settings, demoMode, anthropicCredentials, chatgptAllowed }: StatusInputs): AIStatus {
  if (settings.provider === "chatgpt") {
    const c = settings.chatgpt;
    if (!chatgptAllowed) return { ready: false, demo: false, problem: "ChatGPT sign-in is turned off on this install. Choose another AI account." };
    if (!c?.accessToken || !c.refreshToken) return { ready: false, demo: false, problem: "Your ChatGPT account is disconnected. Open AI account and continue with ChatGPT again." };
    if (!c.model) return { ready: false, demo: false, problem: "Pick a ChatGPT model on the AI account page first." };
    return { ready: true, demo: false, problem: null };
  }
  if (demoMode) return { ready: true, demo: true, problem: null };
  if (anthropicCredentials) return { ready: true, demo: false, problem: null };
  return { ready: false, demo: false, problem: NO_AI_MESSAGE };
}

/** Thrown before any model call when no AI account is connected. */
export class NoAIAccountError extends Error {
  constructor(message = NO_AI_MESSAGE) {
    super(message);
    this.name = "NoAIAccountError";
  }
}
