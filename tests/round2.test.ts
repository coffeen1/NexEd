import assert from "node:assert/strict";
import { test } from "node:test";
import type { LearningEvent } from "../src/engine/events";
import { daysSinceLastSession, learnerHistory, sessionDomains } from "../src/engine/learner-history";
import { DOMAIN_MOVES, tutorContext } from "../src/engine/prompts";
import { cueProblems, finalizeItems, gateItems, hardProblems, seededRng, shuffleItem } from "../src/engine/quiz-quality";
import { initialProgress } from "../src/engine/scheduler";
import type { Curriculum, Session, Unit } from "../src/engine/types";
import { repairCurriculum } from "../src/engine/validate";

const DAY = 86_400_000;
const u = (id: string, over: Partial<Unit> = {}): Unit => ({ id, title: id, summary: "", objectives: [{ id: `${id}o1`, text: `obj ${id}` }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false, ...over });
const curriculum = (units: Unit[]): Curriculum => ({ title: "T", summary: "", strategy: "", modules: [{ id: "m1", title: "M", summary: "", units }] });
const item = (id: string, options: string[], correctIndex = 0) => ({ id, prompt: `Q ${id}`, options, correctIndex });

test("quiz items: hard problems, length cue and position shuffle", () => {
  assert.deepEqual(hardProblems(item("a", ["x", "All of the above"])), ["all/none-of-the-above option"]);
  assert.ok(hardProblems(item("a", ["x", "y"], 5)).includes("answer key out of range"));
  assert.ok(hardProblems(item("a", ["Same", "same"])).includes("duplicate options"));
  assert.deepEqual(cueProblems(item("a", ["A much longer, carefully qualified answer", "short", "brief"])), ["answer is the uniquely longest option"]);
  assert.deepEqual(cueProblems(item("a", ["about equal one", "about equal two", "about equal 3"])), []);

  // Shuffling keeps the key on the same text and spreads positions.
  const rng = seededRng("seed");
  const positions = new Set<number>();
  for (let i = 0; i < 40; i++) {
    const q = shuffleItem(item(`q${i}`, ["key", "b", "c", "d"]), rng);
    assert.equal(q.options[q.correctIndex], "key");
    positions.add(q.correctIndex);
  }
  assert.equal(positions.size, 4);
});

test("quiz gate drops wrong-key and ambiguous items, cue items only while enough remain", () => {
  const items = [item("q1", ["aa", "bb", "cc"]), item("q2", ["aa", "bb", "cc"]), item("q3", ["aa", "bb", "cc"]), item("q4", ["a much longer key option", "bb", "cc"])];
  const check = { items: [{ id: "q1", answerIndex: 0, ambiguous: false }, { id: "q2", answerIndex: 1, ambiguous: false }, { id: "q3", answerIndex: 0, ambiguous: true }, { id: "q4", answerIndex: 0, ambiguous: false }] };
  const strict = gateItems(items, check, 1);
  assert.deepEqual(strict.kept.map((q) => q.id), ["q1"], "q2 key disputed, q3 ambiguous, q4 cued");
  const lenient = gateItems(items, check, 2);
  assert.deepEqual(lenient.kept.map((q) => q.id), ["q1", "q4"], "cued item kept to stay at the minimum");
  const allRejected = gateItems(items, { items: items.map((q) => ({ id: q.id, answerIndex: 2, ambiguous: false })) }, 1);
  assert.equal(allRejected.kept.length, 4, "solver can be wrong too: never return an empty quiz");
  const a = finalizeItems(items, null, 4, "s").items.map((q) => q.options.join());
  const b = finalizeItems(items, null, 4, "s").items.map((q) => q.options.join());
  assert.deepEqual(a, b, "order is deterministic per seed");
});

test("curriculum repair upgrades optional prerequisites of required units, along chains", () => {
  const c = curriculum([u("a", { priority: "optional" }), u("b", { priority: "optional", prerequisites: ["a"] }), u("c", { prerequisites: ["b"] }), u("d", { priority: "optional", prerequisites: [] })]);
  const { repairs } = repairCurriculum(c);
  const p = Object.fromEntries(c.modules[0].units.map((x) => [x.id, x.priority]));
  assert.deepEqual(p, { a: "important", b: "important", c: "core", d: "optional" });
  assert.equal(repairs.filter((r) => r.includes("upgraded")).length, 2);
});

test("learner history summarises past attempts and shaky prerequisites in plain text", () => {
  const now = new Date("2026-06-10T12:00:00Z");
  const c = curriculum([u("a", { objectives: [{ id: "a1", text: "Compute NOI" }, { id: "a2", text: "Explain NOI" }] }), u("b", { prerequisites: ["a"] })]);
  const progress = initialProgress(c, now);
  progress.objectives.a1 = { ...progress.objectives.a1, mastery: 0.9 };
  progress.objectives.a2 = { ...progress.objectives.a2, mastery: 0.4 };
  progress.objectives.bo1 = { ...progress.objectives.bo1, mastery: 0.5, lastReviewed: new Date(now.getTime() - 3 * DAY).toISOString(), stability: 5, lapses: 1 };
  const ev = { at: "", sessionId: "s1", sessionKind: "learn", unitId: "b", objectiveId: "bo1", role: "core", correctUnaided: 1, correctWithHelp: 2, incorrect: 3, hintsUsed: 2, confidentErrors: 1, transfer: false, graderConfidence: 0.8, judged: 0.5, masteryBefore: 0, masteryAfter: 0.5, predictedRecall: null, daysSinceLast: null } as LearningEvent;
  const h = learnerHistory(c, progress, [ev], ["bo1"], now)!;
  assert.match(h, /\[bo1\] 1 session: 1 right unaided, 2 right with help, 3 wrong; 1 confident error; last seen 3 days ago; predicted recall now \d+%; forgotten 1×/);
  assert.match(h, /\[a2\] Explain NOI \(mastery 0\.40\)/);
  assert.doesNotMatch(h, /\[a1\]/, "secure prerequisites are not listed");
  assert.equal(learnerHistory(curriculum([u("z")]), initialProgress(curriculum([u("z")])), [], ["zo1"]), null);
});

test("session domains and days away", () => {
  const c = curriculum([u("a", { domain: "coding" }), u("b", { domain: "coding" }), u("c", { domain: "conceptual" }), u("d", { domain: "factual" })]);
  assert.deepEqual(sessionDomains(c, { kind: "learn", unitId: "c", objectiveIds: ["co1"] }), ["conceptual"]);
  assert.deepEqual(sessionDomains(c, { kind: "practice", unitId: "practice", objectiveIds: ["ao1", "bo1", "co1", "do1"] }).length, 2, "at most two domains");
  assert.equal(sessionDomains(c, { kind: "practice", unitId: "practice", objectiveIds: ["ao1", "bo1", "co1", "do1"] })[0], "coding", "most common domain first");
  assert.deepEqual(sessionDomains(curriculum([u("x")]), { kind: "learn", unitId: "x", objectiveIds: [] }), []);

  const now = new Date("2026-06-20T00:00:00Z");
  const s = (id: string, endedAt: string | null) => ({ id, endedAt }) as Session;
  assert.equal(daysSinceLastSession([s("cur", null), s("a", "2026-06-01T00:00:00Z"), s("b", "2026-06-09T00:00:00Z")], "cur", now), 11);
  assert.equal(daysSinceLastSession([s("cur", null)], "cur", now), null);
});

test("tutor context carries subject moves, history and a welcome back after a long gap", () => {
  const unit = u("a", { domain: "coding" });
  const c = curriculum([unit]);
  const session = { id: "s", kind: "learn", unitId: "a", objectiveIds: ["ao1"], turns: [], startedAt: "", endedAt: null } as unknown as Session;
  const base = { request: { topic: "Python", currentLevel: "beginner", targetLevel: "intermediate", hoursPerWeek: 3, goal: "", background: "" }, curriculum: c, progress: initialProgress(c), unit, session, profile: "", journalTail: "" } as Parameters<typeof tutorContext>[0];
  const ctx = tutorContext({ ...base, domains: ["coding"], history: "- [ao1] 2 sessions", daysAway: 12 });
  assert.ok(ctx.includes(DOMAIN_MOVES.coding.split("\n")[0]));
  assert.match(ctx, /<learner_history[^>]*>\n- \[ao1\] 2 sessions/);
  assert.match(ctx, /12 days since the learner's last session/);
  const quiet = tutorContext({ ...base, daysAway: 2 });
  assert.doesNotMatch(quiet, /subject_moves|learner_history|welcome back/);
});
