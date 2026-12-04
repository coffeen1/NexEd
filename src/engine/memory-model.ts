import type { ObjectiveProgress } from "./types";

/**
 * Learner memory model. Two separate questions, two separate numbers:
 *
 *  - mastery:  how well the learner *understands* an objective, from the
 *              evidence of what they did (calibrated in `calibrateMastery`).
 *  - recall:   how likely they are to *retrieve* it right now, which decays
 *              with time since the last successful practice.
 *
 * Recall follows FSRS-6, the open-source scheduler behind modern Anki and the
 * best-scoring model on the open srs-benchmark (~10k users, 350M reviews).
 * Each objective has a memory "stability" S (days until recall falls to 90%)
 * and a "difficulty" D (1..10). Reviews are scheduled for when predicted recall
 * drops to the target retention, where retrieval practice gives the most
 * benefit per minute (spacing effect + desirable difficulty).
 *
 * Weights are the published FSRS-6 defaults. They can be fitted per learner
 * from the learning event log (events.ts) once enough reviews exist; every
 * function takes an optional weight vector for that.
 * Source: github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Target probability of recall at review time. */
export const TARGET_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 365;

/** FSRS-6 default parameters w0..w20. */
export const FSRS6_DEFAULT_WEIGHTS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729,
  0.5425, 0.0912, 0.0658, 0.1542,
] as const;
export type FsrsWeights = readonly number[];

/** 1 = forgot / wrong, 2 = got it with real help, 3 = correct, 4 = fluent and transferred. */
export type Grade = 1 | 2 | 3 | 4;

const decayOf = (w: FsrsWeights) => w[20];
const factorOf = (w: FsrsWeights) => Math.pow(0.9, -1 / decayOf(w)) - 1;

/** FSRS-6 power forgetting curve: R(t) = (1 + f·t/S)^-decay, with R(S) = 0.9 exactly. */
export function recallProbability(stabilityDays: number, elapsedDays: number, w: FsrsWeights = FSRS6_DEFAULT_WEIGHTS): number {
  if (stabilityDays <= 0) return 0;
  return Math.pow(1 + (factorOf(w) * Math.max(0, elapsedDays)) / stabilityDays, -decayOf(w));
}

/** Days until recall falls to `retention`. */
export function intervalFor(stabilityDays: number, retention = TARGET_RETENTION, w: FsrsWeights = FSRS6_DEFAULT_WEIGHTS): number {
  return (stabilityDays / factorOf(w)) * (Math.pow(retention, -1 / decayOf(w)) - 1);
}

/**
 * FSRS grade from the first attempt of a review session: needed help or got it
 * wrong = Again (a lapse); unaided but with later errors = Hard; unaided =
 * Good; unaided with clean transfer = Easy. Null when there was no attempt.
 */
export function recallGradeFrom(first: "unaided_correct" | "correct_with_help" | "incorrect" | "none" | undefined, laterErrors: boolean, transfer: boolean): Grade | null {
  if (!first || first === "none") return null;
  if (first !== "unaided_correct") return 1;
  if (laterErrors) return 2;
  return transfer ? 4 : 3;
}

/** Map a calibrated assessment to a grade. */
export function gradeFrom(mastery: number, transfer = false): Grade {
  if (mastery >= 0.9 && transfer) return 4;
  if (mastery >= 0.8) return 3;
  if (mastery >= 0.5) return 2;
  return 1;
}

const clampD = (d: number) => Math.min(10, Math.max(1, d));
const initialDifficulty = (g: Grade, w: FsrsWeights) => w[4] - Math.exp(w[5] * (g - 1)) + 1;

/** Older progress files only had intervalDays; treat that as the stability estimate. */
export function stabilityOf(p: ObjectiveProgress): number {
  return p.stability ?? Math.max(0.5, p.intervalDays || 1);
}

/** Current probability of recall for an objective (0 if never learned). */
export function currentRecall(p: ObjectiveProgress | undefined, now = new Date()): number {
  if (!p || !p.lastReviewed || p.mastery <= 0) return 0;
  const elapsed = (now.getTime() - new Date(p.lastReviewed).getTime()) / DAY_MS;
  return recallProbability(stabilityOf(p), elapsed);
}

