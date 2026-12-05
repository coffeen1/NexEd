"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { ClassAssessment, ClassInfo, ClassMaterial, SavedStudyGuide } from "@/src/class/types";

export type MaterialRow = Omit<ClassMaterial, "text"> & { chars: number; preview: string };
export type ClassView = {
  info: ClassInfo;
  materials: MaterialRow[];
  assessments: ClassAssessment[];
  merged: ClassAssessment[];
  guide: SavedStudyGuide | null;
  planned: boolean;
};

const KIND_LABEL: Record<string, string> = {
  syllabus: "syllabus",
  page: "page",
  file: "file",
  assignment: "assignments",
  quiz: "quiz",
  announcement: "announcements",
  module: "modules",
  upload: "upload",
  link: "link",
  note: "note",
};

export function useClassView(courseId: string) {
  const [view, setView] = useState<ClassView | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<ClassView>(`/api/courses/${courseId}/class`).then(setView, (e) => setError(e.message)), [courseId]);
  useEffect(() => {
    load();
  }, [load]);
  return { view, error, reload: load };
}

export function sizeLabel(chars: number) {
  if (!chars) return "no text";
  const words = Math.round(chars / 6);
  return words >= 1000 ? `${(words / 1000).toFixed(words >= 10000 ? 0 : 1)}k words` : `${words} words`;
}

