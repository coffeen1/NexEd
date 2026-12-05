"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api } from "@/lib/api";

type Settings = {
  provider: "anthropic" | "chatgpt";
  status: { ready: boolean; demo: boolean; problem: string | null };
  anthropic: { apiKeySet: boolean; model: string; demoMode: boolean };
  chatgpt: { allowed: boolean; connected: boolean; email: string | null; model: string | null; connectedAt: string | null };
};
type Model = { slug: string; displayName: string };

function SettingsPage() {
  const params = useSearchParams();
  const [s, setS] = useState<Settings | null>(null);
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState(params.get("error") ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Settings>("/api/settings").then(setS, (e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (s?.chatgpt.connected && !models) api<{ models: Model[] }>("/api/settings/models").then((d) => setModels(d.models), (e) => setError(e.message));
  }, [s?.chatgpt.connected, models]);

  async function save(body: { provider?: Settings["provider"]; model?: string }) {
    setBusy(true);
    setError("");
    try {
      setS(await api<Settings>("/api/settings", body, "PATCH"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api("/api/auth/chatgpt/disconnect", {});
      setModels(null);
      setS(await api<Settings>("/api/settings"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!s) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>;
  const c = s.chatgpt;

  return (
    <>
      <h1>AI account</h1>
      <p className="muted">Choose which AI account powers your tutor. You can switch at any time; your courses and memory stay the same.</p>
      <p className={`notice ${s.status.ready && !s.status.demo ? "good" : ""}`}>
        {s.status.demo
          ? "Status: demo mode, no real AI connected."
          : s.status.ready
            ? `Status: ready, using ${s.provider === "chatgpt" ? "ChatGPT" : "the Anthropic API"}.`
            : s.provider === "chatgpt"
              ? `Status: not ready. ${s.status.problem ?? ""}`
              : "Status: no AI connected yet. Connect ChatGPT or add an Anthropic API key below."}
      </p>
      {params.get("connected") && !error && <p className="pill">ChatGPT connected{c.email ? ` as ${c.email}` : ""}.</p>}
      {error && <p className="error">{error}</p>}

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>ChatGPT Plus or Pro</h3>
          {s.provider === "chatgpt" && <span className="pill" style={{ flex: "none", width: "auto" }}>In use</span>}
        </div>
        <p className="small muted">Uses your ChatGPT plan instead of a pay-as-you-go API key. Sessions count against your plan&apos;s usage limits, and AI cost shows as $0.</p>
        {!c.allowed ? (
          <p className="small">ChatGPT sign-in is only available when you run NexEd yourself. Hosted installs need OpenAI&apos;s approval first.</p>
        ) : c.connected ? (
          <>
            <p className="small">Connected{c.email ? ` as ${c.email}` : ""}.</p>
            <label className="small" htmlFor="model">
              Model
            </label>
            <select id="model" value={c.model ?? ""} disabled={busy || !models} onChange={(e) => save({ model: e.target.value })}>
              {!c.model && <option value="">Choose a model</option>}
              {(models ?? (c.model ? [{ slug: c.model, displayName: c.model }] : [])).map((m) => (
                <option key={m.slug} value={m.slug}>
                  {m.displayName}
                </option>
              ))}
            </select>
            <div className="row" style={{ marginTop: 12, gap: 8 }}>
              {s.provider !== "chatgpt" && (
                <button className="btn" disabled={busy || !c.model} onClick={() => save({ provider: "chatgpt" })}>
                  Use ChatGPT
                </button>
              )}
              <button className="btn btn-ghost" disabled={busy} onClick={disconnect}>
                Disconnect
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              <a className="btn" href="/api/auth/chatgpt/start">
                Continue with ChatGPT
              </a>
            </p>
            <p className="small muted">
              You&apos;ll sign in on openai.com and approve plan usage for NexEd. Open NexEd on the same computer it runs on, because OpenAI sends you back to
              127.0.0.1.
            </p>
          </>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Anthropic API (Claude)</h3>
          {s.provider === "anthropic" && (s.anthropic.apiKeySet || s.anthropic.demoMode) && <span className="pill" style={{ flex: "none", width: "auto" }}>In use</span>}
        </div>
        <p className="small muted">Model: {s.anthropic.model}. Billed per token to your Claude Console account.</p>
        <p className="small">
          {s.anthropic.demoMode
            ? "Demo mode is on (NEXED_FAKE_LLM=1): instead of Claude, a stand-in returns the same sample real-estate content for every course. Restart with plain `npm run dev` to turn it off."
            : s.anthropic.apiKeySet
              ? "Credentials found."
              : "Not connected: no ANTHROPIC_API_KEY set. Add a key to .env.local (or run `ant auth login`), then restart NexEd."}
        </p>
        {s.provider !== "anthropic" && (
          <button className="btn" disabled={busy} onClick={() => save({ provider: "anthropic" })}>
            Use Anthropic API
          </button>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>What about Claude Pro or Max?</h3>
        <p className="small muted">
          Anthropic doesn&apos;t allow other apps to sign in with Claude.ai or use Pro, Max or Team plan limits, so NexEd can&apos;t connect a Claude subscription.
          Use an Anthropic API key or `ant auth login` (Claude Console) instead.
        </p>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <SettingsPage />
    </Suspense>
  );
}
