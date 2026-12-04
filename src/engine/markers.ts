/**
 * The tutor appends [[done:<objectiveId>]] when the learner demonstrates an
 * objective. These helpers extract and hide those markers. They are pure so
 * the browser (live checklist) and server (session state) agree.
 */
const MARKER = /\[\[done:([A-Za-z0-9_-]+)\]\]/g;
/** Also hides a marker that is still arriving mid-stream, e.g. "[[do". */
const PARTIAL_TAIL = /\[(\[(d(o(n(e(:[A-Za-z0-9_-]*)?)?)?)?)?)?$/;

export function extractDone(text: string): string[] {
  return [...text.matchAll(MARKER)].map((m) => m[1]);
}

export function stripMarkers(text: string): string {
  return text.replace(MARKER, "").replace(PARTIAL_TAIL, "").trimEnd();
}

/** Objective ids marked done anywhere in the tutor's turns, limited to the ones in scope. */
export function demonstratedObjectives(turns: { role: string; content: string }[], inScope: string[]): string[] {
  const scope = new Set(inScope);
  const done = new Set<string>();
  for (const t of turns) if (t.role === "assistant") for (const id of extractDone(t.content)) if (scope.has(id)) done.add(id);
  return inScope.filter((id) => done.has(id));
}
