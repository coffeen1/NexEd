"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { api, minutesLabel } from "@/lib/api";
import type { Course, Curriculum, PlacementResult, Progress, Session, Unit } from "@/src/engine/types";

type Question = { id: string; concept: string; level: string; prompt: string; options: string[] };
type Overview = {
  course: Course;
  curriculum: Curriculum | null;
  progress: Progress | null;
  placement: { questions: Question[]; results?: PlacementResult[] } | null;
  plan: {
    next: string | null;
    reviews: { unitId: string; objectiveIds: string[] }[];
    stats: { unitsDone: number; unitsTotal: number; objectivesHeld: number; objectivesTotal: number; remainingMinutes: number; percent: number };
  } | null;
  profile: string;
};

export default function CoursePage() {
  const { courseId } = useParams<{ courseId: string }>();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<Overview>(`/api/courses/${courseId}`).then(setData, (e) => setError(e.message)), [courseId]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted"><span className="spinner" />Loading…</p>;
  if (data.course.status === "placement" && data.placement) return <Placement courseId={courseId} questions={data.placement.questions} onDone={load} />;
  if (!data.curriculum || !data.progress || !data.plan) return <Planning courseId={courseId} course={data.course} onDone={load} />;
  return <Dashboard courseId={courseId} data={data as Required<Overview> & { curriculum: Curriculum; progress: Progress; plan: NonNullable<Overview["plan"]> }} />;
}

