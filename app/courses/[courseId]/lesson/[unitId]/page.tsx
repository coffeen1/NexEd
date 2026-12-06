"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Explainer } from "@/components/Explainer";
import { Markdown } from "@/components/Markdown";
import { Quiz } from "@/components/Quiz";
import { api, minutesLabel } from "@/lib/api";
import { preferredVoice, studioNarrator, warmUpNarrator } from "@/lib/narrator";
import { LESSON_FORMAT, type LessonProgress, type LessonQuestion, type PublicLesson, type SelfRating } from "@/src/engine/lesson";
import type { Session } from "@/src/engine/types";

type Feedback = { kind: "choice" | "recall"; correctIndex: number | null; explanation: string; keyPoints: string[] };
type QuizFeedback = { questionId: string; correctIndex: number; explanation: string }[];
type LessonView = {
  unit: { id: string; title: string; summary: string; estimatedMinutes: number; objectives: { id: string; text: string }[] };
  demo: boolean;
  /** Where this unit sits in the course story (orientation). */
  why: { unit: string; module: string; course: string } | null;
  lesson: PublicLesson;
  progress: LessonProgress;
  feedback: Record<string, Feedback>;
  takeaways: string[] | null;
  quizFeedback: QuizFeedback | null;
};

type Section = PublicLesson["sections"][number];

/** A part is done once its check is answered (own-words answers also need a self-rating), or, with no check, once the learner moves on. */
const sectionDone = (v: LessonView, s: Section) => {
  if (!s.check) return !!v.progress.read?.[s.id];
  const a = v.progress.checks[s.id];
  if (!a) return false;
  return s.check.kind === "choice" || !!a.selfRating;
};

const md = (text: string) => <Markdown>{text}</Markdown>;

export default function LessonPage() {
  const { courseId, unitId } = useParams<{ courseId: string; unitId: string }>();
  // Start loading the narrator while the lesson itself loads.
  useEffect(() => warmUpNarrator(), []);
  const [view, setView] = useState<LessonView | null>(null);
  const [error, setError] = useState("");
  const url = `/api/courses/${courseId}/units/${unitId}/lesson`;

  const load = useCallback(() => {
    setError("");
    api<LessonView>(url).then(setView, (e) => setError(e.message));
  }, [url]);
  useEffect(load, [load]);

  if (error)
    return (
      <>
        <p className="error">{error}</p>
        <p style={{ display: "flex", gap: 12 }}>
          <button className="btn btn-small" onClick={load}>Try again</button>
          <Link href={`/courses/${courseId}`}>← Back to course</Link>
        </p>
      </>
    );
  if (!view)
    return (
      <div className="card">
        <p><span className="spinner" />Preparing your lesson: the big picture, full explanations with worked examples, and narrated explainers.</p>
        <p className="small muted">The first time you open a unit this takes a minute or two while the answer key is written and double-checked.</p>
      </div>
    );
  return <LessonBody courseId={courseId} url={url} view={view} setView={setView} />;
}


const VIDEO_PREF = "nexed.lessonVideos";

/** Whether to show the narrated explainers (some learners prefer to just read). Remembered in this browser. */
function useVideoPref(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (localStorage.getItem(VIDEO_PREF) === "off") setOn(false);
  }, []);
  return [on, (v: boolean) => { setOn(v); localStorage.setItem(VIDEO_PREF, v ? "on" : "off"); }];
}

/** Rough explainer length: narration at about 150 words a minute. */
const explainerMinutes = (s: Section) => Math.max(1, Math.round(s.explainer.reduce((n, sc) => n + sc.narration.split(/\s+/).length, 0) / 150));

const partAnchor = (i: number) => `part-${i + 1}`;

