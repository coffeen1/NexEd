"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Quiz } from "@/components/Quiz";
import { ClassSetup } from "@/components/ClassMaterials";
import { ExamPrep, type ExamPrepData } from "@/components/ExamPrep";
import { CourseOrientation, PrepBanner, type CourseLinks } from "@/components/Orientation";
import type { PublicOrientation } from "@/src/engine/orientation";
import { api, minutesLabel } from "@/lib/api";
import { warmUpNarrator } from "@/lib/narrator";
import { levelShort } from "@/lib/levels";
import type { UsageTotals } from "@/src/engine/usage";
import type { PublicPipeline } from "@/src/engine/curriculum-pipeline";
import type { SkillReport, SkillRow } from "@/src/engine/skills";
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
    skills: SkillReport;
    drillAvailable: boolean;
    learning: { streak: number; weeksActive: number; sessionsThisWeek: number; weeklySessionGoal: number; minutesThisWeek: number; weeklyGoalMinutes: number; sessionsCompleted: number; modules: { id: string; title: string; mastery: number; retention: number }[] };
  } | null;
  profile: string;
  planning: PublicPipeline;
  /** Class courses: upcoming quizzes and exams and the study guide. */
  studyGuide: ExamPrepData | null;
  orientation: PublicOrientation | null;
  links: CourseLinks;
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
  if (data.course.class && !data.course.class.ready && !data.curriculum) return <ClassSetup courseId={courseId} onReady={load} />;
  if (data.course.status === "placement" && data.placement) return <Placement courseId={courseId} questions={data.placement.questions} onDone={load} />;
  if (!data.curriculum || !data.progress || !data.plan)
    return (
      <>
        {data.links?.prepFor && <PrepBanner prepFor={data.links.prepFor} />}
        <Planning courseId={courseId} course={data.course} initial={data.planning} onDone={load} />
      </>
    );
  return <Dashboard courseId={courseId} onChange={load} data={data as Required<Overview> & { curriculum: Curriculum; progress: Progress; plan: NonNullable<Overview["plan"]> }} />;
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

