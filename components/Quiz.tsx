"use client";

import { useState } from "react";

export type QuizQuestion = { id: string; prompt: string; options: string[] };
export type QuizAnswer = { questionId: string; choice: number | null };

/** Multiple-choice quiz with an "I don't know" option on every question. */
export function Quiz({ questions, submitLabel, onSubmit }: { questions: QuizQuestion[]; submitLabel: string; onSubmit: (answers: QuizAnswer[]) => Promise<void> }) {
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answered = Object.keys(answers).length;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await onSubmit(questions.map((q) => ({ questionId: q.id, choice: answers[q.id] ?? null })));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      {questions.map((q, i) => (
        <div key={q.id} className="card">
          <p className="small muted">Question {i + 1} of {questions.length}</p>
          <p><strong>{q.prompt}</strong></p>
          {[...q.options, "I don’t know"].map((opt, j) => {
            const value = j === q.options.length ? null : j;
            const selected = q.id in answers && answers[q.id] === value;
            return (
              <button key={j} type="button" className={`option${selected ? " selected" : ""}`} onClick={() => setAnswers((a) => ({ ...a, [q.id]: value }))}>
                {opt}
              </button>
            );
          })}
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      <button className="btn" disabled={busy || answered < questions.length} onClick={submit}>
        {busy ? "Saving…" : answered < questions.length ? `Answer all questions (${answered}/${questions.length})` : submitLabel}
      </button>
    </>
  );
}