function LessonBody({ courseId, url, view, setView }: { courseId: string; url: string; view: LessonView; setView: (v: LessonView) => void }) {
  const { lesson, unit } = view;
  const doneCount = lesson.sections.filter((s) => sectionDone(view, s)).length;
  // Sections unlock one at a time: the current one is the first not yet done.
  const shown = lesson.sections.slice(0, Math.min(lesson.sections.length, doneCount + 1));
  const allSections = doneCount === lesson.sections.length;
  const steps = lesson.sections.length + 2;
  const stepsDone = doneCount + (view.progress.recall ? 1 : 0) + (view.progress.quiz ? 1 : 0);
  const questions = view.progress.questions ?? [];
  const onAsked = (q: LessonQuestion) => setView({ ...view, progress: { ...view.progress, questions: [...questions, q] } });
  const lastRef = useRef<HTMLElement>(null);
  const prevDone = useRef(doneCount);
  const [videos, setVideos] = useVideoPref();

  // Prepare narration for every explainer in the lesson now, in order, so later
  // parts are ready by the time the learner reaches them.
  useEffect(() => {
    if (!videos) return;
    const voice = preferredVoice();
    const narrator = studioNarrator();
    if (!voice || !narrator) return;
    for (const s of lesson.sections) for (const scene of s.explainer) narrator.clip(scene.narration, voice).catch(() => undefined);
  }, [lesson, videos]);

  useEffect(() => {
    if (doneCount > prevDone.current) lastRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    prevDone.current = doneCount;
  }, [doneCount]);

  const minutes = minutesLabel(Math.max(10, Math.round(unit.estimatedMinutes / 2)));

  return (
    <div className="lesson-shell">
      <aside className="lesson-toc" aria-label="Lesson outline">
        <p className="toc-title">In this lesson</p>
        <div className="bar" title={`${stepsDone} of ${steps} steps`}><div style={{ width: `${(stepsDone / steps) * 100}%` }} /></div>
        <ol>
          <li className="done"><a href="#intro">Introduction</a></li>
          {lesson.sections.map((s, i) => {
            const state = sectionDone(view, s) ? "done" : i === doneCount ? "current" : "locked";
            return (
              <li key={s.id} className={state}>
                {state === "locked" ? <span>{s.heading}</span> : <a href={`#${partAnchor(i)}`}>{s.heading}</a>}
              </li>
            );
          })}
          <li className={view.progress.recall ? "done" : allSections ? "current" : "locked"}>{allSections ? <a href="#recap">Recap</a> : <span>Recap</span>}</li>
          <li className={view.progress.quiz ? "done" : view.progress.recall ? "current" : "locked"}>{view.progress.recall ? <a href="#quiz">Quiz</a> : <span>Quiz</span>}</li>
        </ol>
        <label className="toc-toggle small">
          <input type="checkbox" checked={videos} onChange={(e) => setVideos(e.target.checked)} /> Show video explainers
        </label>
      </aside>

      <article className="lesson-main">
        <p className="small"><Link href={`/courses/${courseId}`}>← Back to course</Link></p>
        <p className="eyebrow">Lesson · {unit.title}</p>
        <h1 className="lesson-title">{lesson.title}</h1>
        <p className="lesson-meta small muted">
          About {minutes} · {lesson.sections.length} parts · {stepsDone} of {steps} steps done
          <span className="mobile-only"> · <button type="button" className="linklike" onClick={() => setVideos(!videos)}>{videos ? "Hide videos" : "Show videos"}</button></span>
        </p>
        <div className="lesson-progress mobile-only"><div className="bar"><div style={{ width: `${(stepsDone / steps) * 100}%` }} /></div></div>

        {view.demo && <p className="notice">Demo content: written by hand to show the format. With an AI connected, every unit gets its own lesson.</p>}
        {lesson.format < LESSON_FORMAT && <RewriteNotice url={url} setView={setView} />}

        <section id="intro" className="card lesson-section lesson-intro">
          {lesson.hook && (
            <div className="hook">
              <p className="block-label">Think about this</p>
              <div className="hook-text">{md(lesson.hook)}</div>
            </div>
          )}
          {lesson.overview && (
            <>
              <h2>Introduction</h2>
              <div className="lesson-body prose">{md(lesson.overview)}</div>
            </>
          )}
          {unit.objectives.length > 0 && (
            <div className="objectives">
              <p className="block-label">By the end of this lesson you&apos;ll be able to</p>
              <ul>{unit.objectives.map((o) => <li key={o.id}>{o.text}</li>)}</ul>
            </div>
          )}
          {view.why && (
            <details className="extra">
              <summary>Why this is in your course</summary>
              <p>{view.why.unit}</p>
              <p className="muted">{view.why.module}</p>
              <p className="muted">{view.why.course}</p>
            </details>
          )}
          {lesson.keyTerms.length > 0 && (
            <details className="extra">
              <summary>Glossary: {lesson.keyTerms.length} key terms</summary>
              <dl className="glossary">
                {lesson.keyTerms.map((k) => (
                  <div key={k.term}><dt>{k.term}</dt><dd>{k.definition}</dd></div>
                ))}
              </dl>
            </details>
          )}
          <AskBox url={url} sectionId={null} questions={questions} onAsked={onAsked} />
        </section>

        {shown.map((s, i) => (
          <section key={s.id} id={partAnchor(i)} ref={i === shown.length - 1 ? lastRef : undefined} className="card lesson-section">
            <header className="part-head">
              <span className="part-num" aria-hidden>{i + 1}</span>
              <div>
                <p className="eyebrow">Part {i + 1} of {lesson.sections.length}</p>
                <h2>{s.heading}</h2>
              </div>
            </header>
            {s.keyIdea && (
              <div className="key-idea">
                <p className="block-label">Key idea</p>
                <div className="lesson-body">{md(s.keyIdea)}</div>
              </div>
            )}
            {videos && s.explainer.length > 0 && (
              <div className="watch">
                <p className="block-label">Watch · about {explainerMinutes(s)} min</p>
                <Explainer scenes={s.explainer} />
              </div>
            )}
            <div className="lesson-body prose">{md(s.body)}</div>
            <WorkedExampleCard example={s.workedExample} />
            {s.analogy && (
              <div className="callout">
                <p className="callout-label">💡 Think of it like this</p>
                <div className="lesson-body">{md(s.analogy)}</div>
              </div>
            )}
            {s.pitfalls.length > 0 && (
              <div className="callout warn">
                <p className="callout-label">⚠️ Common mistakes</p>
                <ul>{s.pitfalls.map((p, j) => <li key={j}>{md(p)}</li>)}</ul>
              </div>
            )}
            {s.inPractice && (
              <div className="callout practice">
                <p className="callout-label">🌍 In the real world</p>
                <div className="lesson-body">{md(s.inPractice)}</div>
              </div>
            )}
            <div className="part-foot">
              <AskBox url={url} sectionId={s.id} questions={questions} onAsked={onAsked} />
              {s.check ? (
                <CheckCard
                  url={url}
                  sectionId={s.id}
                  check={s.check}
                  answer={view.progress.checks[s.id]}
                  feedback={view.feedback[s.id]}
                  isLast={i === lesson.sections.length - 1}
                  onAnswered={(answer, feedback) =>
                    setView({ ...view, progress: { ...view.progress, checks: { ...view.progress.checks, [s.id]: answer } }, feedback: { ...view.feedback, [s.id]: feedback } })
                  }
                />
              ) : (
                <ContinueButton
                  url={url}
                  sectionId={s.id}
                  done={!!view.progress.read?.[s.id]}
                  isLast={i === lesson.sections.length - 1}
                  onDone={(read) => setView({ ...view, progress: { ...view.progress, read } })}
                />
              )}
            </div>
          </section>
        ))}

        {allSections && lesson.connections && (
          <section className="card lesson-section">
            <header className="part-head">
              <span className="part-num" aria-hidden>✓</span>
              <div>
                <p className="eyebrow">Wrap-up</p>
                <h2>Putting it together</h2>
              </div>
            </header>
            <div className="lesson-body prose">{md(lesson.connections)}</div>
          </section>
        )}

        {allSections && (
          <section id="recap" ref={doneCount === lesson.sections.length && !view.progress.recall ? lastRef : undefined}>
            <Recall url={url} view={view} setView={setView} />
          </section>
        )}
        {allSections && view.progress.recall && (
          <section id="quiz">
            <FinalQuiz courseId={courseId} url={url} view={view} setView={setView} />
          </section>
        )}
      </article>
    </div>
  );
}