function Planning({ courseId, course, initial, onDone }: { courseId: string; course: Course; initial: PublicPipeline; onDone: () => void }) {
  const [pipeline, setPipeline] = useState<PublicPipeline>(initial);
  const [error, setError] = useState("");
  const [stageStart, setStageStart] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError("");
    try {
      // One stage per request: each is a long, deliberate model call.
      for (;;) {
        setStageStart(Date.now());
        const r = await api<{ pipeline: PublicPipeline; curriculum: Curriculum | null }>(`/api/courses/${courseId}/curriculum`, {});
        setPipeline(r.pipeline);
        if (r.curriculum) {
          onDone();
          return;
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
    }
  }, [courseId, onDone]);

  useEffect(() => {
    run();
  }, [run]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const elapsed = Math.max(0, Math.round((now - stageStart) / 1000));
  return (
    <div className="card">
      <h1>{course.class ? "Building your study plan" : "Designing your curriculum"}</h1>
      <p className="muted">
        {course.class ? course.class.name : <>{course.request.topic}: {levelShort(course.request.currentLevel)} → {levelShort(course.request.targetLevel)}</>}
      </p>
      {course.class && (
        <p className="small muted">
          First NexEd reads all your class material and writes a study guide that matches each quiz and exam to what it covers. Then it plans units around those dates, soonest first, in your instructor&apos;s terms.
        </p>
      )}
      <p className="small muted">
        {course.demo ? <><strong>Demo:</strong> each step below is simulated with sample content, so it only takes a few seconds. With an AI connected, this is the slow, careful part:</> : "This is the slow, careful part."} NexEd searches the web for real job postings, syllabi and exam outlines at your target level and checks every source, researches the field from that evidence, maps what depends on what, drafts your course, has an independent expert review tear it apart, then fixes what the review found.{!course.demo && " Each step thinks for a while, so expect several minutes in total. You can leave this page open and come back."}
      </p>
      <ol className="pipeline">
        {pipeline.stages.map((s) => (
          <li key={s.stage} className={`pipeline-step ${s.status}`}>
            <span className="pipeline-icon">{s.status === "done" ? "✓" : s.status === "next" && !error ? <span className="spinner" /> : s.status === "failed" || (s.status === "next" && error) ? "!" : "○"}</span>
            <div>
              <strong>{s.title}</strong>
              {s.status === "done" && s.seconds != null && <span className="small muted"> · {s.seconds} s</span>}
              {s.status === "next" && !error && <span className="small muted"> · thinking… {elapsed} s</span>}
              <div className="small muted">{s.status === "done" ? stageSummary(s.summary, !!course.demo) : s.doing}</div>
            </div>
          </li>
        ))}
      </ol>
      {pipeline.findings && (
        <details className="small" open>
          <summary><strong>What the research found</strong></summary>
          <p style={{ marginBottom: 4 }}>By the end you should be able to:</p>
          <ul>{pipeline.findings.targetPerformances.map((t) => <li key={t}>{t}</li>)}</ul>
          {pipeline.findings.standards.length > 0 && <p className="muted">Measured against: {pipeline.findings.standards.join("; ")}</p>}
          {pipeline.findings.demand.length > 0 && <p className="muted">Most in demand: {pipeline.findings.demand.join("; ")}</p>}
        </details>
      )}
      {pipeline.sources && <SourceList sources={pipeline.sources} demo={!!course.demo} />}
      {error && (
        <>
          <p className="error">{error}</p>
          <p className="small muted">Finished steps are saved; trying again picks up from the step that failed.</p>
          <button className="btn" onClick={run}>Try again</button>
        </>
      )}
    </div>
  );
}

/** The demo's research step uses made-up sources, so don't present them as a live web search. */
function stageSummary(summary: string | null | undefined, demo: boolean) {
  if (demo && summary?.startsWith("Checked ")) return "In the demo, sample sources stand in for this step. With an AI connected, NexEd searches the live web for real job postings, syllabi and exam outlines and checks every link.";
  return summary;
}

function SourceList({ sources, demo }: { sources: NonNullable<PublicPipeline["sources"]>; demo: boolean }) {
  if (demo)
    return (
      <details className="small">
        <summary><strong>Sources</strong> <span className="muted">{sources.total} made-up examples for the demo</span></summary>
        <ul>{sources.top.map((s) => <li key={s.url}>{s.title} <span className="muted">· {s.kind}</span></li>)}</ul>
      </details>
    );
  return (
    <details className="small">
      <summary>
        <strong>Sources</strong>{" "}
        <span className="muted">
          {sources.searched ? `${sources.total} checked on the live web` : `${sources.total} from the AI's own knowledge (no web search available, so unverified)`}
        </span>
      </summary>
      <ul>
        {sources.top.map((s) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> <span className="muted">· {s.kind}{s.verified ? "" : " · not confirmed by search"}</span>
          </li>
        ))}
      </ul>
      {sources.total > sources.top.length && <p className="muted">The rest are listed with the full research in the memory folder.</p>}
    </details>
  );
}

const STAGE_SHORT: Record<string, string> = { evidence: "sources", guide: "study guide", research: "research", map: "knowledge map", draft: "draft", critique: "expert review", refine: "refine" };

