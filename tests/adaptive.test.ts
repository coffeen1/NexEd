import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { predictionQuality, wheelSpinning, type LearningEvent } from "../src/engine/events";
import { applyVerification, lessonPlanBrief, type LessonPlan } from "../src/engine/lesson-plan";
import { FSRS6_DEFAULT_WEIGHTS, implicitCredit, nextMemoryState, recallProbability, updateMemory } from "../src/engine/memory-model";
import { applyImplicitCredit, initialProgress } from "../src/engine/scheduler";
import { NexEd } from "../src/engine/service";
import {
  DIMENSIONS,
  EXPLORE,
  MIN_EVIDENCE_PER_LEVEL,
  applyRewards,
  chooseStrategy,
  emptyStrategyState,
  recordChoice,
  ruleStrategy,
  type StrategySignals,
} from "../src/engine/strategy";
import type { Curriculum } from "../src/engine/types";
import { MemoryStorage } from "../src/storage/memory-storage";

const DAY = 86400000;
const signals = (over: Partial<StrategySignals> = {}): StrategySignals => ({ band: "novice", errorRate: null, helpRate: null, wheelSpinning: [], overconfident: false, lastAffect: null, ...over });
/** Deterministic RNG (mulberry32). */
function rng(seed = 1) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("FSRS-6: published defaults, 90% recall at one stability, lapses shrink stability", () => {
  assert.equal(FSRS6_DEFAULT_WEIGHTS.length, 21);
  assert.ok(Math.abs(recallProbability(10, 10) - 0.9) < 1e-9);
  const first = nextMemoryState(null, 3, 0);
  assert.equal(first.stability, FSRS6_DEFAULT_WEIGHTS[2]);
  const grown = nextMemoryState(first, 3, first.stability);
  assert.ok(grown.stability > first.stability * 2, `good review should grow stability a lot: ${grown.stability}`);
  const lapsed = nextMemoryState(grown, 1, grown.stability);
  assert.ok(lapsed.stability < grown.stability);
  assert.ok(lapsed.difficulty > grown.difficulty, "forgetting raises difficulty");
});

test("expertise reversal: rules give novices worked examples and proficient learners attempt-first", () => {
  assert.equal(ruleStrategy(signals({ band: "novice" })).entry, "worked_example");
  assert.equal(ruleStrategy(signals({ band: "developing" })).entry, "faded_example");
  assert.equal(ruleStrategy(signals({ band: "proficient", errorRate: 0.05 })).entry, "attempt_first");
  assert.equal(ruleStrategy(signals({ band: "proficient", errorRate: 0.05 })).challenge, "stretch");
  const struggling = ruleStrategy(signals({ band: "proficient", errorRate: 0.7 }));
  assert.equal(struggling.hints, "early");
  assert.equal(struggling.challenge, "consolidate");
});

test("exploration rate is about EXPLORE, propensities are logged, and wheel-spinning disables experiments", () => {
  const r = rng(7);
  let explored = 0;
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const c = chooseStrategy(emptyStrategyState(), signals(), r);
    if (c.source.entry === "explore") explored++;
    for (const d of Object.keys(DIMENSIONS) as (keyof typeof DIMENSIONS)[]) assert.ok(c.propensity[d] > 0 && c.propensity[d] <= 1);
  }
  // A uniform draw lands on the default 1/3 of the time, so visible exploration ≈ EXPLORE × 2/3.
  const rate = explored / N;
  assert.ok(Math.abs(rate - EXPLORE * (2 / 3)) < 0.02, `explore rate ${rate}`);
  const guarded = chooseStrategy(emptyStrategyState(), signals({ wheelSpinning: ["o1"] }), r);
  assert.equal(guarded.strategy.entry, "worked_example");
  assert.equal(guarded.source.entry, "guardrail");
  assert.equal(guarded.propensity.entry, 1);
});

