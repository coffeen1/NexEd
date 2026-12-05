"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "@/lib/api";
import { demonstratedObjectives, stripMarkers } from "@/src/engine/markers";
import type { ChatTurn, Objective, Session, SessionReview } from "@/src/engine/types";

type SkillResult = { id: string; text: string; state: "new" | "weak" | "confirming" | "solid"; status: string; nextCheck: string | null };
type View = { session: Session; unit: { id: string; title: string; summary: string }; objectives: Objective[] };

export default function LearnPage() {
  const { courseId, sessionId } = useParams<{ courseId: string; sessionId: string }>();
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [ending, setEnding] = useState(false);
  const [review, setReview] = useState<SessionReview | null>(null);
  const [skills, setSkills] = useState<SkillResult[]>([]);
  const [drillAvailable, setDrillAvailable] = useState(false);
  const [error, setError] = useState("");
  const opened = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const base = `/api/courses/${courseId}/sessions/${sessionId}`;

  const send = useCallback(
    async (message: string | null) => {
      setStreaming(true);
      setError("");
      const now = new Date().toISOString();
      setTurns((t) => [...t, ...(message ? [{ role: "user" as const, content: message, at: now }] : []), { role: "assistant" as const, content: "", at: now }]);
      try {
        const res = await fetch(`${base}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }) });
        if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "The tutor is unavailable right now.");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          setTurns((t) => {
            const copy = t.slice();
            const last = copy[copy.length - 1];
            // The placeholder can be missing if the transcript was reloaded mid-stream; start a new tutor turn then.
            if (last?.role !== "assistant") return [...copy, { role: "assistant" as const, content: text, at: now }];
            copy[copy.length - 1] = { ...last, content: last.content + text };
            return copy;
          });
        }
      } catch (e) {
        setError((e as Error).message);
        setTurns((t) => (t[t.length - 1]?.content === "" ? t.slice(0, -1) : t));
        if (message) setDraft(message);
      }
      setStreaming(false);
    },
    [base],
  );

  useEffect(() => {
    // Ignore a response that arrives after this effect was cleaned up (React runs effects twice in development),
    // otherwise it would wipe the tutor's opening message while it streams in.
    let live = true;
    api<View>(base).then((v) => {
      if (!live) return;
      const { session } = v;
      setView(v);
      setSession(session);
      setTurns(session.turns);
      if (!opened.current && session.turns.length === 0 && !session.endedAt) {
        opened.current = true;
        send(null);
      }
    }, (e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [base, send]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, review]);

  async function end() {
    setEnding(true);
    try {
      const r = await api<{ review: SessionReview | null; skills?: SkillResult[]; drillAvailable?: boolean }>(`${base}/end`, {});
      if (!r.review) router.push(`/courses/${courseId}`);
      else {
        setReview(r.review);
        setSkills(r.skills ?? []);
        setDrillAvailable(!!r.drillAvailable);
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setEnding(false);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft("");
    send(text);
  }

  const ended = !!session?.endedAt || !!review;
  const objectives = view?.objectives ?? [];
  const done = new Set(demonstratedObjectives(turns, objectives.map((o) => o.id)));

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <Link href={`/courses/${courseId}`}>← Course</Link>
        {!ended && (
          <button className="btn btn-small btn-ghost" disabled={ending || streaming} onClick={end}>
            {ending ? (<><span className="spinner" />Saving progress…</>) : "End session & save progress"}
          </button>
        )}
      </div>
      <h1 style={{ marginTop: 16 }}>{view?.unit.title ?? "Loading…"}</h1>
      <p className="small muted">{session?.kind === "review" ? "Spaced review" : session?.kind === "practice" ? "Practice" : session?.kind === "project" ? "Project" : session?.kind === "drill" ? "Weak-spot drill" : "Lesson"}{view ? ` · ${view.unit.summary}` : ""}</p>
      {objectives.length > 0 && (
        <details className="card checklist" open>
          <summary>
            <strong>Objectives</strong> <span className="muted small">{done.size}/{objectives.length} shown so far</span>
          </summary>
          <ul>
            {objectives.map((o) => (
              <li key={o.id} className={done.has(o.id) ? "done" : ""}>
                <span aria-hidden>{done.has(o.id) ? "✓" : "○"}</span> {o.text}
              </li>
            ))}
          </ul>
          {done.size === objectives.length && !ended && <p className="small" style={{ marginBottom: 0 }}>All objectives shown. End the session to save your progress.</p>}
        </details>
      )}
      <div className="chat">
        {turns.map((t, i) => (
          <div key={i} className={`msg ${t.role === "user" ? "learner" : "tutor"}`}>
            {t.role === "assistant" && !t.content ? <span className="muted"><span className="spinner" />Thinking…</span> : <ReactMarkdown remarkPlugins={[remarkGfm]}>{t.role === "assistant" ? stripMarkers(t.content) : t.content}</ReactMarkdown>}
          </div>
        ))}
        {error && <p className="error">{error}</p>}
        {review && (
          <div className="card">
            <h3>Session saved</h3>
            <p>{review.summary}</p>
            <ul className="small">
              {review.objectives.map((o) => (
                <li key={o.id}>{objectives.find((x) => x.id === o.id)?.text ?? o.id}: {Math.round(o.mastery * 100)}% · <span className="muted">{o.evidence}</span></li>
              ))}
            </ul>
            {review.misconceptions.length > 0 && <p className="small"><strong>To fix next time:</strong> {review.misconceptions.join("; ")}</p>}
            {skills.length > 0 && (
              <>
                <p className="small" style={{ marginBottom: 4 }}><strong>Where each skill stands now</strong></p>
                <ul className="small">
                  {skills.map((k) => (
                    <li key={k.id}>
                      <span className={`pill ${k.state === "weak" ? "warn" : k.state === "solid" ? "good" : ""}`}>{k.state === "confirming" ? "checking it stuck" : k.state}</span>
                      {k.text} <span className="muted">· {k.status}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="small"><strong>Next:</strong> {review.nextFocus}</p>
            <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {drillAvailable && (
                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      const { session: s } = await api<{ session: Session }>(`/api/courses/${courseId}/sessions`, { unitId: "drill", kind: "drill" });
                      router.push(`/courses/${courseId}/learn/${s.id}`);
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Drill my weak spots now
                </button>
              )}
              <Link className={`btn${drillAvailable ? " btn-ghost" : ""}`} href={`/courses/${courseId}`}>Back to course</Link>
            </p>
          </div>
        )}
        <div ref={bottom} />
      </div>
      {!ended && (
        <div className="composer">
          <form onSubmit={submit}>
            <textarea
              rows={2}
              placeholder="Answer, ask a question, or think out loud…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) submit(e);
              }}
            />
            <button className="btn" disabled={streaming || !draft.trim()}>Send</button>
          </form>
        </div>
      )}
    </>
  );
}
