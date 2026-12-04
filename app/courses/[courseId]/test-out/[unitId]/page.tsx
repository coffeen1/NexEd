"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Quiz, type QuizQuestion } from "@/components/Quiz";
import { api } from "@/lib/api";

type Check = { unit: { id: string; title: string }; questions: QuizQuestion[] };
type Result = { passed: boolean; score: number; missedText: string[] };

export default function TestOutPage() {
  const { courseId, unitId } = useParams<{ courseId: string; unitId: string }>();
  const [check, setCheck] = useState<Check | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<Check>(`/api/courses/${courseId}/units/${unitId}/test-out`, {}).then(setCheck, (e) => setError(e.message));
  }, [courseId, unitId]);

  return (
    <>
      <p><Link href={`/courses/${courseId}`}>← Course</Link></p>
      <h1>Test out{check ? `: ${check.unit.title}` : ""}</h1>
      <p className="muted">Already know this unit? Pass this quick check (80% or more, with every objective shown) and it’s marked as known. You’ll still get a short spaced review later.</p>
      {error && <p className="error">{error}</p>}
      {!check && !error && <p className="muted"><span className="spinner" />Writing your check…</p>}
      {check && !result && (
        <Quiz
          questions={check.questions}
          submitLabel="Check my answers"
          onSubmit={async (answers) => setResult(await api<Result>(`/api/courses/${courseId}/units/${unitId}/test-out/submit`, { answers }))}
        />
      )}
      {result && (
        <div className="card">
          <h3>{result.passed ? "Passed: unit skipped" : "Not quite: this unit stays in your plan"}</h3>
          <p>You scored {Math.round(result.score * 100)}%.</p>
          {result.missedText.length > 0 && (
            <>
              <p className="small"><strong>Worth learning properly:</strong></p>
              <ul className="small">{result.missedText.map((t) => <li key={t}>{t}</li>)}</ul>
            </>
          )}
          <Link className="btn" href={`/courses/${courseId}`}>Back to course</Link>
        </div>
      )}
    </>
  );
}
