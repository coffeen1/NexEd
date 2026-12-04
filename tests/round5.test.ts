import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionTimeSensitive } from "../src/engine/learner-history";
import { DOMAIN_MOVES, REVIEW_SYSTEM, TUTOR_SYSTEM, tutorContext } from "../src/engine/prompts";
import { initialProgress } from "../src/engine/scheduler";
import type { Curriculum, Session, Unit } from "../src/engine/types";

const u = (id: string, over: Partial<Unit> = {}): Unit => ({ id, title: id, summary: "", objectives: [{ id: `${id}o1`, text: "t" }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false, ...over });

test("time-sensitive units tell the tutor to flag what may be out of date", () => {
  const c: Curriculum = { title: "T", summary: "", strategy: "", modules: [{ id: "m", title: "M", summary: "", units: [u("tax", { timeSensitive: true }), u("npv")] }] };
  assert.equal(sessionTimeSensitive(c, { kind: "learn", unitId: "tax", objectiveIds: ["taxo1"] }), true);
  assert.equal(sessionTimeSensitive(c, { kind: "learn", unitId: "npv", objectiveIds: ["npvo1"] }), false);
  assert.equal(sessionTimeSensitive(c, { kind: "practice", unitId: "practice", objectiveIds: ["npvo1", "taxo1"] }), true);
  const session = { id: "s", kind: "learn", unitId: "tax", objectiveIds: ["taxo1"], turns: [], startedAt: "", endedAt: null } as unknown as Session;
  const base = { request: { topic: "Tax", currentLevel: "beginner", targetLevel: "intermediate", hoursPerWeek: 3, goal: "", background: "" }, curriculum: c, progress: initialProgress(c), unit: c.modules[0].units[0], session, profile: "", journalTail: "" } as Parameters<typeof tutorContext>[0];
  assert.match(tutorContext({ ...base, timeSensitive: true }), /<time_sensitive>/);
  assert.doesNotMatch(tutorContext(base), /<time_sensitive>/);
});

test("accuracy and subject rules are in the prompts", () => {
  assert.match(TUTOR_SYSTEM, /re-derive the answer from scratch/);
  assert.match(TUTOR_SYSTEM, /isn't in the lesson plan, solve it completely/);
  assert.match(REVIEW_SYSTEM, /Judge the reasoning, not just the final answer/);
  assert.match(DOMAIN_MOVES.language, /rewrite the sentence correctly/);
  assert.match(DOMAIN_MOVES.coding, /predict → modify → write/);
  assert.match(DOMAIN_MOVES.math_procedural, /ballpark estimate/);
});