function Placement({ courseId, questions, onDone }: { courseId: string; questions: Question[]; onDone: () => void }) {
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answered = Object.keys(answers).length;

  async function submit() {
    setBusy(true);
    try {
      await api(`/api/courses/${courseId}/placement`, { answers: questions.map((q) => ({ questionId: q.id, choice: answers[q.id] ?? null })) });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Placement quiz</h1>
      <p className="muted">Answer honestly, and pick “I don’t know” rather than guessing. This decides what your curriculum can skip.</p>
      {questions.map((q, i) => (
        <div key={q.id} className="card">
          <p className="small muted">Question {i + 1} of {questions.length}</p>
          <p><strong>{q.prompt}</strong></p>
          {[...q.options, "I don’t know"].map((opt, j) => {
            const value = j === q.options.length ? null : j;
            const selected = q.id in answers && answers[q.id] === value;
            return (
              <button key={j} type="button" className={`option${selected ? " selected" : ""}`} onClick={() => setAnswers((a) => ({ ...a, [q.id]: value }))}>
                {opt}
              </button>
            );
          })}
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      <button className="btn" disabled={busy || answered < questions.length} onClick={submit}>
        {busy ? "Saving…" : answered < questions.length ? `Answer all questions (${answered}/${questions.length})` : "Submit answers"}
      </button>
    </>
  );
}

function Planning({ courseId, course, onDone }: { courseId: string; course: Course; onDone: () => void }) {
  const [error, setError] = useState("");
  const started = useRef(false);
  const build = useCallback(() => {
    setError("");
    api(`/api/courses/${courseId}/curriculum`, {}).then(onDone, (e) => setError(e.message));
  }, [courseId, onDone]);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      build();
    }
  }, [build]);
  return (
    <div className="card">
      <h1>Designing your curriculum</h1>
      <p className="muted">
        {course.request.topic}: {course.request.currentLevel} → {course.request.targetLevel}
      </p>
      {error ? (
        <>
          <p className="error">{error}</p>
          <button className="btn" onClick={build}>Try again</button>
        </>
      ) : (
        <p><span className="spinner" />Mapping what you need, cutting what you don’t, and ordering it so each step builds on the last. Large curricula can take a couple of minutes.</p>
      )}
    </div>
  );
}

function Dashboard({ courseId, data }: { courseId: string; data: { course: Course; curriculum: Curriculum; progress: Progress; plan: NonNullable<Overview["plan"]>; profile: string } }) {
  const router = useRouter();
  const { curriculum, progress, plan } = data;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const units = new Map(curriculum.modules.flatMap((m) => m.units).map((u) => [u.id, u]));
  const next = plan.next ? units.get(plan.next) : undefined;

  async function start(unit: Unit, kind: "learn" | "review") {
    setBusy(unit.id + kind);
    try {
      const { session } = await api<{ session: Session }>(`/api/courses/${courseId}/sessions`, { unitId: unit.id, kind });
      router.push(`/courses/${courseId}/learn/${session.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  const unitMastery = (u: Unit) => u.objectives.reduce((s, o) => s + (progress.objectives[o.id]?.mastery ?? 0), 0) / Math.max(1, u.objectives.length);

  return (
    <>
      <h1>{curriculum.title}</h1>
      <p className="muted">{curriculum.summary}</p>
      <div className="card">
        <div className="bar"><div style={{ width: `${plan.stats.percent}%` }} /></div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          {plan.stats.unitsDone}/{plan.stats.unitsTotal} units · {plan.stats.objectivesHeld}/{plan.stats.objectivesTotal} objectives mastered · about {minutesLabel(plan.stats.remainingMinutes)} left
          {" "}(~{Math.max(1, Math.ceil(plan.stats.remainingMinutes / 60 / data.course.request.hoursPerWeek))} week(s) at {data.course.request.hoursPerWeek} h/week)
        </p>
      </div>

      {error && <p className="error">{error}</p>}

      {plan.reviews.length > 0 && (
        <div className="card">
          <h3>Reviews due ({plan.reviews.length})</h3>
          <p className="small muted">Quick spaced reviews lock in what you learned. Do these first.</p>
          {plan.reviews.slice(0, 5).map((r) => {
            const u = units.get(r.unitId)!;
            return (
              <div key={r.unitId} className="unit">
                <span>{u.title} <span className="muted small">· {r.objectiveIds.length} objective{r.objectiveIds.length > 1 ? "s" : ""}</span></span>
                <button className="btn btn-small btn-ghost" disabled={!!busy} onClick={() => start(u, "review")}>{busy === u.id + "review" ? "Starting…" : "Review"}</button>
              </div>
            );
          })}
        </div>
      )}

      {next ? (
        <div className="card">
          <p className="small muted" style={{ margin: 0 }}>Up next</p>
          <h3>{next.title}</h3>
          <p className="muted small">{next.summary} · {minutesLabel(next.estimatedMinutes)}</p>
          <button className="btn" disabled={!!busy} onClick={() => start(next, "learn")}>{busy === next.id + "learn" ? "Starting…" : progress.units[next.id]?.status === "in_progress" ? "Continue learning" : "Start learning"}</button>
        </div>
      ) : (
        data.course.status === "completed" && <div className="card"><h3>🎉 Curriculum complete</h3><p className="muted">Keep doing your reviews to hold on to it.</p></div>
      )}

      <h2>Your curriculum</h2>
      <p className="small muted"><strong>Strategy:</strong> {curriculum.strategy}</p>
      {curriculum.modules.map((m) => (
        <div key={m.id} className="card">
          <h3>{m.title}</h3>
          <p className="small muted">{m.summary}</p>
          {m.units.map((u) => {
            const status = progress.units[u.id]?.status ?? "not_started";
            const locked = status === "not_started" && !u.prerequisites.every((p) => ["completed", "skipped"].includes(progress.units[p]?.status ?? ""));
            return (
              <div key={u.id} className="unit">
                <div>
                  <div>{u.title}</div>
                  <div className="small muted">
                    {u.priority !== "core" && <span className="pill">{u.priority}</span>}
                    {status === "completed" && <span className="pill good">mastered</span>}
                    {status === "skipped" && <span className="pill good">already known</span>}
                    {status === "in_progress" && <span className="pill warn">in progress · {Math.round(unitMastery(u) * 100)}%</span>}
                    {minutesLabel(u.estimatedMinutes)}
                  </div>
                </div>
                <button className="btn btn-small btn-ghost" disabled={!!busy || locked} title={locked ? "Finish its prerequisites first" : ""} onClick={() => start(u, status === "completed" || status === "skipped" ? "review" : "learn")}>
                  {locked ? "Locked" : status === "completed" || status === "skipped" ? "Review" : "Learn"}
                </button>
              </div>
            );
          })}
        </div>
      ))}

      <h2>What NexEd remembers about you</h2>
      <div className="card small">
        <ReactMarkdown>{data.profile || "_Nothing yet. This fills in after your first session._"}</ReactMarkdown>
      </div>
      <p className="small muted">Everything is stored as plain files in your memory folder: <code>data/learners/local/courses/{courseId}/</code></p>
      <p><Link href="/">← All courses</Link></p>
    </>
  );
}
