import type { ObjectiveProgress } from "./types";

/**
 * Learner memory model. Two separate questions, two separate numbers:
 *
 *  - mastery:  how well the learner *understands* an objective, from the
 *              evidence of what they did (calibrated in `calibrateMastery`).
 *  - recall:   how likely they are to *retrieve* it right now, which decays
 *              with time since the last successful practice.
 *
 * Recall follows the power forgetting curve used by FSRS (the open-source
 * scheduler behind modern Anki), parameterised by a per-objective memory
 * "stability" S (days until recall falls to 90%) and "difficulty" D (1..10).
 * Reviews are scheduled for when predicted recall drops to the target
 * retention, which is where retrieval practice gives the most benefit per
 * minute (the spacing effect + desirable difficulty).
 *
 * Constants are close to FSRS-4.5 defaults, simplified to a 4-grade scale
 * derived from tutoring evidence instead of self-rated flashcards.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DECAY = -0.5;
const FACTOR = 19 / 81; // makes recall(S) = 0.9 exactly
/** Target probability of recall at review time. */
export const TARGET_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 365;

/** 1 = forgot / wrong, 2 = got it with real help, 3 = correct, 4 = fluent and transferred. */
export type Grade = 1 | 2 | 3 | 4;

const INITIAL_STABILITY: Record<Grade, number> = { 1: 0.49, 2: 1.4, 3: 3.7, 4: 13.8 };

export function recallProbability(stabilityDays: number, elapsedDays: number): number {
  if (stabilityDays <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stabilityDays, DECAY);
}

/** Days until recall falls to `retention`. */
export function intervalFor(stabilityDays: number, retention = TARGET_RETENTION): number {
  return (stabilityDays / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
}

/** Map a calibrated assessment to a grade. */
export function gradeFrom(mastery: number, transfer = false): Grade {
  if (mastery >= 0.9 && transfer) return 4;
  if (mastery >= 0.8) return 3;
  if (mastery >= 0.5) return 2;
  return 1;
}

const clampD = (d: number) => Math.min(10, Math.max(1, d));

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

/**
 * Update memory state after an assessment and schedule the next review.
 * `transfer` = the learner applied the idea unaided to a case they hadn't seen.
 */
export function updateMemory(prev: ObjectiveProgress, mastery: number, now = new Date(), transfer = false): ObjectiveProgress {
  const m = Math.max(0, Math.min(1, mastery));
  const grade = gradeFrom(m, transfer);
  const first = !prev.lastReviewed;
  let stability: number;
  let difficulty: number;
  let lapses = prev.lapses ?? 0;

  if (first) {
    stability = INITIAL_STABILITY[grade];
    difficulty = clampD(5 - (grade - 3));
  } else {
    const S = stabilityOf(prev);
    const D = prev.difficulty ?? 5;
    const elapsed = Math.max(0, (now.getTime() - new Date(prev.lastReviewed!).getTime()) / DAY_MS);
    const R = recallProbability(S, elapsed);
    // Difficulty moves with performance and mean-reverts toward the default.
    difficulty = clampD(0.9 * (D - 0.8 * (grade - 3)) + 0.1 * 5);
    if (grade === 1) {
      lapses += 1;
      stability = Math.min(S, 1.9 * Math.pow(difficulty, -0.11) * (Math.pow(S + 1, 0.3) - 1) * Math.exp(2.1 * (1 - R)));
    } else {
      // Successful retrieval grows stability; more so when it was harder
      // (lower R at review time) and the material is easier.
      const bonus = grade === 2 ? 0.3 : grade === 4 ? 1.6 : 1;
      const growth = Math.exp(1.5) * (11 - difficulty) * Math.pow(S, -0.15) * (Math.exp(1.0 * (1 - R)) - 1) * bonus;
      stability = S * (1 + Math.max(growth, grade === 2 ? 0.05 : 0.2));
    }
  }
  stability = Math.max(0.1, stability);
  // Not learned (yet): relearn tomorrow regardless of stability.
  const intervalDays = m <= 0 || grade === 1 ? 1 : Math.min(MAX_INTERVAL_DAYS, Math.max(1, intervalFor(stability)));
  return {
    ...prev,
    mastery: m,
    lastReviewed: now.toISOString(),
    nextReview: m > 0 ? new Date(now.getTime() + intervalDays * DAY_MS).toISOString() : null,
    intervalDays: Math.round(intervalDays * 100) / 100,
    stability: Math.round(stability * 1000) / 1000,
    difficulty: Math.round(difficulty * 1000) / 1000,
    reps: (prev.reps ?? 0) + 1,
    lapses,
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
