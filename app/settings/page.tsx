"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api } from "@/lib/api";

type Settings = {
  provider: "anthropic" | "chatgpt";
  status: { ready: boolean; demo: boolean; problem: string | null };
  anthropic: { apiKeySet: boolean; model: string; demoMode: boolean; keySource: "server" | "app" | null; savedKey: string | null; canSaveKey: boolean };
  chatgpt: { allowed: boolean; connected: boolean; email: string | null; model: string | null; connectedAt: string | null };
};
type Model = { slug: string; displayName: string };

function SettingsPage() {
  const params = useSearchParams();
  const [s, setS] = useState<Settings | null>(null);
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState(params.get("error") ?? "");
  const [busy, setBusy] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [keySaved, setKeySaved] = useState(false);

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

  async function saveKey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setKeySaved(false);
    try {
      await api("/api/settings/anthropic-key", { apiKey: keyInput });
      setKeyInput("");
      setKeySaved(true);
      setS(await api<Settings>("/api/settings"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setBusy(true);
    setError("");
    try {
      await api("/api/settings/anthropic-key", {}, "DELETE");
      setKeySaved(false);
      setS(await api<Settings>("/api/settings"));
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
          ? "This is a demo, so no AI is connected here and courses use pre-written sample content. When you run NexEd yourself, you connect one of the accounts below."
          : s.status.ready
            ? `Status: ready, using ${s.provider === "chatgpt" ? "ChatGPT" : "the Anthropic API"}.`
            : s.provider === "chatgpt"
              ? `Status: not ready. ${s.status.problem ?? ""}`
              : "Status: no AI connected yet. Pick one option below; it takes about a minute."}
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
          <h3 style={{ margin: 0 }}>Claude API key</h3>
          {s.provider === "anthropic" && s.anthropic.apiKeySet && !s.anthropic.demoMode && <span className="pill" style={{ flex: "none", width: "auto" }}>In use</span>}
        </div>
        <p className="small muted">Pay as you go with a Claude API key (model: {s.anthropic.model}). Billed per token to your Claude Console account.</p>
        {s.anthropic.demoMode ? (
          <p className="small">
            Not available in this demo: it runs on pre-written sample content instead of an AI.
          </p>
        ) : s.anthropic.keySource === "server" ? (
          <p className="small">Using the API key set on the server.</p>
        ) : s.anthropic.savedKey ? (
          <div className="row" style={{ alignItems: "center", gap: 8 }}>
            <p className="small" style={{ margin: 0 }}>
              {keySaved ? "Key saved and working: " : "Key saved: "}
              <code>{s.anthropic.savedKey}</code>
            </p>
            <button className="btn btn-small btn-ghost" disabled={busy} onClick={removeKey}>
              Remove key
            </button>
          </div>
        ) : !s.anthropic.canSaveKey ? (
          <p className="small">This NexEd is open to anyone with the link, so it won&apos;t store an API key. The owner can set an access password first.</p>
        ) : (
          <form onSubmit={saveKey}>
            <ol className="small" style={{ paddingLeft: 18 }}>
              <li>
                Open{" "}
                <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
                  Claude Console → API keys
                </a>{" "}
                and click <strong>Create key</strong> (add a few dollars of credit under Billing if you haven&apos;t).
              </li>
              <li>Paste it here. NexEd checks it works before saving it.</li>
            </ol>
            <div className="row" style={{ gap: 8 }}>
              <input
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="sk-ant-…"
                aria-label="Claude API key"
                autoComplete="off"
                spellCheck={false}
                style={{ flex: 1, minWidth: 220 }}
              />
              <button className="btn" type="submit" disabled={busy || !keyInput.trim()} style={{ flex: "none" }}>
                {busy ? "Checking…" : "Save key"}
              </button>
            </div>
            <p className="small muted">The key stays on the NexEd server and is never shown again in full.</p>
          </form>
        )}
        {s.provider !== "anthropic" && (s.anthropic.apiKeySet || s.anthropic.demoMode) && (
          <button className="btn" disabled={busy} onClick={() => save({ provider: "anthropic" })}>
            Use Anthropic API
          </button>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>What about Claude Pro or Max?</h3>
        <p className="small muted">
          Anthropic doesn&apos;t allow other apps to sign in with Claude.ai or use Pro, Max or Team plan limits, so NexEd can&apos;t connect a Claude subscription.
          Use a Claude API key above instead.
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