/** FSRS-6 memory-state transition for one review. Pure; exported for tests and fitting. */
export function nextMemoryState(
  prev: { stability: number; difficulty: number } | null,
  grade: Grade,
  elapsedDays: number,
  w: FsrsWeights = FSRS6_DEFAULT_WEIGHTS,
): { stability: number; difficulty: number } {
  if (!prev) return { stability: w[grade - 1], difficulty: clampD(initialDifficulty(grade, w)) };
  const { stability: S, difficulty: D } = prev;
  // Difficulty: linear damping toward 10, then mean reversion toward D0(Easy).
  const damped = D - w[6] * (grade - 3) * ((10 - D) / 9);
  const difficulty = clampD(w[7] * initialDifficulty(4, w) + (1 - w[7]) * damped);
  let stability: number;
  if (elapsedDays < 1) {
    // Same-day review: short-term stability change.
    const sinc = Math.exp(w[17] * (grade - 3 + w[18])) * Math.pow(S, -w[19]);
    stability = S * (grade >= 3 ? Math.max(1, sinc) : sinc);
  } else {
    const R = recallProbability(S, elapsedDays, w);
    if (grade === 1) {
      const lapse = w[11] * Math.pow(difficulty, -w[12]) * (Math.pow(S + 1, w[13]) - 1) * Math.exp(w[14] * (1 - R));
      stability = Math.min(S, lapse);
    } else {
      // Successful retrieval grows stability; more when it was harder (lower R)
      // and the material easier for this learner.
      const hard = grade === 2 ? w[15] : 1;
      const easy = grade === 4 ? w[16] : 1;
      stability = S * (1 + Math.exp(w[8]) * (11 - difficulty) * Math.pow(S, -w[9]) * (Math.exp(w[10] * (1 - R)) - 1) * hard * easy);
    }
  }
  return { stability: Math.max(0.1, stability), difficulty };
}

/**
 * Update memory state after an assessment and schedule the next review.
 * `transfer` = the learner applied the idea unaided to a case they hadn't seen.
 */
export function updateMemory(prev: ObjectiveProgress, mastery: number, now = new Date(), transfer = false, recallGrade: Grade | null = null): ObjectiveProgress {
  const m = Math.max(0, Math.min(1, mastery));
  // FSRS models one outcome per review: did the learner recall it on the first
  // try? For a review of something already learned, use that outcome when the
  // reviewer reports it; mastery is a cumulative belief, and feeding it back as
  // the grade would make the memory model echo the mastery model. The very
  // first assessment (initial learning) has no recall to grade, so its grade
  // comes from how well it was learned.
  const grade = prev.lastReviewed && recallGrade ? recallGrade : gradeFrom(m, transfer);
  const elapsed = prev.lastReviewed ? Math.max(0, (now.getTime() - new Date(prev.lastReviewed).getTime()) / DAY_MS) : 0;
  const state = nextMemoryState(prev.lastReviewed ? { stability: stabilityOf(prev), difficulty: prev.difficulty ?? 5 } : null, grade, elapsed);
  const lapses = (prev.lapses ?? 0) + (prev.lastReviewed && grade === 1 ? 1 : 0);
  // Not learned (yet): relearn tomorrow regardless of stability.
  const intervalDays = m <= 0 || grade === 1 ? 1 : Math.min(MAX_INTERVAL_DAYS, Math.max(1, intervalFor(state.stability)));
  return {
    ...prev,
    mastery: m,
    lastReviewed: now.toISOString(),
    nextReview: m > 0 ? new Date(now.getTime() + intervalDays * DAY_MS).toISOString() : null,
    intervalDays: Math.round(intervalDays * 100) / 100,
    stability: Math.round(state.stability * 1000) / 1000,
    difficulty: Math.round(state.difficulty * 1000) / 1000,
    reps: (prev.reps ?? 0) + 1,
    lapses,
  };
}

/**
 * Implicit review credit (after Math Academy's "fractional implicit
 * repetition"): successfully using an advanced objective also exercises the
 * prerequisite it builds on. Gives a partial "correct" review, scaled by
 * `weight` (0..1), without changing mastery. FSRS growth already shrinks when
 * recall is still high, so early credit is naturally discounted.
 */
