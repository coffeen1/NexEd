"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Quiz } from "@/components/Quiz";
import { api } from "@/lib/api";
import type { PrereqRating, PrereqResult, PublicOrientation } from "@/src/engine/orientation";

export type LinkedCourse = { courseId: string; title: string; status: string; percent: number };
export type CourseLinks = { prepFor: LinkedCourse | null; prepCourse: LinkedCourse | null };

const STATUS_LABEL: Record<PrereqResult["status"], { text: string; cls: string }> = {
  ready: { text: "ready", cls: "good" },
  shaky: { text: "shaky", cls: "warn" },
  gap: { text: "missing", cls: "warn" },
};

const RATINGS: { value: PrereqRating; label: string }[] = [
  { value: "know", label: "I know this" },
  { value: "rusty", label: "A bit rusty" },
  { value: "new", label: "New to me" },
];

/** Shown on a catch-up course: what it is getting the learner ready for, and the way back. */
export function PrepBanner({ prepFor }: { prepFor: LinkedCourse }) {
  return (
    <div className="card prep-banner">
      <p className="small muted" style={{ margin: 0 }}>Catch-up course</p>
      <p style={{ marginBottom: 6 }}>
        This course fills in what <strong>{prepFor.title}</strong> assumes you already know. Work through it (or just the parts you need), then go back: your place there is saved.
      </p>
      <Link className="btn btn-small btn-ghost" href={`/courses/${prepFor.courseId}`}>← Back to {prepFor.title}</Link>
    </div>
  );
}

/**
 * "What is this course and am I ready for it?": the course story, what each
 * module is for, and the prerequisite check with its catch-up options. Writes
 * the orientation the first time the course is opened.
 */