function Dashboard({ courseId, data, onChange }: { courseId: string; onChange: () => void; data: { course: Course; curriculum: Curriculum; progress: Progress; plan: NonNullable<Overview["plan"]>; profile: string; planning: PublicPipeline; studyGuide: ExamPrepData | null; orientation: PublicOrientation | null; links: CourseLinks } }) {
  const router = useRouter();
  const { curriculum, progress, plan } = data;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const units = new Map(curriculum.modules.flatMap((m) => m.units).map((u) => [u.id, u]));
  const next = plan.next ? units.get(plan.next) : undefined;
  const moduleWhy = new Map(data.orientation?.modules.map((m) => [m.moduleId, m]) ?? []);
  const unitWhy = new Map(data.orientation?.modules.flatMap((m) => m.units.map((u) => [u.unitId, u.why] as const)) ?? []);
  const started = Object.values(progress.units).some((u) => u.status !== "not_started" && u.sessions > 0) || progress.totalMinutes > 0;
  // Lessons open with a narrated explainer: get the voice ready in the background.
  useEffect(() => warmUpNarrator(), []);

  async function start(unit: Pick<Unit, "id">, kind: "learn" | "review" | "practice" | "project" | "drill", assessmentId?: string) {
    setBusy(unit.id + kind + (assessmentId ?? ""));
    try {
      const { session } = await api<{ session: Session }>(`/api/courses/${courseId}/sessions`, { unitId: unit.id, kind, ...(assessmentId ? { assessmentId } : {}) });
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
          {data.course.class
            ? "Demo content: a canned study plan for the sample class, made without an AI. Run NexEd on your computer with ChatGPT connected to study your own class."
            : <>Demo content: a sample course written ahead of time to show how NexEd works. With an AI account connected, every course is built for your own topic and level.</>}
        </p>
      )}
      {data.links?.prepFor && <PrepBanner prepFor={data.links.prepFor} />}
      <p className="muted">{curriculum.summary}</p>
      <CourseOrientation courseId={courseId} orientation={data.orientation} links={data.links} started={started} onChange={onChange} />
      {data.studyGuide && (
        <ExamPrep courseId={courseId} data={data.studyGuide} busy={busy} onPractice={(id) => start({ id: "practice" }, "practice", id)} />
      )}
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
        {!data.course.demo && <div className="stat" title="Estimated at list prices from the tokens each AI call used">
          <div className="value">{usd(plan.usage.totals.costUsd)}</div>
          <div className="label">
            AI cost so far{progress.totalMinutes >= 30 ? ` · ${usd(plan.usage.totals.costUsd / (progress.totalMinutes / 60))}/study hour` : ""}
          </div>
        </div>}
      </div>

      {error && <p className="error">{error}</p>}

      <WeakSpots skills={plan.skills} drillAvailable={plan.drillAvailable} busy={busy} onDrill={() => start({ id: "drill" }, "drill")} />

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
          {unitWhy.get(next.id) && <p className="small" style={{ marginTop: -4 }}><strong>Why it matters:</strong> {unitWhy.get(next.id)}</p>}
          <p style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 0 }}>
            {/* A full page load (not client navigation) so the lesson page is cross-origin isolated and the narrator can use several CPU threads. */}
            <a className="btn" href={`/courses/${courseId}/lesson/${next.id}`}>{progress.units[next.id]?.status === "in_progress" ? "Continue the lesson" : "Start the lesson"}</a>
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
      {data.planning.review && <PlanBuilt planning={data.planning} courseId={courseId} demo={!!data.course.demo} />}
      <RevisePlan courseId={courseId} />
      {curriculum.modules.map((m) => (
        <div key={m.id} className="card">
          <h3>{m.title}</h3>
          <p className="small muted">{m.summary}</p>
          {moduleWhy.get(m.id) && <p className="small module-why"><strong>Why this module:</strong> {moduleWhy.get(m.id)!.why}</p>}
          {m.units.map((u) => {
            const status = progress.units[u.id]?.status ?? "not_started";
            const locked = status === "not_started" && !u.prerequisites.every((p) => ["completed", "skipped"].includes(progress.units[p]?.status ?? ""));
            return (
              <div key={u.id} className="unit">
                <div>
                  <div>{u.title}</div>
                  {unitWhy.get(u.id) && <div className="small unit-why">{unitWhy.get(u.id)}</div>}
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
                    <a className="small" href={`/courses/${courseId}/lesson/${u.id}`} title="Read and watch the lesson, with questions along the way">
                      Lesson
                    </a>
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

      {plan.usage.totals.calls > 0 && !data.course.demo && (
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

function WeakSpots({ skills, drillAvailable, busy, onDrill }: { skills: SkillReport; drillAvailable: boolean; busy: string | null; onDrill: () => void }) {
  const assessed = skills.weak.length + skills.confirming.length + skills.solidCount;
  if (!assessed) return null;
  const when = (iso: string | null) => {
    if (!iso) return "";
    const days = Math.round((Date.parse(iso) - Date.now()) / 86_400_000);
    return days <= 0 ? "due now" : days === 1 ? "tomorrow" : `in ${days} days`;
  };
  const row = (r: SkillRow, extra: string) => (
    <div key={r.id} className="unit">
      <div>
        <div>{r.text}</div>
        <div className="small muted">{r.unitTitle} · {extra}</div>
      </div>
      <span className="small muted">{Math.round(r.mastery * 100)}%</span>
    </div>
  );
  return (
    <div className="card">
      <h3>Your strengths and weak spots</h3>
      <p className="small muted">
        NexEd tracks every skill separately. When you miss something it keeps drilling you on fresh problems until you get it, re-checks it on another day to make sure it stuck, and only then spaces it out.
      </p>
      {skills.weak.length > 0 ? (
        <>
          <p style={{ marginBottom: 4 }}><span className="pill warn">weak · {skills.weak.length}</span> Not there yet: these get drilled until you show them.</p>
          {skills.weak.slice(0, 6).map((r) => row(r, !r.attempts ? "needs practice" : r.wrong ? `${r.wrong} wrong of ${r.attempts} tries so far` : "right so far, but not yet enough clean solves without help"))}
        </>
      ) : (
        <p className="small"><span className="pill good">no weak spots</span> Nothing you&apos;re currently getting wrong.</p>
      )}
      {drillAvailable && (
        <p>
          <button className="btn" disabled={!!busy} onClick={onDrill}>{busy === "drilldrill" ? "Starting…" : "Drill my weak spots"}</button>
          <span className="small muted"> Fresh, varied problems until you get each one twice in a row without help.</span>
        </p>
      )}
      {skills.confirming.length > 0 && (
        <details className="small">
          <summary><span className="pill">checking it stuck · {skills.confirming.length}</span> Got it once; re-tested on another day before it counts as solid</summary>
          {skills.confirming.slice(0, 8).map((r) => row(r, `shown ${r.confirmations}/2 · next check ${when(r.nextCheck)}`))}
        </details>
      )}
      {skills.strengths.length > 0 && (
        <details className="small">
          <summary><span className="pill good">solid · {skills.solidCount}</span> Your strengths, now on a spaced schedule</summary>
          {skills.strengths.map((r) => row(r, `recall today ${Math.round(r.recall * 100)}% · next review ${when(r.nextCheck)}`))}
        </details>
      )}
    </div>
  );
}

function PlanBuilt({ planning, courseId, demo }: { planning: PublicPipeline; courseId: string; demo: boolean }) {
  const r = planning.review!;
  return (
    <details className="card small">
      <summary><strong>How this plan was built</strong> <span className="muted">{planning.stages.map((x) => STAGE_SHORT[x.stage] ?? x.stage).join(" → ")}</span></summary>
      <ul>
        {planning.stages.filter((s) => s.summary).map((s) => (
          <li key={s.stage}><strong>{s.title}:</strong> {stageSummary(s.summary, demo)}</li>
        ))}
      </ul>
      {planning.findings && (
        <>
          <p style={{ marginBottom: 4 }}><strong>Target performances</strong></p>
          <ul>{planning.findings.targetPerformances.map((t) => <li key={t}>{t}</li>)}</ul>
        </>
      )}
      {planning.sources && <SourceList sources={planning.sources} demo={demo} />}
      <p className="muted">
        Review scores (of 5): coverage {r.scores.coverage}, sequencing {r.scores.sequencing}, efficiency {r.scores.efficiency}, rigour {r.scores.rigor}, real-world application {r.scores.application}.
      </p>
      {r.fixes.length > 0 && (
        <>
          <p style={{ marginBottom: 4 }}><strong>What the review made us fix</strong></p>
          <ul>{r.fixes.map((f) => <li key={f}>{f}</li>)}</ul>
        </>
      )}
      <p><Link href={`/courses/${courseId}/memory`}>Full research, knowledge map and review →</Link></p>
    </details>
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
