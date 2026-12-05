import type { EventLog } from "./events";
import { attemptsOf, recentBehaviour } from "./events";
import type { Level } from "./types";

/**
 * Teaching-strategy policy: how NexEd adapts *how* it teaches to each learner,
 * and learns from what works for them.
 *
 * The tutor protocol (prompts.ts) holds the invariants that are never traded
 * away: no answers before attempts, minimal hints, unaided transfer checks.
 * Inside those, this module picks a few high-level teaching parameters per
 * session; the LLM writes the actual replies (cf. Bridge, Wang et al. 2024:
 * conditioning an LLM on an expert's decision beats letting it improvise).
 *
 * How it decides (see docs/LEARNING-SCIENCE.md, "Adaptive teaching"):
 *  1. A rule-based default from the evidence: heavy guidance for novices,
 *     less for learners who already know the area (expertise reversal,
 *     Tetzlaff et al. 2025, d = 0.51 / -0.43); more help and smaller steps
 *     when struggling or wheel-spinning (Beck & Gong 2013).
 *  2. Once a level has enough evidence *for this learner*, Thompson sampling
 *     over Beta posteriors replaces the rule for that dimension.
 *  3. With probability EXPLORE another reasonable level is tried, so the
 *     policy can learn; the probability of every choice is logged, which is
 *     what offline policy evaluation needs later. No exploration while the
 *     learner is wheel-spinning (guardrail).
 *  4. The reward is *delayed, unaided* success: the next time an objective
 *     taught under the strategy is retrieved (warm-up, review, practice), at
 *     least MIN_REWARD_DELAY_HOURS later. In-session correctness is never the
 *     reward: help inflates it (Bastani et al. 2025; Koedinger & Aleven 2007).
 *
 * Evidence is keyed by prior-knowledge band, because the best strategy for a
 * learner depends on what they already know, not on a fixed "learning style"
 * (Pashler et al. 2008 found no evidence for style matching).
 */

export const DIMENSIONS = {
  /** How a new idea is introduced. */
  entry: ["worked_example", "faded_example", "attempt_first"],
  /** When hints start. */
  hints: ["early", "standard"],
  /** Problem difficulty relative to current skill. */
  challenge: ["consolidate", "stretch"],
  /** Who does the explaining. */
  talk: ["socratic", "explain_then_check"],
} as const;

export type Dimension = keyof typeof DIMENSIONS;
export type Strategy = { [D in Dimension]: (typeof DIMENSIONS)[D][number] };
export type Band = "novice" | "developing" | "proficient";

export type StrategyChoice = {
  strategy: Strategy;
  band: Band;
  /** Probability the chosen level was picked, per dimension (for offline evaluation). */
  propensity: { [D in Dimension]: number };
  /** How each dimension was decided. */
  source: { [D in Dimension]: "rule" | "thompson" | "explore" | "guardrail" };
  /** Signals the decision used, kept for auditing. */
  signals: StrategySignals;
};

export type StrategySignals = {
  band: Band;
  errorRate: number | null;
  helpRate: number | null;
  wheelSpinning: string[];
  overconfident: boolean;
  lastAffect: Affect | null;
};

export const AFFECTS = ["engaged", "confused_resolved", "confused_unresolved", "frustrated", "bored", "answer_seeking"] as const;
export type Affect = (typeof AFFECTS)[number];

/** Share of sessions in which a non-default level is tried. */
export const EXPLORE = 0.15;
/** Evidence (rewarded objectives) a level needs, per band, before Thompson sampling takes over a dimension. */
export const MIN_EVIDENCE_PER_LEVEL = 4;
/** A retrieval counts as delayed only this long after the teaching session. */
export const MIN_REWARD_DELAY_HOURS = 20;
const PENDING_TTL_DAYS = 60;

type Beta = { a: number; b: number };
/** Per-dimension, per-band, per-level outcome counts. */
type ArmStats = { [D in Dimension]?: { [B in Band]?: { [level: string]: Beta } } };

export type PendingReward = {
  sessionId: string;
  at: string;
  choice: Pick<StrategyChoice, "strategy" | "band">;
  /** Objectives taught under this strategy whose delayed outcome hasn't been seen yet. */
  objectiveIds: string[];
};

