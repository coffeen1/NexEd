"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AssessmentsEditor, MaterialsEditor, useClassView } from "@/components/ClassMaterials";
import { api } from "@/lib/api";
import { whenLabel } from "@/src/class/grounding";

/** The class's study guide, its quizzes and exams, and the material behind them. */
export default function ClassPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const { view, error, reload } = useClassView(courseId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (error) return <p className="error">{error}</p>;
  if (!view) return <p className="muted"><span className="spinner" />Loading…</p>;
  const g = view.guide;
  const topic = (id: string) => g?.topics.find((t) => t.id === id)?.name ?? id;

  async function rewrite() {
    setBusy(true);
    setErr("");
    try {
      await api(`/api/courses/${courseId}/class`, { action: "guide" });
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="small"><Link href={`/courses/${courseId}`}>← Back to your plan</Link></p>
      <h1>{view.info.name}</h1>
      <h2>Study guide</h2>
      {!g && <p className="muted">The study guide is written when you build your plan.</p>}
      {g && (
        <>
          <p>{g.overview}</p>
          <p className="small muted">Written {new Date(g.createdAt).toLocaleString()} from {view.materials.filter((m) => m.chars > 0).length} pieces of class material.</p>
          {g.assessments.length > 0 && (
            <div className="card">
              <h3>What each quiz and exam covers</h3>
              {g.assessments.map((a) => (
                <div key={a.id} className="unit" style={{ display: "block" }}>
                  <div><strong>{a.title}</strong> <span className="muted small">· {whenLabel(a.date || null)}{a.weight ? ` · ${a.weight}` : ""}</span></div>
                  {a.covers.length > 0 && <div className="small">Covers: {a.covers.map(topic).join(", ")}</div>}
                  {a.format && <div className="small muted">Format: {a.format}</div>}
                </div>
              ))}
            </div>
          )}
          {g.topics.map((t) => (
            <details key={t.id} className="card" open={t.importance === "high"}>
              <summary>
                <strong>{t.name}</strong>{" "}
                {t.importance === "high" && <span className="pill warn">heavily tested</span>}
                {t.importance === "low" && <span className="pill">lower priority</span>}
              </summary>
              <p className="small">{t.summary}</p>
              {t.keyPoints.length > 0 && (
                <>
                  <p className="small" style={{ marginBottom: 2 }}><strong>Know this</strong></p>
                  <ul className="small">{t.keyPoints.map((k) => <li key={k}>{k}</li>)}</ul>
                </>
              )}
              {t.formulas.length > 0 && (
                <>
                  <p className="small" style={{ marginBottom: 2 }}><strong>Formulas and rules</strong></p>
                  <ul className="small" style={{ fontFamily: "ui-monospace, monospace" }}>{t.formulas.map((f) => <li key={f}>{f}</li>)}</ul>
                </>
              )}
              {t.pitfalls.length > 0 && (
                <>
                  <p className="small" style={{ marginBottom: 2 }}><strong>Common mistakes</strong></p>
                  <ul className="small">{t.pitfalls.map((p) => <li key={p}>{p}</li>)}</ul>
                </>
              )}
              {t.sources.length > 0 && <p className="small muted">From: {t.sources.join("; ")}</p>}
            </details>
          ))}
          {g.gaps.length > 0 && (
            <div className="card">
              <h3>Gaps in your material</h3>
              <ul className="small">{g.gaps.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
        </>
      )}
      {view.planned && (
        <p>
          <button className="btn btn-small btn-ghost" disabled={busy} onClick={rewrite}>{busy ? (<><span className="spinner" />Re-reading your material…</>) : "Update the study guide"}</button>{" "}
          <span className="small muted">after adding material or changing dates. Lessons and the tutor use new material right away.</span>
        </p>
      )}
      {err && <p className="error">{err}</p>}
      <AssessmentsEditor courseId={courseId} view={view} onChange={reload} />
      <MaterialsEditor courseId={courseId} view={view} onChange={reload} />
    </>
  );
}