/** An older lesson stays usable as it is; the learner can have it rewritten in the current, cleaner format. */
function RewriteNotice({ url, setView }: { url: string; setView: (v: LessonView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="notice rewrite">
      <span>This lesson was written in the older style. A rewrite gives it clearer sections, a key idea per part and plainer wording. Your answers in this lesson reset; mastery you&apos;ve earned stays.</span>
      <button
        type="button"
        className="btn btn-small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            setView(await api<LessonView>(url, { action: "rewrite" }));
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        {busy ? <><span className="spinner" />Rewriting (a minute or two)…</> : "Rewrite this lesson"}
      </button>
      {error && <span className="error">{error}</span>}
    </div>
  );
}

function WorkedExampleCard({ example }: { example: Section["workedExample"] }) {
  if (!example.steps.length) return null;
  return (
    <div className="worked">
      <p className="callout-label">✏️ Worked example{example.title ? `: ${example.title}` : ""}</p>
      {example.problem && <div className="lesson-body worked-problem">{md(example.problem)}</div>}
      <ol className="worked-steps">
        {example.steps.map((st, j) => (
          <li key={j}>
            <span className="step-num" aria-hidden>{j + 1}</span>
            <div className="step-body">
              <div className="lesson-body">{md(st.work)}</div>
              {st.why && <div className="why small"><strong>Why:</strong> {md(st.why)}</div>}
            </div>
          </li>
        ))}
      </ol>
      {example.result && (
        <div className="lesson-body worked-result">
          <p className="block-label">Result</p>
          {md(example.result)}
        </div>
      )}
    </div>
  );
}

const ASK_PRESETS = ["Explain it another way", "Give me another example", "Why does this work?", "Explain it more simply"];

/** Ask about this part: the tutor answers right here, without leaving the lesson. */
function AskBox({ url, sectionId, questions, onAsked }: { url: string; sectionId: string | null; questions: LessonQuestion[]; onAsked: (q: LessonQuestion) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const mine = questions.filter((q) => q.sectionId === sectionId);

  async function ask(question: string) {
    setBusy(question);
    setError("");
    try {
      const q = await api<LessonQuestion>(url, { action: "ask", sectionId, question });
      onAsked(q);
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="ask">
      {mine.map((q, j) => (
        <div key={j} className="ask-answer">
          <p className="small" style={{ margin: 0 }}><strong>You asked:</strong> {q.question}</p>
          <div className="lesson-body">{md(q.answer)}</div>
        </div>
      ))}
      {!open && !mine.length ? (
        <button type="button" className="linklike small" onClick={() => setOpen(true)}>💬 Ask a question about this {sectionId ? "part" : "lesson"}</button>
      ) : (
        <>
          <div className="ask-presets">
            {!mine.length && <button type="button" className="linklike small ask-close" onClick={() => setOpen(false)} aria-label="Close">✕</button>}
            {ASK_PRESETS.map((p) => (
              <button key={p} type="button" className="tab small" disabled={!!busy} onClick={() => ask(p)}>{busy === p ? "Thinking…" : p}</button>
            ))}
          </div>
          <form
            className="ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) ask(text.trim());
            }}
          >
            <input placeholder="Or type your own question…" value={text} onChange={(e) => setText(e.target.value)} disabled={!!busy} />
            <button className="btn btn-small" disabled={!!busy || !text.trim()}>{busy && busy === text.trim() ? "Thinking…" : "Ask"}</button>
          </form>
        </>
      )}
      {busy && <p className="small muted"><span className="spinner" />Your tutor is writing an answer…</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function ContinueButton({ url, sectionId, done, isLast, onDone }: { url: string; sectionId: string; done: boolean; isLast: boolean; onDone: (read: Record<string, string>) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (done) return null;
  return (
    <p style={{ marginBottom: 0, marginTop: 16 }}>
      <button
        className="btn btn-small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const r = await api<{ read: Record<string, string> }>(url, { action: "read", sectionId });
            onDone(r.read);
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        {isLast ? "Finish reading" : "Next part →"}
      </button>
      {error && <span className="error"> {error}</span>}
    </p>
  );
}

function CheckCard(props: {
  url: string;
  sectionId: string;
  check: NonNullable<Section["check"]>;
  answer: LessonProgress["checks"][string] | undefined;
  feedback: Feedback | undefined;
  isLast: boolean;
  onAnswered: (answer: LessonProgress["checks"][string], feedback: Feedback) => void;
}) {
  const { url, sectionId, check, answer, feedback, isLast, onAnswered } = props;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(body: { choice?: number; text?: string; selfRating?: SelfRating }) {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ answer: LessonProgress["checks"][string]; feedback: Feedback }>(url, { action: "check", sectionId, ...body });
      onAnswered(r.answer, r.feedback);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const next = isLast ? "Continue to the recap" : "Continue to the next part";
  return (
    <div className="check">
      <p className="small check-label">✋ Quick check: try using what you just learned</p>
      <p><strong>{check.prompt}</strong></p>
      {check.kind === "choice" ? (
        <>
          {check.options.map((opt, j) => {
            const picked = answer?.choice === j;
            const state = feedback ? (j === feedback.correctIndex ? " correct" : picked ? " wrong" : "") : "";
            return (
              <button key={j} type="button" className={`option${picked ? " selected" : ""}${state}`} disabled={busy || !!answer} onClick={() => send({ choice: j })}>
                {opt}
              </button>
            );
          })}
          {feedback && answer && (
            <div className={`feedback ${answer.correct ? "good" : "bad"}`}>
              <strong>{answer.correct ? "Right." : "Not quite."}</strong> {feedback.explanation}
              <p className="small muted" style={{ marginBottom: 0 }}>{next} below ↓</p>
            </div>
          )}
        </>
      ) : !answer ? (
        <>
          <textarea rows={3} placeholder="Answer in your own words. Writing it out is what makes it stick." value={text} onChange={(e) => setText(e.target.value)} />
          <p style={{ marginBottom: 0 }}>
            <button className="btn btn-small" disabled={busy || !text.trim()} onClick={() => send({ text })}>{busy ? "Checking…" : "Check my answer"}</button>
          </p>
        </>
      ) : (
        <>
          <p className="small muted">Your answer: “{answer.text}”</p>
          {feedback && (
            <div className="feedback">
              <p style={{ marginTop: 0 }}>A complete answer includes:</p>
              <ul>{feedback.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>
              <p className="small" style={{ marginBottom: 0 }}><strong>Model answer:</strong> {feedback.explanation}</p>
            </div>
          )}
          {answer.selfRating ? (
            <p className="small muted">You rated this: {{ got_it: "got it", partly: "partly", missed: "missed it" }[answer.selfRating]}. {next} below ↓</p>
          ) : (
            <div>
              <p className="small">How did your answer compare?</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => send({ selfRating: "got_it" })}>Got it all</button>
                <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => send({ selfRating: "partly" })}>Got part of it</button>
                <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => send({ selfRating: "missed" })}>Missed it</button>
              </div>
            </div>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Recall({ url, view, setView }: { url: string; view: LessonView; setView: (v: LessonView) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = view.progress.recall;

  async function submit(text: string) {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ takeaways: string[] }>(url, { action: "recall", text });
      setView({ ...view, progress: { ...view.progress, recall: { text, at: new Date().toISOString() } }, takeaways: r.takeaways });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Recap</h2>
      {!done ? (
        <>
          <p className="muted small">Optional, but worth two minutes: without scrolling up, jot down what you remember (the big idea, the formula, the example). Pulling it out of memory is one of the best ways to keep it. Then compare with the key takeaways.</p>
          <textarea rows={4} placeholder="What you remember…" value={text} onChange={(e) => setText(e.target.value)} />
          {error && <p className="error">{error}</p>}
          <p style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 0 }}>
            <button className="btn btn-small" disabled={busy || !text.trim()} onClick={() => submit(text)}>{busy ? "Saving…" : "Compare with the key takeaways"}</button>
            <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => submit("")}>Skip, just show the takeaways</button>
          </p>
        </>
      ) : (
        <>
          {done.text && <p className="small muted">You wrote: “{done.text}”</p>}
          <p style={{ marginBottom: 4 }}><strong>Key takeaways</strong>{done.text ? ". Tick off what you got; anything you missed is worth a second look." : ""}</p>
          <ul className="takeaways">{(view.takeaways ?? []).map((t, i) => <li key={i}>{t}</li>)}</ul>
        </>
      )}
    </div>
  );
}

function FinalQuiz({ courseId, url, view, setView }: { courseId: string; url: string; view: LessonView; setView: (v: LessonView) => void }) {
  const router = useRouter();
  const [retake, setRetake] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const { lesson, unit } = view;
  const result = view.progress.quiz;

  async function tutor() {
    setStarting(true);
    setError("");
    try {
      const { session } = await api<{ session: Session }>(`/api/courses/${courseId}/sessions`, { unitId: unit.id, kind: "learn" });
      router.push(`/courses/${courseId}/learn/${session.id}`);
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  }

  if (!result || retake)
    return (
      <>
        <h2>Test your knowledge</h2>
        <p className="small muted">{lesson.quiz.length} questions on situations the lesson didn&apos;t show. Pick “I don&apos;t know” rather than guessing; it tells your tutor where to start.</p>
        <Quiz
          questions={lesson.quiz}
          submitLabel="Check my answers"
          onSubmit={async (answers) => {
            const r = await api<{ score: number; missed: string[]; answers: NonNullable<LessonProgress["quiz"]>["answers"]; feedback: QuizFeedback }>(url, { action: "quiz", answers });
            setView({ ...view, progress: { ...view.progress, quiz: { score: r.score, missed: r.missed, answers: r.answers, at: new Date().toISOString() } }, quizFeedback: r.feedback });
            setRetake(false);
          }}
        />
      </>
    );

  const fb = new Map((view.quizFeedback ?? []).map((f) => [f.questionId, f]));
  const pct = Math.round(result.score * 100);
  return (
    <>
      <h2>Quiz result: {pct}%</h2>
      {lesson.quiz.map((q, i) => {
        const a = result.answers.find((x) => x.questionId === q.id);
        const f = fb.get(q.id);
        return (
          <div key={q.id} className="card small">
            <p style={{ marginTop: 0 }}><strong>{i + 1}. {q.prompt}</strong></p>
            <p className={a?.correct ? "good-text" : "bad-text"}>
              {a?.correct ? "✓ " : "✗ "}
              {a?.choice == null ? "I don't know" : q.options[a.choice]}
              {!a?.correct && f && <> · Answer: <strong>{q.options[f.correctIndex]}</strong></>}
            </p>
            {f && <p className="muted" style={{ marginBottom: 0 }}>{f.explanation}</p>}
          </div>
        );
      })}
      <div className="card next-step">
        <h3>Next: prove it with your tutor</h3>
        <p className="small muted">
          {pct === 100
            ? "A quiz right after reading shows what you recognise today. Your tutor now gives you fresh problems to solve on your own; that's what marks the unit mastered and schedules your reviews."
            : "Your tutor already knows what you missed and starts there, then gives you fresh problems to solve on your own. That's what marks the unit mastered."}
        </p>
        {error && <p className="error">{error}</p>}
        <p style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 0 }}>
          <button className="btn" disabled={starting} onClick={tutor}>{starting ? "Starting…" : "Practice with your tutor"}</button>
          <button className="btn btn-ghost btn-small" onClick={() => setRetake(true)}>Retake quiz</button>
          <Link className="small" href={`/courses/${courseId}`}>Back to course</Link>
        </p>
      </div>
    </>
  );
}
