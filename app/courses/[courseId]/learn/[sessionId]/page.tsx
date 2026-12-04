"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "@/lib/api";
import type { ChatTurn, Session, SessionReview } from "@/src/engine/types";

export default function LearnPage() {
  const { courseId, sessionId } = useParams<{ courseId: string; sessionId: string }>();
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [ending, setEnding] = useState(false);
  const [review, setReview] = useState<SessionReview | null>(null);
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
    api<{ session: Session }>(base).then(({ session }) => {
      setSession(session);
      setTurns(session.turns);
      if (!opened.current && session.turns.length === 0 && !session.endedAt) {
        opened.current = true;
        send(null);
      }
    }, (e) => setError(e.message));
  }, [base, send]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, review]);

  async function end() {
    setEnding(true);
    try {
      const r = await api<{ review: SessionReview | null }>(`${base}/end`, {});
      if (!r.review) router.push(`/courses/${courseId}`);
      else setReview(r.review);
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
      <p className="small muted">{session?.kind === "review" ? "Spaced review" : "Lesson"} · unit {session?.unitId}</p>
      <div className="chat">
        {turns.map((t, i) => (
          <div key={i} className={`msg ${t.role === "user" ? "learner" : "tutor"}`}>
            {t.role === "assistant" && !t.content ? <span className="muted"><span className="spinner" />Thinking…</span> : <ReactMarkdown remarkPlugins={[remarkGfm]}>{t.content}</ReactMarkdown>}
          </div>
        ))}
        {error && <p className="error">{error}</p>}
        {review && (
          <div className="card">
            <h3>Session saved</h3>
            <p>{review.summary}</p>
            <ul className="small">
              {review.objectives.map((o) => (
                <li key={o.id}>{o.id}: {Math.round(o.mastery * 100)}% · <span className="muted">{o.evidence}</span></li>
              ))}
            </ul>
            {review.misconceptions.length > 0 && <p className="small"><strong>To fix next time:</strong> {review.misconceptions.join("; ")}</p>}
            <p className="small"><strong>Next:</strong> {review.nextFocus}</p>
            <Link className="btn" href={`/courses/${courseId}`}>Back to course</Link>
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
