import type { ChatTurn, SessionReview } from "./types";

/**
 * LLM graders are lenient on real learner work: they infer skipped steps from
 * a correct final answer and credit the learner for steps the tutor supplied
 * (RealMath-Eval 2026; dialogue knowledge tracing studies put LLM turn labels
 * at roughly 76-83% accuracy). Confidence scores don't flag those errors. So
 * the reviewer must quote, verbatim, the learner message behind every unaided
 * success and every transfer claim, and code checks the quotes against what
 * the learner actually wrote. Unbacked unaided credit is downgraded to "with
 * help"; an unbacked transfer claim is dropped.
 */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[*_`>#]/g, "")
    .replace(/[“”"‘’']/g, "")
    .replace(/[^\p{L}\p{N}$%.,=+\-/×÷^()]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** True if the quote (allowing "..." gaps) appears in one learner message. */
export function quoteInLearnerTurns(quote: string, turns: Pick<ChatTurn, "role" | "content">[]): boolean {
  const parts = quote
    .split(/\.\.\.|…/)
    .map(norm)
    .filter((p) => p.length > 0);
  if (!parts.length || parts.join("").length < 2) return false;
  return turns.some((t) => {
    if (t.role !== "user") return false;
    const text = norm(t.content);
    let from = 0;
    for (const p of parts) {
      const i = text.indexOf(p, from);
      if (i < 0) return false;
      from = i + p.length;
    }
    return true;
  });
}

export type EvidenceCheck = { id: string; claimedUnaided: number; backed: number; transferDropped: boolean };

/** Returns a corrected copy of the review plus what was changed. */
export function verifyReviewEvidence(review: SessionReview, turns: Pick<ChatTurn, "role" | "content">[]): { review: SessionReview; changes: EvidenceCheck[] } {
  const changes: EvidenceCheck[] = [];
  const objectives = review.objectives.map((o) => {
    const quotes = o.unaidedQuotes;
    if (!Array.isArray(quotes)) return o; // reviews from before quotes were required
    const backed = new Set(quotes.filter((q) => quoteInLearnerTurns(q, turns)).map(norm)).size;
    const unaided = Math.max(0, o.correctUnaided);
    const keep = Math.min(unaided, backed);
    const transfer = o.transfer && backed > 0;
    if (keep === unaided && transfer === o.transfer) return o;
    changes.push({ id: o.id, claimedUnaided: unaided, backed, transferDropped: o.transfer && !transfer });
    return { ...o, correctUnaided: keep, correctWithHelp: Math.max(0, o.correctWithHelp) + (unaided - keep), transfer };
  });
  return { review: { ...review, objectives }, changes };
}
