"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAIStatus } from "@/lib/ai-status";
import { api } from "@/lib/api";
import { LEVEL_LABELS as LABELS } from "@/lib/levels";
import { LEVELS, type Course } from "@/src/engine/types";

const DEMO_TOPIC = "Real estate finance";

export default function NewCourse() {
  const router = useRouter();
  const [form, setForm] = useState({ topic: "", currentLevel: "beginner", targetLevel: "expert", hoursPerWeek: 5, goal: "", background: "", placement: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: string, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const status = useAIStatus();
  // The demo has one sample course, so the topic is fixed rather than silently ignored.
  const topic = status?.demo ? DEMO_TOPIC : form.topic;
  const levelProblem = LEVELS.indexOf(form.targetLevel as (typeof LEVELS)[number]) <= LEVELS.indexOf(form.currentLevel as (typeof LEVELS)[number]) ? "Pick a target level above your current level." : "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (levelProblem) return setError(levelProblem);
    setBusy(true);
    setError("");
    try {
      const { course } = await api<{ course: Course }>("/api/courses", { ...form, topic });
      router.push(`/courses/${course.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (status && !status.ready)
    return (
      <div className="card">
        <h1>Connect an AI account first</h1>
        <p>NexEd needs an AI to write your placement quiz, plan your curriculum and tutor you, and none is connected yet.</p>
        <p className="small muted">{status.problem}</p>
        <p>
          <Link href="/settings" className="btn">Set up AI account</Link>
        </p>
      </div>
    );

  return (
    <form onSubmit={submit} className="card">
      <h1>What do you want to learn?</h1>
      {status?.demo && (
        <p className="notice">
          This demo has one sample course, real estate finance, so the topic is fixed. Pick your levels and click through: it works the same way for any topic when NexEd runs with an AI account.
        </p>
      )}
      <label htmlFor="topic">Topic</label>
      <input id="topic" required minLength={2} placeholder="e.g. Real estate finance" value={topic} readOnly={!!status?.demo} onChange={(e) => set("topic", e.target.value)} />
      <div className="row">
        <div>
          <label htmlFor="cur">Your level now</label>
          <select id="cur" value={form.currentLevel} onChange={(e) => set("currentLevel", e.target.value)}>
            {LEVELS.map((l) => (
              <option key={l} value={l}>{LABELS[l]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tgt">Level you want to reach</label>
          <select id="tgt" value={form.targetLevel} onChange={(e) => set("targetLevel", e.target.value)}>
            {LEVELS.filter((l) => l !== "none").map((l) => (
              <option key={l} value={l}>{LABELS[l]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="hrs">Hours per week</label>
          <input id="hrs" type="number" min={0.5} max={80} step={0.5} value={form.hoursPerWeek} onChange={(e) => set("hoursPerWeek", Number(e.target.value))} />
        </div>
      </div>
      <label htmlFor="goal">Why do you want to learn it? <span className="muted small">(optional, sharpens the plan)</span></label>
      <textarea id="goal" rows={2} placeholder="e.g. I want to underwrite my own rental deals and talk credibly with lenders" value={form.goal} onChange={(e) => set("goal", e.target.value)} />
      <label htmlFor="bg">What do you already know? <span className="muted small">(optional)</span></label>
      <textarea id="bg" rows={2} placeholder="e.g. Comfortable with Excel, took one accounting class" value={form.background} onChange={(e) => set("background", e.target.value)} />
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 400 }}>
        <input type="checkbox" style={{ width: "auto" }} checked={form.placement} onChange={(e) => set("placement", e.target.checked)} />
        Take a short placement quiz first so the plan skips what I already know (recommended)
      </label>
      {levelProblem && <p className="small" style={{ color: "var(--warn)" }}>{levelProblem}</p>}
      {error && <p className="error">{error}</p>}
      <p>
        <button className="btn" disabled={busy || !status || !!levelProblem}>
          {busy ? (<><span className="spinner" />{form.placement ? "Writing your placement quiz…" : "Creating…"}</>) : "Continue"}
        </button>
      </p>
    </form>
  );
}
