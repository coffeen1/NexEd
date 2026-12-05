"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Quiz } from "@/components/Quiz";
import { api, minutesLabel } from "@/lib/api";
import { levelShort } from "@/lib/levels";
import type { UsageTotals } from "@/src/engine/usage";
import type { Course, Curriculum, PlacementResult, Progress, Session, Unit } from "@/src/engine/types";

type Question = { id: string; concept: string; level: string; prompt: string; options: string[] };
type Overview = {
  course: Course;
  curriculum: Curriculum | null;
  progress: Progress | null;
  placement: { questions: Question[]; results?: PlacementResult[] } | null;
  plan: {
    next: string | null;
    practiceAvailable: boolean;
    projects: { moduleId: string; title: string; available: boolean }[];
    reviews: { unitId: string; objectiveIds: string[] }[];
    stats: { unitsDone: number; unitsTotal: number; objectivesHeld: number; objectivesTotal: number; remainingMinutes: number; percent: number };
    usage: { totals: UsageTotals; byPurpose: Record<string, UsageTotals> };
    learning: { streak: number; weeksActive: number; sessionsThisWeek: number; weeklySessionGoal: number; minutesThisWeek: number; weeklyGoalMinutes: number; sessionsCompleted: number; modules: { id: string; title: string; mastery: number; retention: number }[] };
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

  if (error)
    return (
      <>
        <p className="error">{error}</p>
        <p><Link href="/">← All courses</Link></p>
      </>
    );
  if (!data) return <p className="muted"><span className="spinner" />Loading…</p>;
  if (data.course.status === "placement" && data.placement) return <Placement courseId={courseId} questions={data.placement.questions} onDone={load} />;
  if (!data.curriculum || !data.progress || !data.plan) return <Planning courseId={courseId} course={data.course} onDone={load} />;
  return <Dashboard courseId={courseId} data={data as Required<Overview> & { curriculum: Curriculum; progress: Progress; plan: NonNullable<Overview["plan"]> }} />;
}

function Placement({ courseId, questions, onDone }: { courseId: string; questions: Question[]; onDone: () => void }) {
  return (
    <>
      <h1>Placement quiz</h1>
      <p className="muted">Answer honestly, and pick “I don’t know” rather than guessing. This decides what your curriculum can skip.</p>
      <Quiz
        questions={questions}
        submitLabel="Submit answers"
        onSubmit={async (answers) => {
          await api(`/api/courses/${courseId}/placement`, { answers });
          onDone();
        }}
      />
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
        {course.request.topic}: {levelShort(course.request.currentLevel)} → {levelShort(course.request.targetLevel)}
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

  async function start(unit: Pick<Unit, "id">, kind: "learn" | "review" | "practice" | "project") {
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
      {data.course.demo && (
        <p className="notice">
          Demo content: this sample course was made without an AI, so it isn&apos;t about “{data.course.request.topic}”. Connect an AI account and start a new course for a real one.
        </p>
      )}
      <p className="muted">{curriculum.summary}</p>
      <div className="card">
        <div className="bar"><div style={{ width: `${plan.stats.percent}%` }} /></div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          {plan.stats.unitsDone}/{plan.stats.unitsTotal} units · {plan.stats.objectivesHeld}/{plan.stats.objectivesTotal} objectives mastered · about {minutesLabel(plan.stats.remainingMinutes)} left
          {" "}({weeksLabel(plan.stats.remainingMinutes, data.course.request.hoursPerWeek)} at {data.course.request.hoursPerWeek} h/week)
        </p>
      </div>

      <div className="stats">
        <div className="stat" title="Sessions in the last 7 days, against a goal set from your weekly time budget">
          <div className="value">{plan.learning.sessionsThisWeek}/{plan.learning.weeklySessionGoal}</div>
          <div className="label">sessions this week · {minutesLabel(plan.learning.minutesThisWeek)}</div>
          <div className="bar" style={{ marginTop: 6 }}><div style={{ width: `${Math.min(100, (plan.learning.sessionsThisWeek / Math.max(1, plan.learning.weeklySessionGoal)) * 100)}%` }} /></div>
        </div>
        <div className="stat" title="Weeks in a row with at least one session. Missing a day never breaks it.">
          <div className="value">{plan.learning.weeksActive}</div>
          <div className="label">week{plan.learning.weeksActive === 1 ? "" : "s"} in a row</div>
        </div>
        <div className="stat"><div className="value">{plan.learning.sessionsCompleted}</div><div className="label">sessions completed</div></div>
        <div className="stat"><div className="value">{plan.reviews.length}</div><div className="label">reviews due</div></div>
        <div className="stat" title="Estimated at list prices from the tokens each AI call used">
          <div className="value">{usd(plan.usage.totals.costUsd)}</div>
          <div className="label">
            AI cost so far{progress.totalMinutes >= 30 ? ` · ${usd(plan.usage.totals.costUsd / (progress.totalMinutes / 60))}/study hour` : ""}
          </div>
        </div>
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
          <p style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 0 }}>
            <Link className="btn" href={`/courses/${courseId}/lesson/${next.id}`}>{progress.units[next.id]?.status === "in_progress" ? "Continue the lesson" : "Start the lesson"}</Link>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => start(next, "learn")}>{busy === next.id + "learn" ? "Starting…" : "Practice with tutor"}</button>
          </p>
          <p className="small muted" style={{ marginBottom: 0 }}>The lesson teaches it (reading, narrated explainers, questions as you go, then a quiz). The tutor then checks you can use it on fresh problems.</p>
        </div>
      ) : (
        data.course.status === "completed" && <div className="card"><h3>🎉 Curriculum complete</h3><p className="muted">Keep doing your reviews to hold on to it.</p></div>
      )}

      {plan.practiceAvailable && (
        <div className="card">
          <h3>Mixed practice</h3>
          <p className="muted small">Varied problems across what you’ve already learned, weakest areas first. Spotting which idea applies is what makes knowledge usable.</p>
          <button className="btn btn-small btn-ghost" disabled={!!busy} onClick={() => start({ id: "practice" }, "practice")}>
            {busy === "practicepractice" ? "Starting…" : "Practice now"}
          </button>
        </div>
      )}

      <h2>Your curriculum</h2>
      <p className="small muted"><strong>Strategy:</strong> {curriculum.strategy}</p>
      <RevisePlan courseId={courseId} />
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
                <div className="unit-actions">
                  {!locked && (
                    <Link className="small" href={`/courses/${courseId}/lesson/${u.id}`} title="Read and watch the lesson, with questions along the way">
                      Lesson
                    </Link>
                  )}
                  {status !== "completed" && status !== "skipped" && (
                    <Link className="small" href={`/courses/${courseId}/test-out/${u.id}`} title="Already know this? Pass a quick check to skip it">
                      Test out
                    </Link>
                  )}
                  <button className="btn btn-small btn-ghost" disabled={!!busy || locked} title={locked ? "Finish its prerequisites first" : ""} onClick={() => start(u, status === "completed" || status === "skipped" ? "review" : "learn")}>
                    {locked ? "Locked" : status === "completed" || status === "skipped" ? "Review" : "Tutor"}
                  </button>
                </div>
              </div>
            );
          })}
          {m.project && (() => {
            const available = plan.projects.find((p) => p.moduleId === m.id)?.available ?? false;
            return (
              <div className="unit project">
                <div>
                  <div>🛠 Project: {m.project.title}</div>
                  <div className="small muted">{m.project.brief}</div>
                  <div className="small muted">Deliverable: {m.project.deliverable}</div>
                </div>
                <div className="unit-actions">
                  <button className="btn btn-small btn-ghost" disabled={!!busy || !available} title={available ? "Apply this module on a realistic task, with expert feedback" : "Finish the module's core units first"} onClick={() => start({ id: m.id }, "project")}>
                    {busy === m.id + "project" ? "Starting…" : available ? "Start project" : "Locked"}
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      ))}

      <h2>Mastery by module</h2>
      <p className="small muted">Bar: how well you understand it. “Recall today”: how much of it you’d likely remember right now. Reviews keep the two close.</p>
      <div className="card">
        {plan.learning.modules.map((m) => (
          <div key={m.id} className="module-row">
            <span>{m.title}</span>
            <div className="bar"><div style={{ width: `${m.mastery}%` }} /></div>
            <span>{m.mastery}%</span>
            <span className="small muted" title="Predicted recall today">recall {m.retention}%</span>
          </div>
        ))}
      </div>

      {plan.usage.totals.calls > 0 && (
        <details className="card small">
          <summary><strong>AI usage breakdown</strong> <span className="muted">{plan.usage.totals.calls} calls · {usd(plan.usage.totals.costUsd)}</span></summary>
          <table className="usage">
            <thead><tr><th>Purpose</th><th>Calls</th><th>Input</th><th>Cached</th><th>Output</th><th>Cost</th></tr></thead>
            <tbody>
              {Object.entries(plan.usage.byPurpose).map(([k, t]) => (
                <tr key={k}><td>{k}</td><td>{t.calls}</td><td>{tokens(t.inputTokens + t.cacheWriteTokens)}</td><td>{tokens(t.cacheReadTokens)}</td><td>{tokens(t.outputTokens)}</td><td>{usd(t.costUsd)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      <h2>What NexEd remembers about you</h2>
      <div className="card small">
        <ReactMarkdown>{data.profile || "_Nothing yet. This fills in after your first session._"}</ReactMarkdown>
      </div>
      <p className="small muted">
        Everything is stored as plain files in your memory folder. <Link href={`/courses/${courseId}/memory`}>Open your memory: profile, journal and plan →</Link>
      </p>
      <p style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <Link href="/">← All courses</Link>
        <button
          className="linklike small"
          onClick={async () => {
            await api(`/api/courses/${courseId}`, { archived: !data.course.archived }, "PATCH");
            router.push("/");
          }}
        >
          {data.course.archived ? "Restore course" : "Archive course"}
        </button>
      </p>
    </>
  );
}

function RevisePlan({ courseId }: { courseId: string }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/api/courses/${courseId}/revise`, { feedback });
      window.location.reload();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (!open)
    return (
      <p>
        <button className="btn btn-small btn-ghost" onClick={() => setOpen(true)}>Adjust my plan</button>
      </p>
    );
  return (
    <form className="card" onSubmit={submit}>
      <h3>Adjust your plan</h3>
      <p className="small muted">Say what to change: too basic, too slow, more on a subtopic, skip something, a new goal. Progress on anything that stays is kept.</p>
      <textarea rows={3} required minLength={3} placeholder="e.g. I only care about multifamily, and add more on taxes and 1031 exchanges" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <p style={{ display: "flex", gap: 8 }}>
        <button className="btn" disabled={busy || feedback.trim().length < 3}>{busy ? (<><span className="spinner" />Revising your plan…</>) : "Revise plan"}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </p>
    </form>
  );
}

const usd = (n: number) => (n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`);
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

function weeksLabel(minutes: number, hoursPerWeek: number) {
  const w = Math.max(1, Math.ceil(minutes / 60 / hoursPerWeek));
  return `~${w} week${w === 1 ? "" : "s"}`;
}
