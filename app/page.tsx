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
      <p>
        <Link href="/new" className="btn">
          Start a new course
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
                  {levelShort(r.course.request.currentLevel)} → {levelShort(r.course.request.targetLevel)}
                </p>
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
                  <span className="pill">{r.course.status === "placement" ? "Placement quiz" : "Planning"}</span>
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
    </>
  );
}