/** The course's `strategy` doc. */
export type StrategyState = {
  arms: ArmStats;
  pending: PendingReward[];
  /** Totals for the dashboard / profile. */
  rewards: number;
  /** The learner's dominant state in their last reviewed session. */
  lastAffect?: Affect | null;
};

export const emptyStrategyState = (): StrategyState => ({ arms: {}, pending: [], rewards: 0 });

/** Prior pseudo-counts per level: weak, so a learner's own evidence dominates quickly. Replace with a population posterior when one exists. */
export const DEFAULT_PRIOR: Beta = { a: 2, b: 2 };

export function bandFor(meanMastery: number | null, selfReported: Level): Band {
  if (meanMastery !== null && meanMastery > 0) return meanMastery >= 0.7 ? "proficient" : meanMastery >= 0.3 ? "developing" : "novice";
  // No evidence on these objectives yet: fall back to the learner's own level.
  return selfReported === "none" || selfReported === "beginner" ? "novice" : selfReported === "intermediate" ? "developing" : "proficient";
}

/** The evidence-based default for these signals. */
export function ruleStrategy(s: StrategySignals): Strategy {
  const struggling = s.wheelSpinning.length > 0 || (s.errorRate ?? 0) > 0.4 || s.lastAffect === "frustrated" || s.lastAffect === "confused_unresolved";
  const fluent = (s.errorRate ?? 1) < 0.15 && s.band !== "novice";
  return {
    entry: s.wheelSpinning.length ? "worked_example" : s.band === "novice" ? "worked_example" : s.band === "developing" ? "faded_example" : "attempt_first",
    hints: struggling ? "early" : "standard",
    challenge: struggling ? "consolidate" : fluent || s.lastAffect === "bored" ? "stretch" : "consolidate",
    // New material is learned best from explanation first; learner-led explaining suits those who already have a footing.
    talk: s.band === "proficient" && !struggling ? "socratic" : "explain_then_check",
  };
}