test("rewards come only from delayed retrieval, and evidence moves the policy toward what works", () => {
  const t0 = new Date("2026-03-01T10:00:00Z");
  let state = emptyStrategyState();
  const choice = chooseStrategy(state, signals({ band: "developing" }), rng(3));
  state = recordChoice(state, "s1", choice, ["o1", "o2"], t0);
  // Same session or too soon: no reward.
  state = applyRewards(state, [{ objectiveId: "o1", correctUnaided: 1, correctWithHelp: 0, incorrect: 0 }], "s1", t0);
  state = applyRewards(state, [{ objectiveId: "o1", correctUnaided: 1, correctWithHelp: 0, incorrect: 0 }], "s2", new Date(t0.getTime() + 2 * 3600000));
  assert.equal(state.rewards, 0);
  // Next day: o1 recalled unaided (success), o2 needed help (failure).
  state = applyRewards(
    state,
    [
      { objectiveId: "o1", correctUnaided: 1, correctWithHelp: 0, incorrect: 0 },
      { objectiveId: "o2", correctUnaided: 0, correctWithHelp: 1, incorrect: 0 },
    ],
    "s3",
    new Date(t0.getTime() + DAY),
  );
  assert.equal(state.rewards, 2);
  assert.equal(state.pending.length, 0);
  const s = state.arms.entry!.developing![choice.strategy.entry];
  assert.deepEqual(s, { a: 1, b: 1 });

  // Simulated evidence: attempt-first works much better for this learner than the rule's faded example.
  const strong = emptyStrategyState();
  strong.arms.entry = { developing: { worked_example: { a: 1, b: 9 }, faded_example: { a: 2, b: 8 }, attempt_first: { a: 9, b: 1 } } };
  const r = rng(11);
  let attemptFirst = 0;
  for (let i = 0; i < 500; i++) if (chooseStrategy(strong, signals({ band: "developing" }), r).strategy.entry === "attempt_first") attemptFirst++;
  assert.ok(attemptFirst / 500 > 0.75, `policy should follow the evidence: ${attemptFirst / 500}`);
  // Not enough evidence: the rule stands.
  const thin = emptyStrategyState();
  thin.arms.entry = { developing: { attempt_first: { a: MIN_EVIDENCE_PER_LEVEL, b: 0 } } };
  assert.equal(chooseStrategy(thin, signals({ band: "developing" }), () => 0.99).strategy.entry, "faded_example");
});

const ev = (objectiveId: string, correct: number, wrong: number, masteryAfter: number, predictedRecall: number | null = null): LearningEvent => ({
  at: "2026-01-01T00:00:00Z", sessionId: "s", sessionKind: "learn", unitId: "u", objectiveId, role: "core",
  correctUnaided: correct, correctWithHelp: 0, incorrect: wrong, hintsUsed: 0, transfer: false, graderConfidence: 0.9,
  judged: masteryAfter, masteryBefore: 0, masteryAfter, predictedRecall, daysSinceLast: null,
});

test("wheel-spinning: 10+ attempts without mastery", () => {
  const log = [ev("o1", 2, 4, 0.4), ev("o1", 1, 4, 0.5), ev("o2", 5, 6, 0.85)];
  assert.deepEqual(wheelSpinning(log, ["o1", "o2", "o3"]), ["o1"]);
});

test("prediction quality reports log loss and a reliability table", () => {
  const q = predictionQuality([ev("a", 1, 0, 0.9, 0.9), ev("b", 0, 1, 0.2, 0.2), ev("c", 1, 0, 0.9, 0.85), ev("d", 0, 1, 0.3, 0.6)]);
  assert.ok(q && q.n === 4 && q.logLoss > 0 && q.logLoss < 0.7);
  assert.equal(q!.bins.reduce((s, b) => s + b.n, 0), 4);
});