export function CourseOrientation({ courseId, orientation, links, started, onChange }: { courseId: string; orientation: PublicOrientation | null; links: CourseLinks; started: boolean; onChange: () => void }) {
  const [error, setError] = useState("");
  const asked = useRef(false);

  async function generate() {
    setError("");
    try {
      await api(`/api/courses/${courseId}/orientation`, {});
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    if (!orientation && !asked.current) {
      asked.current = true;
      generate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orientation]);

  if (!orientation)
    return (
      <div className="card">
        <h3>Getting your bearings</h3>
        {error ? (
          <>
            <p className="error">{error}</p>
            <button className="btn btn-small" onClick={generate}>Try again</button>
          </>
        ) : (
          <p className="small muted"><span className="spinner" />Working out what this course is for, how its parts fit together, and what it assumes you already know…</p>
        )}
      </div>
    );

  const settled = !!orientation.check && (!!orientation.catchUp || Object.values(orientation.check.results).every((r) => r.status === "ready"));
  return (
    <>
      <details className="card orientation" open={!settled}>
        <summary><strong>What this course is, and why each part matters</strong></summary>
        <p>{orientation.whatThisIs}</p>
        <p className="small muted" style={{ marginBottom: 4 }}><strong>How it fits together</strong></p>
        <p className="small">{orientation.bigPicture}</p>
      </details>
      <Prerequisites courseId={courseId} orientation={orientation} links={links} started={started} onChange={onChange} />
    </>
  );
}

function Prerequisites({ courseId, orientation, links, started, onChange }: { courseId: string; orientation: PublicOrientation; links: CourseLinks; started: boolean; onChange: () => void }) {
  const [retake, setRetake] = useState(false);
  const prereqs = orientation.prerequisites;
  if (!prereqs.length)
    return <p className="small muted">No prerequisites: this course starts from the beginning and teaches everything it uses.</p>;
  if (!orientation.check || retake) return <PrereqCheck courseId={courseId} orientation={orientation} started={started} onDone={() => { setRetake(false); onChange(); }} />;

  const results = orientation.check.results;
  const todo = prereqs.filter((p) => results[p.id] && results[p.id].status !== "ready");
  const catchUp = orientation.catchUp;
  return (
    <div className="card">
      <h3>{todo.length ? "Your prerequisites" : "You have the prerequisites"}</h3>
      {prereqs.map((p) => {
        const r = results[p.id];
        return (
          <div key={p.id} className="unit">
            <div>
              <div>{p.name}</div>
              <div className="small muted">{p.why}</div>
            </div>
            {r && <span className={`pill ${STATUS_LABEL[r.status].cls}`} title={r.asked ? `${r.correct}/${r.asked} right` : "from your own rating"}>{STATUS_LABEL[r.status].text}</span>}
          </div>
        );
      })}
      {catchUp?.kind === "bridge" && (
        <p className="notice good">Catch-up lessons were added at the start of your curriculum and come up next. The units that rely on them unlock once you finish them.</p>
      )}
      {catchUp?.kind === "course" && links.prepCourse && (
        <div className="notice good">
          You&apos;re catching up in a separate course: <Link href={`/courses/${links.prepCourse.courseId}`}><strong>{links.prepCourse.title}</strong></Link>
          {links.prepCourse.status === "completed" ? " (finished: you're ready for this one)" : links.prepCourse.status === "active" ? ` (${links.prepCourse.percent}% done)` : " (plan still being built: open it to continue)"}. Come back here whenever you&apos;re ready; nothing here is lost.
        </div>
      )}
      {todo.length > 0 && (!catchUp || catchUp.kind === "skip") && <CatchUpOffer courseId={courseId} orientation={orientation} todo={todo.map((p) => p.id)} skipped={catchUp?.kind === "skip"} onChange={onChange} />}
      <p className="small" style={{ marginBottom: 0 }}>
        <button className="linklike small" onClick={() => setRetake(true)}>Retake the check</button>
      </p>
    </div>
  );
}

function PrereqCheck({ courseId, orientation, started, onDone }: { courseId: string; orientation: PublicOrientation; started: boolean; onDone: () => void }) {
  const [ratings, setRatings] = useState<Record<string, PrereqRating>>({});
  const [quiz, setQuiz] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const prereqs = orientation.prerequisites;
  const allRated = prereqs.every((p) => ratings[p.id]);
  const questions = prereqs.filter((p) => ratings[p.id] && ratings[p.id] !== "new").flatMap((p) => p.questions);

  async function submit(answers: { questionId: string; choice: number | null }[]) {
    await api(`/api/courses/${courseId}/orientation/check`, { ratings, answers });
    onDone();
  }

  if (quiz)
    return (
      <div className="card">
        <h3>Quick prerequisite check</h3>
        <p className="small muted">{questions.length} short questions. Pick “I don’t know” rather than guessing: this only decides whether to catch you up first.</p>
        <Quiz questions={questions} submitLabel="See where I stand" onSubmit={submit} />
        <button className="linklike small" onClick={() => setQuiz(false)}>← Back</button>
      </div>
    );

  return (
    <div className="card">
      <h3>Before you {started ? "go further" : "start"}: what this course assumes you know</h3>
      <p className="small muted">
        This course builds on {prereqs.length === 1 ? "one thing" : `${prereqs.length} things`} it doesn&apos;t teach. Say how well you know each, then take a short check. If something is missing, NexEd can catch you up before you carry on.
      </p>
      {prereqs.map((p) => (
        <div key={p.id} className="prereq">
          <div><strong>{p.name}</strong></div>
          <div className="small">{p.needed}</div>
          <div className="small muted">Why you need it: {p.why}</div>
          <div className="rating-row">
            {RATINGS.map((r) => (
              <button key={r.value} type="button" className={`option option-inline${ratings[p.id] === r.value ? " selected" : ""}`} onClick={() => setRatings((x) => ({ ...x, [p.id]: r.value }))}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      <p style={{ marginBottom: 0 }}>
        <button
          className="btn"
          disabled={!allRated || busy}
          onClick={async () => {
            if (questions.length) return setQuiz(true);
            setBusy(true);
            setError("");
            try {
              await submit([]);
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          {busy ? "Saving…" : questions.length ? `Check me (${questions.length} questions)` : "Continue"}
        </button>
        {!allRated && <span className="small muted"> Rate each one first.</span>}
      </p>
    </div>
  );
}

function CatchUpOffer({ courseId, orientation, todo, skipped, onChange }: { courseId: string; orientation: PublicOrientation; todo: string[]; skipped: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const results = orientation.check!.results;
  const items = orientation.prerequisites.filter((p) => todo.includes(p.id));
  const hours = items.reduce((s, p) => s + (results[p.id].status === "gap" ? p.hoursToLearn : p.hoursToLearn / 3), 0);
  const recommended = hours > 8 ? "course" : "bridge";

  async function choose(kind: "bridge" | "course" | "skip") {
    setBusy(kind);
    setError("");
    try {
      const r = await api<{ courseId?: string }>(`/api/courses/${courseId}/orientation/catch-up`, { kind });
      if (kind === "course" && r.courseId) window.location.href = `/courses/${r.courseId}`;
      else onChange();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  const body = (
    <>
      <p className="small">
        You&apos;re missing or shaky on {items.map((p) => p.name).join("; ")}. Courses that skip their prerequisites are where people get lost, so it&apos;s worth catching up first (about {Math.max(1, Math.round(hours))} h).
      </p>
      <div className="catchup-options">
        <div className="catchup-option">
          <strong>Add catch-up lessons to this course</strong> {recommended === "bridge" && <span className="pill good">recommended</span>}
          <p className="small muted">A short module at the start that teaches just what this course needs, with examples from this course. Best for small gaps.</p>
          <button className="btn btn-small" disabled={!!busy} onClick={() => choose("bridge")}>{busy === "bridge" ? <><span className="spinner" />Writing your catch-up lessons…</> : "Add catch-up lessons"}</button>
        </div>
        <div className="catchup-option">
          <strong>Build a separate prerequisite course</strong> {recommended === "course" && <span className="pill good">recommended</span>}
          <p className="small muted">A full course of its own, planned the careful way and linked back here. Best when there&apos;s a lot to learn; you come back to this course when you&apos;re done.</p>
          <button className="btn btn-small btn-ghost" disabled={!!busy} onClick={() => choose("course")}>{busy === "course" ? <><span className="spinner" />Setting it up…</> : "Build a prerequisite course"}</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!skipped && (
        <p className="small" style={{ marginBottom: 0 }}>
          <button className="linklike small" disabled={!!busy} onClick={() => choose("skip")}>Continue without catching up</button>
          <span className="muted"> The tutor will explain those basics as they come up.</span>
        </p>
      )}
    </>
  );
  return skipped ? (
    <details className="small">
      <summary>Catch up after all?</summary>
      {body}
    </details>
  ) : (
    body
  );
}
