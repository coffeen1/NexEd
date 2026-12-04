import assert from "node:assert/strict";
import { test } from "node:test";
import { DiagnosisFilter, splitDiagnosis } from "../src/engine/diagnosis";
import { FakeLLM } from "../src/engine/fake-llm";
import type { ChatMessage } from "../src/engine/llm";
import { reviewUser } from "../src/engine/prompts";
import { quoteInLearnerTurns, verifyReviewEvidence } from "../src/engine/review-evidence";
import { updateMemory } from "../src/engine/memory-model";
import { CONFIDENT_ERROR_RECHECK_DAYS, recheckConfidentErrors } from "../src/engine/scheduler";
import { NexEd } from "../src/engine/service";
import type { Session, SessionReview, Unit } from "../src/engine/types";
import { MemoryStorage } from "../src/storage/memory-storage";

const DAY = 86_400_000;
const streamThrough = (chunks: string[]) => {
  const f = new DiagnosisFilter();
  const out = chunks.map((c) => f.push(c)).join("") + f.end();
  return { out, note: f.note };
};

test("diagnosis notes are stripped from the stream, even when split across chunks", () => {
  const r = streamThrough(["  <diag", "nosis>state: partly correct; first wrong step: ", "forgot vacancy</diag", "nosis>\n\nGood start: your", " gross rent is right."]);
  assert.equal(r.out, "Good start: your gross rent is right.");
  assert.equal(r.note, "state: partly correct; first wrong step: forgot vacancy");
  assert.equal(streamThrough(["Let's ", "start."]).out, "Let's start.", "no note: passes straight through");
  assert.equal(streamThrough(["<", "b>bold</b> text"]).out, "<b>bold</b> text", "other tags are not held");
  assert.equal(streamThrough(["<diagnosis>never closed, reply follows"]).out, "never closed, reply follows", "an unclosed note never swallows the reply");
  assert.equal(splitDiagnosis("<diagnosis>x</diagnosis>Hi").visible, "Hi");
});

test("the tutor's private note is saved but never sent to the learner", async () => {
  class NoteLLM extends FakeLLM {
    async *stream(_: { system: string; messages: ChatMessage[] }) {
      yield "<diagnosis>incorrect; guessed</diagnosis>";
      yield "What did you do first?";
    }
  }
  const storage = new MemoryStorage();
  const app = new NexEd(storage, new NoteLLM());
  const course = await app.createCourse("u", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
  await app.buildCurriculum("u", course.id);
  const s = await app.startSession("u", course.id, "m1u1", "learn");
  let shown = "";
  for await (const c of app.tutorReply("u", course.id, s.id, "maybe 4?")) shown += c;
  assert.equal(shown, "What did you do first?");
  const stored = (await storage.getSession("u", course.id, s.id))!;
  assert.equal(stored.turns.at(-1)?.note, "incorrect; guessed");
  const view = await app.sessionView("u", course.id, s.id);
  assert.ok(view.session.turns.every((t) => !("note" in t)), "notes stay on the server");
  const resumed = await app.startSession("u", course.id, "m1u1", "learn");
  assert.ok(resumed.turns.every((t) => !("note" in t)));
});

test("review credit needs verbatim learner quotes", () => {
  const turns = [
    { role: "assistant" as const, content: "What's the NOI? Hint: subtract expenses from $120,000 to get $75,000." },
    { role: "user" as const, content: "NOI is **$75,000** because expenses come off income" },
    { role: "user" as const, content: "At a 6% cap, value = 75,000 / 0.06 = $1.25M" },
  ];
  assert.ok(quoteInLearnerTurns("NOI is $75,000 because expenses come off income", turns), "markdown and punctuation ignored");
  assert.ok(quoteInLearnerTurns("value = 75,000 / 0.06 … $1.25M", turns), "ellipsis gaps allowed");
  assert.ok(!quoteInLearnerTurns("subtract expenses from $120,000", turns), "tutor text never counts");
  assert.ok(!quoteInLearnerTurns("NOI is $80,000", turns));

  const base = { firstAttempt: "unaided_correct" as const, mastery: 0.9, correctWithHelp: 0, incorrect: 0, hintsUsed: 0, confidentErrors: 0, graderConfidence: 0.9, evidence: "" };
  const review = {
    summary: "", unitComplete: true, calibration: "", affect: "engaged", strengths: [], misconceptions: [], nextFocus: "",
    objectives: [
      { ...base, id: "a", correctUnaided: 2, transfer: true, unaidedQuotes: ["NOI is $75,000", "value = 75,000 / 0.06"] },
      { ...base, id: "b", correctUnaided: 2, transfer: true, unaidedQuotes: ["subtract expenses from $120,000"] },
      { ...base, id: "c", correctUnaided: 3, transfer: false, unaidedQuotes: ["NOI is $75,000", "NOI is $75,000"] },
    ],
  } as SessionReview;
  const { review: fixed, changes } = verifyReviewEvidence(review, turns);
  const by = Object.fromEntries(fixed.objectives.map((o) => [o.id, o]));
  assert.deepEqual([by.a.correctUnaided, by.a.transfer], [2, true], "fully backed: unchanged");
  assert.deepEqual([by.b.correctUnaided, by.b.correctWithHelp, by.b.transfer], [0, 2, false], "tutor quote: downgraded");
  assert.deepEqual([by.c.correctUnaided, by.c.correctWithHelp], [1, 2], "a repeated quote counts once");
  assert.deepEqual(changes.map((c) => c.id), ["b", "c"]);
});

test("the reviewer gets the verified answer key", () => {
  const unit = { id: "u", title: "U", summary: "", objectives: [{ id: "o1", text: "t" }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false } as Unit;
  const session = { objectiveIds: ["o1"], turns: [{ role: "user", content: "hi", at: "" }] } as unknown as Session;
  assert.match(reviewUser(unit, session, [], "[o1] Answer: 42"), /<answer_key[^>]*>\n\[o1\] Answer: 42/);
  assert.doesNotMatch(reviewUser(unit, session), /answer_key/);
});

test("a confident error brings the objective back within days", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  const strong = updateMemory({ mastery: 0.9, lastReviewed: new Date(now.getTime() - 20 * DAY).toISOString(), nextReview: null, intervalDays: 20, stability: 30, difficulty: 4 }, 0.85, now);
  assert.ok(Date.parse(strong.nextReview!) - now.getTime() > 5 * DAY);
  const rechecked = recheckConfidentErrors(strong, 1, now);
  assert.equal(Date.parse(rechecked.nextReview!) - now.getTime(), CONFIDENT_ERROR_RECHECK_DAYS * DAY);
  assert.equal(rechecked.stability, strong.stability, "memory strength itself is unchanged");
  assert.equal(recheckConfidentErrors(strong, 0, now), strong);
});
