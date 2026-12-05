"use client";

import Link from "next/link";

export type ExamPrepData = {
  assessments: {
    id: string;
    title: string;
    kind: string;
    dueAt: string | null;
    daysLeft: number | null;
    format: string | null;
    topics: string[];
    units: { id: string; title: string; status: string }[];
    readiness: number | null;
    practiceAvailable: boolean;
  }[];
  past: number;
  guide: { overview: string; createdAt: string; gaps: string[] } | null;
};

function countdown(days: number | null) {
  if (days == null) return "date unknown";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

/** Class courses: what's coming up, how ready you are for each, and one-click prep. */
export function ExamPrep({ courseId, data, busy, onPractice }: { courseId: string; data: ExamPrepData; busy: string | null; onPractice: (assessmentId: string) => void }) {
  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
        <h3>Coming up in your class</h3>
        <Link className="small" href={`/courses/${courseId}/class`}>Study guide &amp; class material →</Link>
      </div>
      {data.guide && <p className="small muted">{data.guide.overview}</p>}
      {data.assessments.length === 0 && (
        <p className="small muted">
          No upcoming quizzes or exams with dates. <Link href={`/courses/${courseId}/class`}>Add the dates</Link> so your plan can aim at them.
        </p>
      )}
      {data.assessments.map((a) => {
        const next = a.units.find((u) => u.status !== "completed" && u.status !== "skipped");
        const pct = a.readiness == null ? null : Math.round(a.readiness * 100);
        return (
          <div key={a.id} className="unit" style={{ alignItems: "flex-start" }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div>
                <strong>{a.title}</strong>{" "}
                <span className={`pill ${a.daysLeft != null && a.daysLeft <= 3 ? "warn" : ""}`}>{countdown(a.daysLeft)}</span>
              </div>
              {a.topics.length > 0 && <div className="small muted">Covers: {a.topics.join(", ")}</div>}
              {a.format && <div className="small muted">Format: {a.format}</div>}
              {pct != null && (
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
                  <div className="bar" style={{ flex: "0 1 160px" }}><div style={{ width: `${pct}%` }} /></div>
                  <span className="small muted">{pct}% ready ({a.units.length} unit{a.units.length === 1 ? "" : "s"})</span>
                </div>
              )}
              {a.units.length === 0 && <div className="small muted">No units in the plan target this yet.</div>}
            </div>
            <div className="unit-actions" style={{ flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
              {next && (
                <Link className="btn btn-small" href={`/courses/${courseId}/lesson/${next.id}`} title={next.title}>
                  {next.status === "in_progress" ? "Continue" : "Study"}: {next.title.length > 28 ? `${next.title.slice(0, 27)}…` : next.title}
                </Link>
              )}
              {a.practiceAvailable && (
                <button className="btn btn-small btn-ghost" disabled={!!busy} onClick={() => onPractice(a.id)}>
                  {busy === `practicepractice${a.id}` ? "Starting…" : `Practice for ${a.kind === "exam" ? "the exam" : a.kind === "quiz" ? "the quiz" : "it"}`}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
