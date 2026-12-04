import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrateMastery, currentRecall, intervalFor, recallProbability, updateMemory } from "../src/engine/memory-model";
import { initialProgress, learningStats, pickPractice, pickWarmup } from "../src/engine/scheduler";
import type { Curriculum } from "../src/engine/types";

const DAY = 86400000;
const blank = { mastery: 0, lastReviewed: null, nextReview: null, intervalDays: 1 };

test("forgetting curve: recall is 90% at one stability and decays smoothly", () => {
  assert.equal(recallProbability(5, 0), 1);
  assert.ok(Math.abs(recallProbability(5, 5) - 0.9) < 1e-9);
  assert.ok(recallProbability(5, 20) < recallProbability(5, 10));
  assert.ok(Math.abs(intervalFor(7) - 7) < 1e-9, "target retention 0.9 schedules at S");
});

test("calibration: one lucky answer doesn't max out, hints and no transfer are capped", () => {
  const strong = calibrateMastery(1, { correctUnaided: 4, correctWithHelp: 0, incorrect: 0, transfer: true });
  assert.ok(strong >= 0.9, `strong ${strong}`);
  const oneLucky = calibrateMastery(1, { correctUnaided: 1, correctWithHelp: 0, incorrect: 0, transfer: false });
  assert.ok(oneLucky < 0.8, `one answer ${oneLucky}`);
  const twoClean = calibrateMastery(0.85, { correctUnaided: 2, correctWithHelp: 0, incorrect: 0, transfer: false });
  assert.ok(twoClean >= 0.8 && twoClean < 0.9, `two clean ${twoClean}`);
  const hinted = calibrateMastery(1, { correctUnaided: 0, correctWithHelp: 5, incorrect: 0, transfer: true });
  assert.ok(hinted < 0.8, `hinted ${hinted}`);
  const generousJudge = calibrateMastery(0.9, { correctUnaided: 1, correctWithHelp: 0, incorrect: 3, transfer: false });
  assert.ok(generousJudge < 0.6, `mostly wrong ${generousJudge}`);
  // A strong history survives a single slip.
  const slip = calibrateMastery(0.5, { correctUnaided: 0, correctWithHelp: 0, incorrect: 1, transfer: false }, 0.95);
  assert.ok(slip > 0.4 && slip < 0.8, `slip ${slip}`);
});

test("memory: harder-won successes grow stability more (spacing effect)", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const learned = updateMemory(blank, 0.85, t0);
  const early = updateMemory(learned, 0.85, new Date(t0.getTime() + 0.5 * DAY));
  const onTime = updateMemory(learned, 0.85, new Date(learned.nextReview!));
  assert.ok(onTime.stability! > early.stability!, "reviewing at the due date beats cramming");
  assert.ok(currentRecall(onTime, new Date(onTime.nextReview!)) > 0.89);
});

const u = (id: string, prerequisites: string[] = []) => ({
  id, title: id, summary: "", objectives: [{ id: `${id}o1`, text: id }, { id: `${id}o2`, text: id }], prerequisites, estimatedMinutes: 30, priority: "core" as const, alreadyKnown: false,
});
const c: Curriculum = { title: "", summary: "", strategy: "", modules: [{ id: "m1", title: "", summary: "", units: [u("a"), u("b"), u("c", ["a"]), u("d", ["c"])] }] };

test("warm-up retrieves the weakest objectives from the unit's prerequisites first", () => {
  const now = new Date("2026-02-01T00:00:00Z");
  const p = initialProgress(c, now);
  p.units.a.status = "completed";
  p.units.b.status = "completed";
  const old = new Date(now.getTime() - 20 * DAY).toISOString();
  p.objectives.ao1 = { mastery: 0.9, lastReviewed: old, nextReview: null, intervalDays: 4, stability: 4 };
  p.objectives.ao2 = { mastery: 0.9, lastReviewed: now.toISOString(), nextReview: null, intervalDays: 4, stability: 4 };
  p.objectives.bo1 = { mastery: 0.9, lastReviewed: old, nextReview: null, intervalDays: 1, stability: 1 };
  const w = pickWarmup(c, p, c.modules[0].units[2], now);
  assert.equal(w[0], "ao1", "direct prerequisite first");
  assert.ok(!w.includes("ao2"), "just-practised objective is too easy to help");
  assert.ok(w.includes("bo1"));
});

test("practice interleaves units and prefers low recall", () => {
  const now = new Date("2026-02-01T00:00:00Z");
  const p = initialProgress(c, now);
  for (const id of ["a", "b"]) p.units[id].status = "completed";
  const old = new Date(now.getTime() - 30 * DAY).toISOString();
  for (const id of ["ao1", "ao2", "bo1", "bo2"]) p.objectives[id] = { mastery: 0.9, lastReviewed: now.toISOString(), nextReview: null, intervalDays: 10, stability: 10 };
  p.objectives.bo2 = { ...p.objectives.bo2, lastReviewed: old, stability: 2 };
  const picked = pickPractice(c, p, now, 4);
  assert.equal(picked[0].startsWith("b") || picked[1] === "bo2", true);
  assert.notEqual(picked[0][0], picked[1][0], "consecutive problems come from different units");
  const stats = learningStats(c, p, [], 5, now);
  assert.ok(stats.modules[0].retention < stats.modules[0].mastery);
});
