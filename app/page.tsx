"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { levelShort } from "@/lib/levels";
import type { Course } from "@/src/engine/types";

type Row = {
  course: Course;
  title: string;
  stats: { percent: number; unitsDone: number; unitsTotal: number } | null;
  reviewsDue: number;
  nextUnit: string | null;
  nextAssessment?: { title: string; dueAt: string | null } | null;
};

export default function Home() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ courses: Row[] }>("/api/courses").then((d) => setRows(d.courses), (e) => setError(e.message));
  }, []);

  const active = rows?.filter((r) => !r.course.archived) ?? [];
  const archived = rows?.filter((r) => r.course.archived) ?? [];
  const visible = showArchived ? archived : active;

  return (
    <>
      <h1>Learn anything, from where you are to where you want to be.</h1>
      <p className="muted">
        Tell NexEd what you want to learn, your level now and the level you want. It checks what you already know, plans the shortest path, and tutors you
        through it while keeping a memory of your progress.
      </p>
      <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link href="/new" className="btn">
          Start a new course
        </Link>
        <Link href="/class/new" className="btn btn-ghost" title="Pull your class material from Canvas or upload it, and get a study plan for your quizzes and exams">
          Study for a class
        </Link>
      </p>
      {error && <p className="error">{error}</p>}
      {rows && rows.length > 0 && (
        <>
          <h2>{showArchived ? "Archived courses" : "Your courses"}</h2>
          {visible.length === 0 && <p className="muted">{showArchived ? "No archived courses." : "No active courses."}</p>}
          <div className="grid">
            {visible.map((r) => (
              <Link key={r.course.id} href={`/courses/${r.course.id}`} className="card" style={{ color: "inherit" }}>
                <h3>{r.title}</h3>
                {r.course.demo && <span className="pill warn" title="Made in demo mode with sample content, not a real course for this topic">Demo content</span>}
                <p className="muted small">
                  {r.course.class ? "Class study plan" : <>{levelShort(r.course.request.currentLevel)} → {levelShort(r.course.request.targetLevel)}</>}
                </p>
                {r.nextAssessment && <span className="pill warn">{r.nextAssessment.title}{r.nextAssessment.dueAt ? ` · ${r.nextAssessment.dueAt.slice(0, 10)}` : ""}</span>}
                {r.stats ? (
                  <>
                    <div className="bar">
                      <div style={{ width: `${r.stats.percent}%` }} />
                    </div>
                    <p className="small muted" style={{ marginBottom: 4 }}>
                      {r.stats.unitsDone}/{r.stats.unitsTotal} units · {r.stats.percent}%
                    </p>
                    {r.reviewsDue > 0 && <span className="pill warn">{r.reviewsDue} review{r.reviewsDue > 1 ? "s" : ""} due</span>}
                    {r.nextUnit && <p className="small" style={{ margin: "6px 0 0" }}>Next: {r.nextUnit}</p>}
                  </>
                ) : (
                  <span className="pill">{r.course.status === "placement" ? "Placement quiz" : r.course.class && !r.course.class.ready ? "Adding class material" : "Planning"}</span>
                )}
              </Link>
            ))}
          </div>
          {archived.length > 0 && (
            <p>
              <button className="linklike small" onClick={() => setShowArchived((v) => !v)}>
                {showArchived ? "Back to active courses" : `Show archived (${archived.length})`}
              </button>
            </p>
          )}
        </>
      )}
      <HowItWorks />
    </>
  );
}

const STEPS: [string, string][] = [
  ["Measures", "A short placement quiz finds what you already know, so the plan skips it."],
  ["Plans", "A full course of modules and units, ordered so each builds on the last, highest-value material first."],
  ["Teaches", "Lessons with narrated whiteboard videos, worked examples and questions as you go, then an AI tutor that checks you can use it."],
  ["Remembers", "Tracks what you've mastered and schedules reviews just before you'd forget."],
];

function HowItWorks() {
  return (
    <section className="how">
      <h2>How it works</h2>
      <div className="grid how-steps">
        {STEPS.map(([title, text], i) => (
          <div key={title} className="card">
            <p className="how-num">{i + 1}</p>
            <h3>{title}</h3>
            <p className="small muted">{text}</p>
          </div>
        ))}
      </div>
      <figure className="how-shot">
        <img src="/home/lesson-preview.jpg" alt="A NexEd lesson: a narrated whiteboard video above a written explanation" width={1600} height={1000} />
        <figcaption className="small muted">A lesson from the sample real estate course. Students in a class can also import their Canvas course and get a study plan built around their exam dates.</figcaption>
      </figure>
    </section>
  );
}