export function implicitCredit(prev: ObjectiveProgress, weight: number, now = new Date()): ObjectiveProgress {
  if (!prev.lastReviewed || prev.mastery <= 0) return prev;
  const S = stabilityOf(prev);
  const elapsed = Math.max(0, (now.getTime() - new Date(prev.lastReviewed).getTime()) / DAY_MS);
  if (elapsed < 1) return prev;
  const full = nextMemoryState({ stability: S, difficulty: prev.difficulty ?? 5 }, 3, elapsed);
  const w = Math.max(0, Math.min(1, weight));
  // Blend the stability gain, then re-anchor at the recall the learner has now,
  // so the credit never pretends the objective was fully reviewed.
  const target = S + w * (full.stability - S);
  const R = recallProbability(S, elapsed);
  // Find the elapsed time t' at which `target` gives the same current recall R,
  // and move lastReviewed so that (now - lastReviewed) = t'.
  const f = factorOf(FSRS6_DEFAULT_WEIGHTS);
  const tPrime = (target / f) * (Math.pow(R, -1 / decayOf(FSRS6_DEFAULT_WEIGHTS)) - 1);
  const lastReviewed = new Date(now.getTime() - tPrime * DAY_MS);
  const nextReview = new Date(lastReviewed.getTime() + Math.min(MAX_INTERVAL_DAYS, intervalFor(target)) * DAY_MS);
  return {
    ...prev,
    stability: Math.round(target * 1000) / 1000,
    lastReviewed: lastReviewed.toISOString(),
    nextReview: nextReview.toISOString(),
    intervalDays: Math.round(intervalFor(target) * 100) / 100,
  };
}

// ---------- Calibrated assessment ----------

export type AttemptEvidence = {
  /** Questions on this objective the learner answered correctly without help. */
  correctUnaided: number;
  /** Answered correctly only after hints or partial explanation. */
  correctWithHelp: number;
  /** Answered wrongly, or gave up. */
  incorrect: number;
  /** Applied it correctly and unaided to a new case or problem. */
  transfer: boolean;
};

/** Mastery thresholds the evidence must clear. */
export const NEEDS_UNAIDED_FOR = 0.8;
export const NEEDS_TRANSFER_FOR = 0.9;

/**
 * Turn a reviewer's judgement plus counted evidence into a calibrated mastery.
 * LLM judges are systematically generous; this keeps the number honest:
 *  - no attempts at all (the learner was only told): no change, or at most 0.3 if new
 *  - fewer than two unaided correct answers: below "held" (0.8), so the unit is not passed
 *  - no transfer: below 0.9
 *  - otherwise a Beta-Bernoulli estimate from the attempts, blended with the
 *    judge's score and with prior mastery so one lucky answer doesn't max out
 *    and one slip doesn't erase a strong history.
 */
export function calibrateMastery(judged: number, ev: AttemptEvidence, prior: number | null = null): number {
  const attempts = ev.correctUnaided + ev.correctWithHelp + ev.incorrect;
  const j = Math.max(0, Math.min(1, judged));
  // Only told, never asked: nothing new is known, so keep what we had.
  if (attempts === 0) return prior ?? Math.min(j, 0.3);
  // First assessment: uniform Beta(1,1) prior. Later: 2 pseudo-attempts at prior mastery.
  const a0 = prior === null ? 1 : 2 * prior;
  const b0 = prior === null ? 1 : 2 * (1 - prior);
  const a = a0 + ev.correctUnaided + 0.5 * ev.correctWithHelp + (ev.transfer ? 1 : 0);
  const b = b0 + ev.incorrect + 0.5 * ev.correctWithHelp;
  const posterior = a / (a + b);
  // The more attempts we counted, the more the counts outweigh the judge's impression.
  const w = attempts / (attempts + 2);
  let m = w * posterior + (1 - w) * j;
  // Held needs at least two clean, unaided successes: one can be luck.
  if (ev.correctUnaided < 2) m = Math.min(m, NEEDS_UNAIDED_FOR - 0.05);
  if (!ev.transfer) m = Math.min(m, NEEDS_TRANSFER_FOR - 0.02);
  return Math.round(Math.max(0, Math.min(1, m)) * 100) / 100;
}