test("lesson-plan verification corrects wrong keys and drops flawed problems", () => {
  const p = (answer: string) => ({ problem: "2+2?", steps: ["add"], answer });
  const plan: LessonPlan = { objectives: [{ id: "o1", expectations: ["e"], misconceptions: [], workedExample: p("4"), transferProblems: [p("5"), p("?")] }] };
  const { plan: out, corrected, dropped } = applyVerification(plan, {
    problems: [
      { ref: "o1/worked", independentAnswer: "4", keyIsCorrect: true, correctedSteps: [], correctedAnswer: "" },
      { ref: "o1/transfer-1", independentAnswer: "4", keyIsCorrect: false, correctedSteps: ["2+2=4"], correctedAnswer: "4" },
      { ref: "o1/transfer-2", independentAnswer: "", keyIsCorrect: false, correctedSteps: [], correctedAnswer: "" },
    ],
  });
  assert.equal(corrected, 1);
  assert.equal(dropped, 1);
  assert.equal(out.verified, true);
  assert.deepEqual(out.objectives[0].transferProblems.map((x) => x.answer), ["4"]);
  assert.match(lessonPlanBrief(out, ["o1"]), /Transfer problem 1/);
});

const u = (id: string, prerequisites: string[] = []) => ({ id, title: id, summary: "", objectives: [{ id: `${id}o1`, text: id }], prerequisites, estimatedMinutes: 30, priority: "core" as const, alreadyKnown: false });
const c: Curriculum = { title: "", summary: "", strategy: "", modules: [{ id: "m1", title: "", summary: "", units: [u("a"), u("b", ["a"])] }] };

test("implicit credit: succeeding on a unit gives its prerequisites a partial review, never a full one", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const learned = updateMemory({ mastery: 0, lastReviewed: null, nextReview: null, intervalDays: 1 }, 0.85, t0);
  const later = new Date(t0.getTime() + 3 * DAY);
  const credited = implicitCredit(learned, 0.5, later);
  assert.ok(credited.stability! > learned.stability!, "stability grows");
  const full = updateMemory(learned, 0.85, later);
  assert.ok(credited.stability! < full.stability!, "less than an explicit review");
  assert.equal(credited.mastery, learned.mastery, "mastery is untouched");

  const p = initialProgress(c, t0);
  p.objectives.ao1 = learned;
  p.objectives.bo1 = { ...learned, mastery: 0.85 };
  const review = { summary: "", unitComplete: true, calibration: "", affect: "engaged" as const, strengths: [], misconceptions: [], nextFocus: "",
    objectives: [{ id: "bo1", mastery: 0.85, correctUnaided: 2, correctWithHelp: 0, incorrect: 0, hintsUsed: 0, confidentErrors: 0, transfer: false, graderConfidence: 0.9, evidence: "", firstAttempt: "unaided_correct" as const, unaidedQuotes: [] }] };
  const out = applyImplicitCredit(p, c, "b", review, ["bo1"], later);
  assert.ok(out.objectives.ao1.stability! > learned.stability!);
  // An objective the learner keeps forgetting needs explicit review instead.
  p.objectives.ao1 = { ...learned, lapses: 2 };
  assert.equal(applyImplicitCredit(p, c, "b", review, ["bo1"], later).objectives.ao1.stability, learned.stability);
});

test("sessions carry a strategy and a verified hidden lesson plan; ending one logs events and rewards", async () => {
  const storage = new MemoryStorage();
  const app = new NexEd(storage, new FakeLLM());
  const course = await app.createCourse("l", { topic: "Real estate", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
  await app.buildCurriculum("l", course.id);
  const s = await app.startSession("l", course.id, "m1u1", "learn");
  assert.ok(s.strategy, "strategy chosen");
  assert.equal(s.strategy!.band, "novice");
  const plan = await storage.getDoc<LessonPlan>("l", course.id, "lesson-plans/m1u1");
  assert.equal(plan?.verified, true);
  for await (const _ of app.tutorReply("l", course.id, s.id, null)) void _;
  for await (const _ of app.tutorReply("l", course.id, s.id, "120 minus 45 is 75")) void _;
  await app.endSession("l", course.id, s.id);
  const events = await storage.getDoc<LearningEvent[]>("l", course.id, "events");
  assert.equal(events?.length, 2);
  assert.equal(events![0].strategy?.band, "novice");
  const model = await app.learnerModel("l", course.id);
  assert.equal(model.events, 2);
  assert.equal(model.pendingRewards, 1, "taught objectives wait for a delayed test");
  const journal = await storage.getJournal("l", course.id);
  assert.match(journal, /Teaching strategy: entry/);
});
