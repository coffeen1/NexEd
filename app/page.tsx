"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Course } from "@/src/engine/types";

type Row = { course: Course; title: string; stats: { percent: number; unitsDone: number; unitsTotal: number } | null };

export default function Home() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ courses: Row[] }>("/api/courses").then((d) => setRows(d.courses), (e) => setError(e.message));
  }, []);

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
          <h2>Your courses</h2>
          <div className="grid">
            {rows.map((r) => (
              <Link key={r.course.id} href={`/courses/${r.course.id}`} className="card" style={{ color: "inherit" }}>
                <h3>{r.title}</h3>
                <p className="muted small">
                  {r.course.request.currentLevel} → {r.course.request.targetLevel}
                </p>
                {r.stats ? (
                  <>
                    <div className="bar">
                      <div style={{ width: `${r.stats.percent}%` }} />
                    </div>
                    <p className="small muted">
                      {r.stats.unitsDone}/{r.stats.unitsTotal} units · {r.stats.percent}%
                    </p>
                  </>
                ) : (
                  <span className="pill">{r.course.status === "placement" ? "Placement quiz" : "Planning"}</span>
                )}
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}
