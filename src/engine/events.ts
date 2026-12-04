import type { SessionKind } from "./types";
import type { StrategyChoice } from "./strategy";

/**
 * Attempt-level learning event log: one row per objective assessed in a
 * session, appended to the course's `events` doc and never rewritten.
 *
 * Session aggregates can't be replayed; this log can. It is the training data
 * for everything that learns from the learner: fitting FSRS weights per
 * learner, a knowledge-tracing model (BKT / logistic), the teaching-strategy
 * policy's rewards, and offline evaluation of the learner model. Each row
 * records what the model *predicted* before the assessment, so prediction
 * quality (log loss, calibration) can be measured honestly later.
 */
export type LearningEvent = {
  at: string;
  sessionId: string;
  sessionKind: SessionKind;
  unitId: string;
  objectiveId: string;
  /** "core" = taught/assessed objective in scope; "warmup" = retrieved earlier material. */
  role: "core" | "warmup";
  correctUnaided: number;
  correctWithHelp: number;
  incorrect: number;
  hintsUsed: number;
  /** Wrong answers the learner had said they were sure of (overconfidence). */
  confidentErrors?: number;
  transfer: boolean;
  /** Outcome of the first attempt in the session: the recall outcome FSRS models. */
  firstAttempt?: "unaided_correct" | "correct_with_help" | "incorrect" | "none";
  /** Reviewer's own 0..1 confidence in these labels (LLM grading is noisy). */
  graderConfidence: number;
  /** The reviewer's raw judgement, before calibration. */
  judged: number;
  masteryBefore: number;
  masteryAfter: number;
  /** Predicted probability of recall at the start of the session (FSRS), null if never learned. */
  predictedRecall: number | null;
  /** Days since this objective was last assessed, null if first time. */
  daysSinceLast: number | null;
  /** Teaching strategy in force for the session (see strategy.ts), with the probability it was chosen. */
  strategy?: StrategyChoice;
};

export type EventLog = LearningEvent[];

/** Wheel-spinning (Beck & Gong 2013): many attempts without reaching mastery. */
export const WHEEL_SPIN_ATTEMPTS = 10;

export function attemptsOf(e: Pick<LearningEvent, "correctUnaided" | "correctWithHelp" | "incorrect">) {
  return e.correctUnaided + e.correctWithHelp + e.incorrect;
}

/** Objectives with ≥ WHEEL_SPIN_ATTEMPTS attempts logged whose latest mastery is still below `held`. */
export function wheelSpinning(log: EventLog, objectiveIds: string[], held = 0.8): string[] {
  const out: string[] = [];
  for (const id of objectiveIds) {
    const rows = log.filter((e) => e.objectiveId === id);
    if (!rows.length) continue;
    const attempts = rows.reduce((s, e) => s + attemptsOf(e), 0);
    if (attempts >= WHEEL_SPIN_ATTEMPTS && rows[rows.length - 1].masteryAfter < held) out.push(id);
  }
  return out;
}

/** Recent behaviour across the course: share of attempts wrong, and hints per attempt, over the last `n` events. */
export function recentBehaviour(log: EventLog, n = 20) {
  const rows = log.slice(-n);
  const attempts = rows.reduce((s, e) => s + attemptsOf(e), 0);
  const wrong = rows.reduce((s, e) => s + e.incorrect, 0);
  const helped = rows.reduce((s, e) => s + e.correctWithHelp, 0);
  const hints = rows.reduce((s, e) => s + (e.hintsUsed ?? 0), 0);
  return {
    attempts,
    errorRate: attempts ? wrong / attempts : null,
    helpRate: attempts ? (wrong + helped) / attempts : null,
    hintsPerAttempt: attempts ? hints / attempts : null,
  };
}

/**
 * How well the learner model predicted later unaided success: log loss and a
 * 5-bin reliability table, over events that had a prediction. Outcome = any
 * unaided correct answer with no wrong ones. Use it to compare model versions
 * on the same log (Pelánek 2015: report log loss/RMSE with a reliability plot,
 * never AUC alone).
 */
export function predictionQuality(log: EventLog) {
  const rows = log
    .filter((e) => e.predictedRecall !== null && attemptsOf(e) > 0)
    // The outcome is the first attempt (what recall predicts); older rows fall back to the session counts.
    .map((e) => ({ p: Math.min(0.99, Math.max(0.01, e.predictedRecall!)), y: (e.firstAttempt ? e.firstAttempt === "unaided_correct" : e.correctUnaided > 0 && e.incorrect === 0) ? 1 : 0 }))
  if (!rows.length) return null;
  const logLoss = -rows.reduce((s, r) => s + (r.y ? Math.log(r.p) : Math.log(1 - r.p)), 0) / rows.length;
  const rmse = Math.sqrt(rows.reduce((s, r) => s + (r.p - r.y) ** 2, 0) / rows.length);
  const base = rows.reduce((s, r) => s + r.y, 0) / rows.length;
  const binOf = (p: number) => Math.min(4, Math.floor(p * 5));
  const bins = [0, 1, 2, 3, 4].map((i) => {
    const inBin = rows.filter((r) => binOf(r.p) === i);
    return {
      range: `${(i / 5).toFixed(1)}-${((i + 1) / 5).toFixed(1)}`,
      n: inBin.length,
      predicted: inBin.length ? round(inBin.reduce((s, r) => s + r.p, 0) / inBin.length) : null,
      observed: inBin.length ? round(inBin.reduce((s, r) => s + r.y, 0) / inBin.length) : null,
    };
  });
  return { n: rows.length, logLoss: round(logLoss), rmse: round(rmse), baseRate: round(base), bins };
}

const round = (x: number) => Math.round(x * 1000) / 1000;