/** The material list, with remove buttons and an "add more" form. */
export function MaterialsEditor({ courseId, view, onChange }: { courseId: string; view: ClassView; onChange: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [showAll, setShowAll] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    const files = fileRef.current?.files;
    if (!files?.length && !link.trim() && !note.trim()) return setError("Choose a file, paste a link or type a note.");
    const form = new FormData();
    for (const f of Array.from(files ?? [])) form.append("file", f);
    if (link.trim()) form.append("link", link.trim());
    if (note.trim()) {
      form.append("note", note);
      form.append("noteTitle", noteTitle);
    }
    setBusy("upload");
    setError("");
    try {
      const res = await fetch(`/api/courses/${courseId}/class/materials`, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || (res.status === 413 ? "That upload is too big for this server." : `Upload failed (${res.status})`));
      setWarnings((data.added as MaterialRow[]).filter((m) => m.warning).map((m) => `${m.title}: ${m.warning}`));
      setLink("");
      setNote("");
      setNoteTitle("");
      if (fileRef.current) fileRef.current.value = "";
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string) {
    setBusy(id);
    try {
      await api(`/api/courses/${courseId}/class/materials?id=${encodeURIComponent(id)}`, {}, "DELETE");
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function resync() {
    setBusy("resync");
    setError("");
    try {
      const r = await api<{ materials: number; assessments: number; warnings: string[] }>(`/api/courses/${courseId}/class`, { action: "resync" });
      setWarnings(r.warnings);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  const readable = view.materials.filter((m) => m.chars > 0);
  const total = readable.reduce((s, m) => s + m.chars, 0);
  const shown = showAll ? view.materials : view.materials.slice(0, 12);
  return (
    <div className="card">
      <h3>Class material</h3>
      <p className="small muted">
        {readable.length} item{readable.length === 1 ? "" : "s"} NexEd can read, about {sizeLabel(total)} in all.
        {view.info.canvas && <> Imported from Canvas {new Date(view.info.importedAt).toLocaleDateString()}.</>}
      </p>
      {view.info.canvas && (
        <p className="small">
          <button className="linklike" disabled={!!busy} onClick={resync}>
            {busy === "resync" ? "Pulling the latest from Canvas…" : "Pull the latest from Canvas"}
          </button>{" "}
          <span className="muted">(keeps your uploads, notes and date edits)</span>
        </p>
      )}
      {view.materials.length === 0 && <p className="muted small">Nothing yet. Add your syllabus, slides, notes or practice exams below.</p>}
      {shown.map((m) => (
        <div key={m.id} className="unit">
          <div style={{ minWidth: 0 }}>
            <div style={{ overflowWrap: "anywhere" }}>
              {m.url ? <a href={m.url} target="_blank" rel="noreferrer">{m.title}</a> : m.title}
            </div>
            <div className="small muted">
              <span className="pill">{KIND_LABEL[m.kind] ?? m.kind}</span>
              {m.module && <>{m.module} · </>}
              {sizeLabel(m.chars)}
            </div>
            {m.warning && <div className="small" style={{ color: "var(--warn)" }}>{m.warning}</div>}
          </div>
          <button className="linklike small" disabled={!!busy} onClick={() => remove(m.id)} title="Leave this out of the study guide and lessons">
            {busy === m.id ? "Removing…" : "Remove"}
          </button>
        </div>
      ))}
      {view.materials.length > 12 && (
        <p><button className="linklike small" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : `Show all ${view.materials.length}`}</button></p>
      )}

      <form onSubmit={upload} style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
        <h3 style={{ marginTop: 8 }}>Add more</h3>
        <p className="small muted">Anything that helps: lecture slides, your own notes, review sheets, practice exams, readings. PDF, PowerPoint (.pptx), Word (.docx) and text files work.</p>
        <label htmlFor="files">Files</label>
        <input id="files" ref={fileRef} type="file" multiple accept=".pdf,.pptx,.docx,.txt,.md,.csv,.html,.htm,.tex" />
        <label htmlFor="link">Link <span className="muted small">(a web page or PDF)</span></label>
        <input id="link" placeholder="https://…" value={link} onChange={(e) => setLink(e.target.value)} />
        <label htmlFor="note">Notes <span className="muted small">(paste or type: what the professor said will be on the exam, a review sheet…)</span></label>
        <input placeholder="Title (optional)" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} style={{ marginBottom: 6 }} />
        <textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        {error && <p className="error">{error}</p>}
        {warnings.length > 0 && (
          <ul className="small" style={{ color: "var(--warn)" }}>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        )}
        <p><button className="btn btn-small" disabled={!!busy}>{busy === "upload" ? (<><span className="spinner" />Reading…</>) : "Add to class"}</button></p>
      </form>
    </div>
  );
}

const blank = (): ClassAssessment => ({ id: `u${Date.now().toString(36)}`, title: "", kind: "exam", dueAt: null, origin: "user" });

/** Check and fix quiz and exam dates. Assignments are folded away: the plan aims at tests. */
export function AssessmentsEditor({ courseId, view, onChange }: { courseId: string; view: ClassView; onChange: () => void }) {
  const [rows, setRows] = useState<ClassAssessment[]>(view.assessments);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAssignments, setShowAssignments] = useState(false);
  useEffect(() => {
    setRows(view.assessments);
    setDirty(false);
  }, [view.assessments]);

  const fromGuide = view.merged.filter((a) => a.origin === "guide");
  const set = (id: string, patch: Partial<ClassAssessment>) => {
    setRows((r) => r.map((a) => (a.id === id ? { ...a, ...patch, origin: "user" } : a)));
    setDirty(true);
  };
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/courses/${courseId}/class`, { assessments: rows.filter((r) => r.title.trim()) }, "PUT");
      setDirty(false);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const visible = rows.filter((a) => showAssignments || a.kind !== "assignment");
  const hiddenCount = rows.length - visible.length;
  return (
    <div className="card">
      <h3>Quizzes and exams</h3>
      <p className="small muted">Your plan is ordered by these dates, soonest first. Exams are often only in the syllabus, so add or fix any that are missing.</p>
      {visible.map((a) => (
        <div key={a.id} className="row" style={{ alignItems: "center", margin: "6px 0" }}>
          <input style={{ flex: "3 1 220px" }} value={a.title} placeholder="e.g. Midterm 2" onChange={(e) => set(a.id, { title: e.target.value })} />
          <select style={{ flex: "1 1 110px" }} value={a.kind} onChange={(e) => set(a.id, { kind: e.target.value as ClassAssessment["kind"] })}>
            <option value="exam">Exam</option>
            <option value="quiz">Quiz</option>
            <option value="assignment">Assignment</option>
            <option value="other">Other</option>
          </select>
          <input style={{ flex: "1 1 150px" }} type="date" value={a.dueAt?.slice(0, 10) ?? ""} onChange={(e) => set(a.id, { dueAt: e.target.value || null })} />
          <button className="linklike small" style={{ flex: "0 0 auto" }} onClick={() => { setRows((r) => r.filter((x) => x.id !== a.id)); setDirty(true); }}>Remove</button>
        </div>
      ))}
      {visible.length === 0 && <p className="muted small">None found yet.</p>}
      {fromGuide.length > 0 && (
        <p className="small muted">Also found in your syllabus by the study guide: {fromGuide.map((a) => `${a.title}${a.dueAt ? ` (${a.dueAt.slice(0, 10)})` : ""}`).join(", ")}.</p>
      )}
      <p style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-small btn-ghost" onClick={() => { setRows((r) => [...r, blank()]); setDirty(true); }}>Add a quiz or exam</button>
        {hiddenCount > 0 && <button className="linklike small" onClick={() => setShowAssignments(true)}>Show {hiddenCount} assignment{hiddenCount === 1 ? "" : "s"}</button>}
        {dirty && <button className="btn btn-small" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save dates"}</button>}
      </p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Before planning: add material, check dates, then go. */
export function ClassSetup({ courseId, onReady }: { courseId: string; onReady: () => void }) {
  const { view, error, reload } = useClassView(courseId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (error) return <p className="error">{error}</p>;
  if (!view) return <p className="muted"><span className="spinner" />Loading your class…</p>;
  const readable = view.materials.some((m) => m.chars > 0);
  return (
    <>
      <h1>{view.info.name}</h1>
      <p className="muted">
        Here&apos;s what NexEd pulled in. Add anything else you have (your own notes, review sheets, practice exams), check the quiz and exam dates, then build your study plan.
      </p>
      <AssessmentsEditor courseId={courseId} view={view} onChange={reload} />
      <MaterialsEditor courseId={courseId} view={view} onChange={reload} />
      {err && <p className="error">{err}</p>}
      <p>
        <button
          className="btn"
          disabled={busy || !readable}
          onClick={async () => {
            setBusy(true);
            setErr("");
            try {
              await api(`/api/courses/${courseId}/class`, { action: "ready" });
              onReady();
            } catch (e) {
              setErr((e as Error).message);
              setBusy(false);
            }
          }}
        >
          {busy ? "Starting…" : "Build my study guide and plan"}
        </button>
      </p>
      {!readable && <p className="small muted">Add at least one file, page or note first.</p>}
    </>
  );
}