/** Standard gamma/beta sampling (Marsaglia-Tsang), with an injectable RNG for tests. */
function sampleGamma(k: number, rng: () => number): number {
  if (k < 1) return sampleGamma(k + 1, rng) * Math.pow(rng(), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      // Box-Muller normal
      x = Math.sqrt(-2 * Math.log(Math.max(1e-12, rng()))) * Math.cos(2 * Math.PI * rng());
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
export function sampleBeta(a: number, b: number, rng: () => number = Math.random): number {
  const x = sampleGamma(a, rng);
  return x / (x + sampleGamma(b, rng));
}

function evidence(state: StrategyState, dim: Dimension, band: Band, level: string, prior: Beta) {
  const s = state.arms[dim]?.[band]?.[level];
  return { a: prior.a + (s?.a ?? 0), b: prior.b + (s?.b ?? 0), n: (s?.a ?? 0) + (s?.b ?? 0) };
}

/** Choose the session's strategy. Pure given `rng`. */
export function chooseStrategy(state: StrategyState, signals: StrategySignals, rng: () => number = Math.random, prior: Beta = DEFAULT_PRIOR): StrategyChoice {
  const rule = ruleStrategy(signals);
  const strategy = { ...rule } as Strategy;
  const propensity = {} as StrategyChoice["propensity"];
  const source = {} as StrategyChoice["source"];
  const guard = signals.wheelSpinning.length > 0;
  for (const dim of Object.keys(DIMENSIONS) as Dimension[]) {
    const levels = DIMENSIONS[dim] as readonly string[];
    const k = levels.length;
    let base: string = rule[dim];
    let how: StrategyChoice["source"][Dimension] = "rule";
    if (guard) {
      // Struggling learners get the evidence-based default, not experiments.
      (strategy as Record<string, string>)[dim] = base;
      propensity[dim] = 1;
      source[dim] = "guardrail";
      continue;
    }
    const stats = levels.map((l) => evidence(state, dim, signals.band, l, prior));
    if (stats.every((s) => s.n >= MIN_EVIDENCE_PER_LEVEL)) {
      let best = -1;
      levels.forEach((l, i) => {
        const draw = sampleBeta(stats[i].a, stats[i].b, rng);
        if (draw > best) {
          best = draw;
          base = l;
        }
      });
      how = "thompson";
    }
    // ε-exploration on top: uniform over all levels.
    let chosen = base;
    if (rng() < EXPLORE) {
      chosen = levels[Math.min(k - 1, Math.floor(rng() * k))];
      if (chosen !== base) how = "explore";
    }
    (strategy as Record<string, string>)[dim] = chosen;
    // P(chosen | base) under the ε layer. For Thompson-chosen bases this is
    // conditional on the draw; good enough for logging, flagged by `source`.
    propensity[dim] = Math.round(((chosen === base ? 1 - EXPLORE : 0) + EXPLORE / k) * 1000) / 1000;
    source[dim] = how;
  }
  return { strategy, band: signals.band, propensity, source, signals };
}

/** Remember which objectives were taught under this strategy, so their later retrieval can reward it. */
export function recordChoice(state: StrategyState, sessionId: string, choice: StrategyChoice, objectiveIds: string[], now = new Date()): StrategyState {
  if (!objectiveIds.length) return state;
  const next = structuredClone(state);
  next.pending = next.pending.filter((p) => p.sessionId !== sessionId);
  next.pending.push({ sessionId, at: now.toISOString(), choice: { strategy: choice.strategy, band: choice.band }, objectiveIds: [...objectiveIds] });
  return next;
}

export type Outcome = { objectiveId: string; correctUnaided: number; correctWithHelp: number; incorrect: number };

/** Delayed, unaided success: answered unaided and never wrong. Help counts as not yet retrievable. */
export const succeeded = (o: Outcome) => o.correctUnaided > 0 && o.incorrect === 0 && o.correctWithHelp === 0;

/**
 * Credit strategies whose objectives were just retrieved (in a later session)
 * with the outcome. Each pending objective is rewarded once, then dropped.
 */
export function applyRewards(state: StrategyState, outcomes: Outcome[], sessionId: string, now = new Date()): StrategyState {
  const next = structuredClone(state);
  const byId = new Map(outcomes.filter((o) => attemptsOf(o) > 0).map((o) => [o.objectiveId, o]));
  const cutoff = now.getTime() - PENDING_TTL_DAYS * 86400000;
  for (const p of next.pending) {
    if (p.sessionId === sessionId) continue;
    if (now.getTime() - new Date(p.at).getTime() < MIN_REWARD_DELAY_HOURS * 3600000) continue;
    p.objectiveIds = p.objectiveIds.filter((id) => {
      const o = byId.get(id);
      if (!o) return true;
      const r = succeeded(o) ? 1 : 0;
      for (const dim of Object.keys(DIMENSIONS) as Dimension[]) {
        const level = p.choice.strategy[dim];
        const byBand = (next.arms[dim] ??= {});
        const byLevel = (byBand[p.choice.band] ??= {});
        const s = (byLevel[level] ??= { a: 0, b: 0 });
        s.a += r;
        s.b += 1 - r;
      }
      next.rewards += 1;
      return false;
    });
  }
  next.pending = next.pending.filter((p) => p.objectiveIds.length > 0 && new Date(p.at).getTime() >= cutoff);
  return next;
}

/** Signals for a session, from the event log and recent session reviews. */
export function strategySignals(args: {
  log: EventLog;
  objectiveIds: string[];
  meanMastery: number | null;
  selfReported: Level;
  wheelSpinning: string[];
  lastAffect: Affect | null;
}): StrategySignals {
  const b = recentBehaviour(args.log);
  const rated = args.log.slice(-40);
  const confidentErrors = rated.reduce((s, e) => s + (e.confidentErrors ?? 0), 0);
  return {
    band: bandFor(args.meanMastery, args.selfReported),
    errorRate: b.errorRate === null ? null : Math.round(b.errorRate * 100) / 100,
    helpRate: b.helpRate === null ? null : Math.round(b.helpRate * 100) / 100,
    wheelSpinning: args.wheelSpinning,
    overconfident: confidentErrors >= 2,
    lastAffect: args.lastAffect,
  };
}

const ENTRY_TEXT: Record<Strategy["entry"], string> = {
  worked_example: "Introduce each new idea with a fully worked example (every step and its reason), then a faded example, then a problem they solve alone.",
  faded_example: "Introduce each new idea with a partly worked example: show the first steps with reasons and have the learner finish it, then a problem they solve alone.",
  attempt_first:
    "This learner already knows the basics: for an idea that extends what they know, you may open with a problem they try first (productive struggle), then consolidate by contrasting their attempt with the canonical method and explaining it fully. For a genuinely new idea, explain first. Fall back to a worked example if two attempts fail.",
};
const HINT_TEXT: Record<Strategy["hints"], string> = {
  early: "Offer the first, smallest hint after one failed attempt, and keep steps small.",
  standard: "Wait for a genuine attempt before hinting; escalate hints one level at a time; full answer only after two attempts.",
};
const CHALLENGE_TEXT: Record<Strategy["challenge"], string> = {
  consolidate: "Pitch problems so the learner succeeds about 80-85% of the time: vary surface details, keep the structure familiar.",
  stretch: "Pitch problems slightly beyond comfort (about 70% success): new contexts, combined ideas, edge cases.",
};
const TALK_TEXT: Record<Strategy["talk"], string> = {
  socratic: "This learner already has a footing here: explain new ideas fully but briskly, then have them explain steps and principles in their own words.",
  explain_then_check: "Explain each new idea fully and clearly (why it works, a worked example, how it connects), then check it with one question that makes them use it.",
};

/** The block the tutor reads. */
export function strategyBrief(choice: StrategyChoice, evidenceLines: string[] = []): string {
  const s = choice.strategy;
  const flags = [
    choice.signals.wheelSpinning.length
      ? `Struggle alert: objectives ${choice.signals.wheelSpinning.join(", ")} have had many attempts without mastery. Step back to the prerequisite idea underneath, try a different representation (diagram, table, concrete numbers), and use smaller steps. Don't repeat the explanation that didn't work.`
      : null,
    choice.signals.overconfident ? "Calibration: this learner is often sure and wrong. Ask for a confidence rating (sure / think so / guessing) on every check, and point out mismatches." : null,
    choice.signals.lastAffect === "bored" ? "Last session the learner seemed bored: move faster, offer a choice of problem, raise the challenge." : null,
    choice.signals.lastAffect === "frustrated" ? "Last session the learner got frustrated: acknowledge difficulty, shrink steps, make the first problem a quick win." : null,
    choice.signals.lastAffect === "answer_seeking" ? "Last session the learner kept asking for answers: keep the hint ladder firm, explain briefly why working it out is what makes it stick." : null,
  ].filter(Boolean);
  return [
    `Prior knowledge here: ${choice.band}.`,
    `- Introducing ideas: ${ENTRY_TEXT[s.entry]}`,
    `- Hints: ${HINT_TEXT[s.hints]}`,
    `- Challenge: ${CHALLENGE_TEXT[s.challenge]}`,
    `- Explaining: ${TALK_TEXT[s.talk]}`,
    ...flags.map((f) => `- ${f}`),
    ...(evidenceLines.length ? ["What has worked for this learner (later unaided recall):", ...evidenceLines.map((l) => `  - ${l}`)] : []),
    "These settings adjust the protocol; they never override it (explain new ideas before testing them, no answers to practice problems before an attempt, unaided transfer checks).",
  ].join("\n");
}

const LABEL: Record<string, string> = {
  worked_example: "worked example first",
  faded_example: "faded example first",
  attempt_first: "attempt first",
  early: "early hints",
  standard: "standard hints",
  consolidate: "consolidating problems",
  stretch: "stretch problems",
  socratic: "learner explains",
  explain_then_check: "explain then check",
};

/** Human-readable evidence: "attempt first: 7/9 recalled later (proficient)". */
export function evidenceSummary(state: StrategyState, minN = 3): string[] {
  const out: string[] = [];
  for (const dim of Object.keys(DIMENSIONS) as Dimension[]) {
    for (const [band, levels] of Object.entries(state.arms[dim] ?? {})) {
      for (const [level, s] of Object.entries(levels ?? {})) {
        const n = s.a + s.b;
        if (n >= minN) out.push(`${LABEL[level] ?? level}: ${s.a}/${n} recalled later (${band})`);
      }
    }
  }
  return out;
}
