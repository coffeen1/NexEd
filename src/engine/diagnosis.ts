/**
 * Diagnose before replying. Before answering a learner message the tutor
 * writes a short private note (learner state, whether it was a genuine
 * attempt, the first wrong step against the answer key, the move it will
 * make) inside <diagnosis>...</diagnosis>, then the reply. Making the
 * diagnosis explicit before generating the reply roughly doubled targeted,
 * correct feedback in published tutoring studies (Bridge, Wang et al. NAACL
 * 2024; Daheim et al. EMNLP 2024). It costs a few dozen output tokens, not an
 * extra call. The note is never shown to the learner; this filter strips it
 * from the stream.
 */
const OPEN = "<diagnosis>";
const CLOSE = "</diagnosis>";
/** If the note never closes, stop holding text back after this many characters. */
const MAX_NOTE = 1500;

export class DiagnosisFilter {
  private buffer = "";
  private mode: "start" | "note" | "pass" = "start";
  note = "";

  /** Feed a streamed chunk; returns the text that can be shown now. */
  push(chunk: string): string {
    if (this.mode === "pass") return chunk;
    this.buffer += chunk;
    if (this.mode === "start") {
      const lead = this.buffer.trimStart();
      if (lead.length < OPEN.length && OPEN.startsWith(lead)) return ""; // could still be the tag
      if (!lead.startsWith(OPEN)) return this.flush();
      this.mode = "note";
      this.buffer = lead.slice(OPEN.length);
    }
    const end = this.buffer.indexOf(CLOSE);
    if (end >= 0) {
      this.note = this.buffer.slice(0, end).trim();
      const rest = this.buffer.slice(end + CLOSE.length).replace(/^\s+/, "");
      this.buffer = "";
      this.mode = "pass";
      return rest;
    }
    if (this.buffer.length > MAX_NOTE) return this.flush();
    return "";
  }

  /** Call when the stream ends; returns anything still held back. */
  end(): string {
    // An unclosed note: show what we have rather than swallow the reply.
    return this.mode === "pass" ? "" : this.flush();
  }

  private flush(): string {
    const out = this.buffer;
    this.buffer = "";
    this.mode = "pass";
    return out;
  }
}

/** Split a complete reply into its private note and the visible text. */
export function splitDiagnosis(text: string): { note: string; visible: string } {
  const f = new DiagnosisFilter();
  const visible = f.push(text) + f.end();
  return { note: f.note, visible };
}
