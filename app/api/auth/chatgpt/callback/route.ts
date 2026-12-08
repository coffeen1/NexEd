import { completeSignIn, isChatGPTSignInAllowed } from "@/src/providers/chatgpt-auth";
import { listChatGPTModels } from "@/src/providers/chatgpt-llm";
import { hasAnthropicCredentials, providers } from "@/src/server";

/** OpenAI redirects here (on 127.0.0.1) after the learner approves plan usage. */
export async function GET(req: Request) {
  if (!isChatGPTSignInAllowed()) return Response.json({ error: "ChatGPT sign-in is only available on self-hosted installs." }, { status: 403 });
  const url = new URL(req.url);
  const { settings, pending, tokens } = providers();
  const state = url.searchParams.get("state") ?? "";
  const p = pending.get(state);
  pending.delete(state);
  const back = new URL(p?.returnTo ?? `${url.origin}/settings`);
  try {
    const current = (await settings.get()).chatgpt;
    if (!current) throw new Error("Start the ChatGPT sign-in from Settings.");
    const next = await completeSignIn(current, p, url.searchParams);
    await settings.update((s) => {
      s.chatgpt = next;
    });
    // Pick a default model so the account works right away; it can be changed in Settings.
    if (!next.model) {
      const models = await listChatGPTModels(tokens).catch(() => []);
      if (models[0]) await settings.update((s) => void (s.chatgpt && (s.chatgpt.model = models[0].slug)));
    }
    // With no real Anthropic account, switch to ChatGPT right away instead of leaving a second "Use ChatGPT" step.
    const after = await settings.get();
    if (after.provider !== "chatgpt" && after.chatgpt?.model && !(await hasAnthropicCredentials())) await settings.update((s) => void (s.provider = "chatgpt"));
    back.searchParams.set("connected", "1");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "ChatGPT sign-in failed.");
  }
  return Response.redirect(back.toString(), 302);
}
