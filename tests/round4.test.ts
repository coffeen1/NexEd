import assert from "node:assert/strict";
import { test } from "node:test";
import { predictionQuality, type LearningEvent } from "../src/engine/events";
import { learnerHistory } from "../src/engine/learner-history";
import { recallGradeFrom, updateMemory } from "../src/engine/memory-model";
import { initialProgress, learningStats } from "../src/engine/scheduler";
import type { Curriculum, Session, Unit } from "../src/engine/types";

const DAY = 86_400_000;
const unit = (id: string): Unit => ({ id, title: id, summary: "", objectives: [{ id: `${id}o1`, text: "t" }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false });
const curriculum: Curriculum = { title: "T", summary: "", strategy: "", modules: [{ id: "m", title: "M", summary: "", units: [unit("a")] }] };
const ev = (over: Partial<LearningEvent>): LearningEvent => ({ at: "", sessionId: "s", sessionKind: "review", unitId: "a", objectiveId: "ao1", role: "core", correctUnaided: 1, correctWithHelp: 0, incorrect: 0, hintsUsed: 0, transfer: false, graderConfidence: 0.8, judged: 0.8, masteryBefore: 0.8, masteryAfter: 0.8, predictedRecall: 0.9, daysSinceLast: 5, ...over });

test("FSRS grade for a review comes from the first attempt, not from mastery", () => {
  assert.equal(recallGradeFrom("unaided_correct", false, false), 3);
  assert.equal(recallGradeFrom("unaided_correct", false, true), 4);
  assert.equal(recallGradeFrom("unaided_correct", true, false), 2);
  assert.equal(recallGradeFrom("correct_with_help", false, false), 1);
  assert.equal(recallGradeFrom("incorrect", false, false), 1);
  assert.equal(recallGradeFrom("none", false, false), null);

  const now = new Date("2026-06-01T00:00:00Z");
  const learned = { mastery: 0.85, lastReviewed: new Date(now.getTime() - 10 * DAY).toISOString(), nextReview: null, intervalDays: 10, stability: 10, difficulty: 5, reps: 2, lapses: 0 };
  // Blanked on the first try, then recovered in-session: that is a lapse, even with high mastery.
  const blanked = updateMemory(learned, 0.85, now, false, 1);
  assert.equal(blanked.lapses, 1);
  assert.ok(blanked.stability! < learned.stability);
  // Recalled first try while mastery is still middling: not a lapse.
  const recalled = updateMemory({ ...learned, mastery: 0.6 }, 0.6, now, false, 3);
  assert.equal(recalled.lapses, 0);
  assert.ok(recalled.stability! > learned.stability);
  // First-ever assessment: no recall to grade, so learning quality sets the grade.
  const fresh = updateMemory({ mastery: 0, lastReviewed: null, nextReview: null, intervalDays: 1 }, 0.85, now, false, 1);
  assert.equal(fresh.lapses, 0);
  assert.ok(fresh.intervalDays > 1, "graded Good from mastery, not Again");
});

test("prediction quality scores the first attempt when it is logged", () => {
  const q = predictionQuality([ev({ firstAttempt: "incorrect", correctUnaided: 2, incorrect: 0, predictedRecall: 0.9 })])!;
  assert.equal(q.baseRate, 0, "a first-try miss is a miss even if later answers were right");
  assert.equal(predictionQuality([ev({ predictedRecall: 0.9 })])!.baseRate, 1, "older rows fall back to counts");
});

test("learner history tells the tutor when practice is too easy or too hard", () => {
  const p = initialProgress(curriculum);
  const easy = learnerHistory(curriculum, p, [ev({ correctUnaided: 7 })], ["zz"])!;
  assert.match(easy, /Recent unaided success: 100% of the last 7 attempts.*too easy/);
  const hard = learnerHistory(curriculum, p, [ev({ correctUnaided: 2, correctWithHelp: 2, incorrect: 3 })], ["zz"])!;
  assert.match(hard, /29%.*too hard/);
  assert.equal(learnerHistory(curriculum, p, [ev({ correctUnaided: 2 })], ["zz"]), null, "too few attempts to judge");
});

test("weekly session goal and weeks in a row forgive missed days", () => {
  const s = (start: string): Session => ({ id: start, courseId: "c", unitId: "a", kind: "learn", objectiveIds: [], startedAt: start, endedAt: start, turns: [{ role: "user", content: "x", at: start }] });
  const now = new Date("2026-03-20T12:00:00Z");
  const sessions = [s("2026-03-19T10:00:00Z"), s("2026-03-15T10:00:00Z"), s("2026-03-09T10:00:00Z"), s("2026-03-02T10:00:00Z"), s("2026-02-10T10:00:00Z")];
  const stats = learningStats(curriculum, initialProgress(curriculum), sessions, 3, now);
  assert.equal(stats.sessionsThisWeek, 2);
  assert.equal(stats.weeklySessionGoal, 5, "3 h/week at ~40 min a session");
  assert.equal(stats.weeksActive, 3, "Mar 13-20, Mar 6-13 and Feb 27-Mar 6 windows; the Feb 10 gap ends it");
  // A quiet current week doesn't end the run yet.
  assert.equal(learningStats(curriculum, initialProgress(curriculum), sessions.slice(1), 3, new Date("2026-03-23T12:00:00Z")).weeksActive, 3);
});
