import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { applyReview, dueReviews, gradePlacement, initialProgress, nextUnit, scheduleObjective } from "../src/engine/scheduler";
import { ConflictError, NexEd } from "../src/engine/service";
import { repairCurriculum } from "../src/engine/validate";
import { describeError } from "../src/server";
import type { Curriculum } from "../src/engine/types";
import { FileStorage } from "../src/storage/file-storage";
import type { UnitCheck } from "../src/engine/types";

/** Answers to a stored test-out check: the key, or a wrong option when `wrong`. */
async function checkAnswers(storage: FileStorage, courseId: string, unitId: string, wrong = false) {
  const check = (await storage.getDoc<UnitCheck>("local", courseId, `checks/${unitId}`))!;
  return check.questions.map((q) => ({ questionId: q.id, choice: wrong ? (q.correctIndex + 1) % q.options.length : q.correctIndex }));
}

const unit = (id: string, prerequisites: string[] = [], priority: "core" | "important" | "optional" = "core", alreadyKnown = false) => ({
  id, title: id, summary: "", objectives: [{ id: `${id}o1`, text: "x" }], prerequisites, estimatedMinutes: 30, priority, alreadyKnown,
});
const curriculum: Curriculum = {
  title: "T", summary: "", strategy: "",
  modules: [{ id: "m1", title: "M", summary: "", units: [unit("m1u1", [], "core", true), unit("m1u2", ["m1u1"], "optional"), unit("m1u3", ["m1u1"]), unit("m1u4", ["m1u3"])] }],
};

test("known units are skipped and core beats optional", () => {
  const p = initialProgress(curriculum);
  assert.equal(p.units.m1u1.status, "skipped");
  assert.equal(nextUnit(curriculum, p)?.id, "m1u3");
});

test("prerequisites gate units", () => {
  const p = initialProgress(curriculum);
  p.units.m1u2.status = "completed";
  assert.equal(nextUnit(curriculum, p)?.id, "m1u3");
  p.units.m1u3.status = "completed";
  assert.equal(nextUnit(curriculum, p)?.id, "m1u4");
});

const ev = (id: string, mastery: number, correctUnaided: number, correctWithHelp = 0, incorrect = 0, transfer = false) => ({ id, mastery, correctUnaided, correctWithHelp, incorrect, hintsUsed: correctWithHelp, confidentErrors: 0, transfer, graderConfidence: 0.9, evidence: "", firstAttempt: (correctUnaided > 0 ? "unaided_correct" : correctWithHelp > 0 ? "correct_with_help" : incorrect > 0 ? "incorrect" : "none") as "unaided_correct" | "correct_with_help" | "incorrect" | "none", unaidedQuotes: [] as string[] });
const review = (objectives: ReturnType<typeof ev>[], unitComplete = false) => ({ summary: "", objectives, unitComplete, calibration: "not observed", affect: "engaged" as const, strengths: [], misconceptions: [], nextFocus: "" });
const DAY = 86400000;

test("review completes unit on calibrated evidence and schedules spaced repetition", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const p = initialProgress(curriculum, now);
  const next = applyReview(p, curriculum, "m1u3", review([ev("m1u3o1", 0.95, 3, 0, 0, true), ev("bogus", 1, 3)]), 30, now);
  assert.equal(next.units.m1u3.status, "completed");
  assert.equal(next.objectives.bogus, undefined);
  const first = next.objectives.m1u3o1;
  const firstGap = (new Date(first.nextReview!).getTime() - now.getTime()) / DAY;
  assert.ok(firstGap >= 1 && firstGap <= 5, `first review in ${firstGap} days`);
  assert.equal(dueReviews(curriculum, next, new Date(now.getTime() + 6 * DAY)).some((d) => d.unit.id === "m1u3"), true);
  // A successful review on time grows the interval; forgetting shrinks it.
  const again = scheduleObjective(first, 0.9, new Date(first.nextReview!));
  assert.ok(again.intervalDays > first.intervalDays * 1.5, `${again.intervalDays} vs ${first.intervalDays}`);
  const forgot = scheduleObjective(again, 0.3, new Date(again.nextReview!));
  assert.ok(forgot.intervalDays <= 1);
  assert.equal(forgot.lapses, 1);
});

test("mastery gate: the reviewer's unitComplete is not enough without unaided evidence", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const p = initialProgress(curriculum, now);
  // Only got it right with hints: progress, not mastery.
  const hinted = applyReview(p, curriculum, "m1u3", review([ev("m1u3o1", 0.9, 0, 3)], true), 30, now);
  assert.equal(hinted.units.m1u3.status, "in_progress");
  assert.ok(hinted.objectives.m1u3o1.mastery < 0.8);
  // Only told, never asked: nothing measured, nothing changes.
  const told = applyReview(p, curriculum, "m1u3", review([ev("m1u3o1", 0.8, 0)], true), 30, now);
  assert.equal(told.objectives.m1u3o1.mastery, 0);
  assert.equal(told.units.m1u3.status, "in_progress");
});

test("placement grading treats null as unknown", () => {
  const quiz = { questions: [{ id: "q1", concept: "a", level: "beginner" as const, prompt: "", options: ["x", "y"], correctIndex: 1 }, { id: "q2", concept: "b", level: "advanced" as const, prompt: "", options: ["x", "y"], correctIndex: 0 }] };
  assert.deepEqual(gradePlacement(quiz, [{ questionId: "q1", choice: 1 }, { questionId: "q2", choice: null }]).map((r) => r.outcome), ["correct", "unknown"]);
});

test("repair fixes ids, prerequisites, empty units and minutes", () => {
  const c: Curriculum = {
    title: "T", summary: "", strategy: "",
    modules: [
      { id: "m1", title: "A", summary: "", units: [{ ...unit("a", ["b", "zzz"]), estimatedMinutes: 9999 }, { ...unit("b", ["a", "a"]), objectives: [{ id: "ao1", text: "dup" }] }] },
      { id: "m1", title: "B", summary: "", units: [{ ...unit("c"), objectives: [] }] },
    ],
  };
  const { curriculum, repairs } = repairCurriculum(c);
  assert.equal(curriculum.modules.length, 1, "empty module removed");
  const [a, b] = curriculum.modules[0].units;
  assert.deepEqual(a.prerequisites, []);
  assert.deepEqual(b.prerequisites, ["a"]);
  assert.equal(a.estimatedMinutes, 240);
  assert.notEqual(b.objectives[0].id, "ao1", "duplicate objective id renamed");
  assert.ok(repairs.length >= 3);
});

test("repair rejects an empty curriculum", () => {
  assert.throws(() => repairCurriculum({ title: "", summary: "", strategy: "", modules: [] }));
});

test("errors map to actionable messages", () => {
  assert.equal(describeError(new ConflictError("busy")).status, 409);
  assert.match(describeError(new Error("Could not resolve authentication method. Expected one of apiKey")).message, /AI account page/);
});

test("full loop writes the memory folder", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    const nexed = new NexEd(new FileStorage(dir), new FakeLLM());
    const course = await nexed.createCourse("local", { topic: "Real estate finance", currentLevel: "beginner", targetLevel: "expert", hoursPerWeek: 5, goal: "", background: "" }, true);
    await nexed.submitPlacement("local", course.id, [{ questionId: "q1", choice: 0 }]);
    await nexed.buildCurriculum("local", course.id);
    const ov = await nexed.overview("local", course.id);
    assert.equal(ov.plan?.next, "m1u1");
    assert.ok(ov.placement && !("correctIndex" in ov.placement.questions[0]));
    const s = await nexed.startSession("local", course.id, "m1u1", "learn");
    let opening = "";
    for await (const c of nexed.tutorReply("local", course.id, s.id, null)) opening += c;
    assert.match(opening, /net operating income/);
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "$75,000")) void _;
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "$1.25M at a 6% cap rate")) void _;
    await nexed.buildCurriculum("local", course.id); // idempotent: must not reset progress
    const { review } = await nexed.endSession("local", course.id, s.id);
    assert.ok(review);
    const after = await nexed.overview("local", course.id);
    assert.equal(after.progress?.units.m1u1.status, "completed");
    assert.equal(after.plan?.next, "m1u2");
    const folder = path.join(dir, "learners", "local", "courses", course.id);
    assert.match(await readFile(path.join(folder, "journal.md"), "utf8"), /Net operating income/);
    assert.match(await readFile(path.join(folder, "curriculum.md"), "utf8"), /## Cash flow foundations/);
    assert.match(await readFile(path.join(folder, "profile.md"), "utf8"), /worked numeric/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a tutor stream that fails midway keeps the learner's message and partial reply", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    class Flaky extends FakeLLM {
      override async *stream() {
        yield "Half an answer";
        throw new Error("network dropped");
      }
    }
    const nexed = new NexEd(new FileStorage(dir), new Flaky());
    const course = await nexed.createCourse("local", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
    await nexed.buildCurriculum("local", course.id);
    const s = await nexed.startSession("local", course.id, "m1u1", "learn");
    await assert.rejects(async () => {
      for await (const _ of nexed.tutorReply("local", course.id, s.id, null)) void _;
    });
    // While a reply is streaming, a second one is refused.
    const gen = nexed.tutorReply("local", course.id, s.id, "first");
    await gen.next();
    await assert.rejects(async () => {
      for await (const _ of nexed.tutorReply("local", course.id, s.id, "second")) void _;
    }, ConflictError);
    await gen.return(undefined);
    const saved = await nexed.getSession("local", course.id, s.id);
    assert.deepEqual(saved.turns.map((t) => t.content), ["Half an answer", "first", "Half an answer"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("progress markers are extracted, scoped and hidden", async () => {
  const { demonstratedObjectives, stripMarkers } = await import("../src/engine/markers");
  const turns = [
    { role: "assistant", content: "Good.\n\n[[done:a1]]\n[[done:zz]]" },
    { role: "user", content: "[[done:b1]]" },
    { role: "assistant", content: "Nice [[done:a1]]" },
  ];
  assert.deepEqual(demonstratedObjectives(turns, ["a1", "b1"]), ["a1"]);
  assert.equal(stripMarkers("Well done.\n\n[[done:a1]]"), "Well done.");
  assert.equal(stripMarkers("Streaming [[do"), "Streaming");
});

test("unfinished sessions resume, and abandoned ones are saved automatically", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    const nexed = new NexEd(new FileStorage(dir), new FakeLLM());
    const course = await nexed.createCourse("local", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
    await nexed.buildCurriculum("local", course.id);
    const s = await nexed.startSession("local", course.id, "m1u1", "learn");
    for await (const _ of nexed.tutorReply("local", course.id, s.id, null)) void _;
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "$75,000")) void _;
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "$1.25M at a 6% cap rate")) void _;
    const view = await nexed.sessionView("local", course.id, s.id);
    assert.deepEqual(view.demonstrated, ["m1u1o1"]);
    assert.equal((await nexed.startSession("local", course.id, "m1u1", "learn")).id, s.id, "resumes open session");
    assert.equal(await nexed.finalizeStaleSessions("local", course.id), 0, "recent session is left alone");
    assert.equal(await nexed.finalizeStaleSessions("local", course.id, Date.now() + 3 * 60 * 60 * 1000), 1);
    assert.ok((await nexed.getSession("local", course.id, s.id)).endedAt);
    assert.equal((await nexed.overview("local", course.id)).progress?.units.m1u1.status, "completed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("test-out grading needs 80% and every objective shown", async () => {
  const { gradeUnitCheck } = await import("../src/engine/scheduler");
  const u = { ...unit("u"), objectives: [{ id: "o1", text: "" }, { id: "o2", text: "" }] };
  const q = (id: string, objectiveId: string) => ({ id, objectiveId, prompt: "", options: ["a", "b"], correctIndex: 0 });
  const check = { questions: [q("q1", "o1"), q("q2", "o1"), q("q3", "o1"), q("q4", "o1"), q("q5", "o2")] };
  const ans = (...c: (number | null)[]) => c.map((choice, i) => ({ questionId: `q${i + 1}`, choice }));
  assert.equal(gradeUnitCheck(check, ans(0, 0, 0, 0, 0), u).passed, true);
  assert.equal(gradeUnitCheck(check, ans(0, 0, 0, 0, 1), u).passed, false, "o2 never shown");
  assert.equal(gradeUnitCheck(check, ans(0, 0, 1, 1, 0), u).passed, false, "60%");
});

test("test-out skips a unit and plan revision keeps progress", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    const storage = new FileStorage(dir);
    const nexed = new NexEd(storage, new FakeLLM());
    const course = await nexed.createCourse("local", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
    await nexed.buildCurriculum("local", course.id);
    const check = await nexed.startTestOut("local", course.id, "m1u1");
    assert.ok(!("correctIndex" in check.questions[0]), "answer key hidden");
    const failed = await nexed.submitTestOut("local", course.id, "m1u1", await checkAnswers(storage, course.id, "m1u1", true));
    assert.equal(failed.passed, false);
    const passed = await nexed.submitTestOut("local", course.id, "m1u1", await checkAnswers(storage, course.id, "m1u1"));
    assert.equal(passed.passed, true);
    let ov = await nexed.overview("local", course.id);
    assert.equal(ov.progress?.units.m1u1.status, "skipped");
    assert.equal(ov.plan?.next, "m1u2");

    const revised = await nexed.revisePlan("local", course.id, "Add more on taxes");
    assert.ok(revised.modules.flatMap((m) => m.units).some((u) => u.id === "m2u3"));
    ov = await nexed.overview("local", course.id);
    assert.equal(ov.progress?.units.m1u1.status, "skipped", "progress kept across revision");
    assert.equal(ov.progress?.units.m2u3.status, "not_started");
    const journal = await readFile(path.join(dir, "learners", "local", "courses", course.id, "journal.md"), "utf8");
    assert.match(journal, /Plan revised/);
    assert.match(journal, /Test-out/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("session minutes cap idle gaps; stats compute streak and weekly time", async () => {
  const { sessionMinutes, learningStats } = await import("../src/engine/scheduler");
  const at = (iso: string) => ({ role: "user" as const, content: "x", at: iso });
  const s = (id: string, start: string, turns: string[], ended = true) => ({
    id, courseId: "c", unitId: "m1u1", kind: "learn" as const, objectiveIds: [], startedAt: start, endedAt: ended ? turns[turns.length - 1] : null, turns: turns.map(at),
  });
  const a = s("a", "2026-03-10T10:00:00Z", ["2026-03-10T10:05:00Z", "2026-03-10T12:00:00Z"]); // 5 min + capped 10
  assert.equal(sessionMinutes(a), 15);
  const sessions = [a, s("b", "2026-03-09T09:00:00Z", ["2026-03-09T09:02:00Z"]), s("c", "2026-03-07T09:00:00Z", ["2026-03-07T09:02:00Z"])];
  const stats = learningStats(curriculum, initialProgress(curriculum), sessions, 2, new Date("2026-03-10T20:00:00Z"));
  assert.equal(stats.streak, 2, "Mar 9-10; gap on Mar 8 breaks it");
  assert.equal(stats.minutesThisWeek, 19);
  assert.equal(stats.weeklyGoalMinutes, 120);
  assert.equal(stats.modules[0].mastery, 18, "one of four objectives at 0.7 from placement");
  assert.equal(learningStats(curriculum, initialProgress(curriculum), sessions, 2, new Date("2026-03-11T08:00:00Z")).streak, 2, "streak alive before today's study");
});

test("usage is priced and summed per purpose", async () => {
  const { costOf, recordUsage, emptyLedger, priceFor } = await import("../src/engine/usage");
  const u = { model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 };
  assert.equal(Number(costOf(u).toFixed(4)), 4 + 2 + 0.2);
  assert.equal(priceFor("claude-unknown"), null);
  let l = recordUsage(emptyLedger(), "tutor", u);
  l = recordUsage(l, "review", { ...u, model: "claude-unknown" });
  assert.equal(l.totals.calls, 2);
  assert.equal(l.byPurpose.tutor?.calls, 1);
  assert.equal(Number(l.totals.costUsd.toFixed(4)), 6.2, "unknown model counted in tokens only");
});

test("every model call in the learning loop is metered into usage.json", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    const nexed = new NexEd(new FileStorage(dir), new FakeLLM());
    const course = await nexed.createCourse("local", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, true);
    await nexed.submitPlacement("local", course.id, []);
    await nexed.buildCurriculum("local", course.id);
    const s = await nexed.startSession("local", course.id, "m1u1", "learn");
    for await (const _ of nexed.tutorReply("local", course.id, s.id, null)) void _;
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "hi")) void _;
    await nexed.endSession("local", course.id, s.id);
    const usage = (await nexed.overview("local", course.id)).plan!.usage;
    // curriculum: 4 field-research investigators + research, map, draft, critique, refine.
    assert.deepEqual(Object.fromEntries(Object.entries(usage.byPurpose).map(([k, v]) => [k, v!.calls])), { placement: 1, check: 1, curriculum: 9, "lesson-plan": 2, tutor: 2, review: 1, profile: 1 });
    assert.equal(Number(usage.totals.costUsd.toFixed(3)), 0.136);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("practice picks weak, studied objectives and interleaves units", async () => {
  const { pickPractice } = await import("../src/engine/scheduler");
  const c: Curriculum = {
    title: "T", summary: "", strategy: "",
    modules: [{ id: "m1", title: "M", summary: "", units: [
      { ...unit("a"), objectives: [{ id: "a1", text: "" }, { id: "a2", text: "" }, { id: "a3", text: "" }] },
      { ...unit("b"), objectives: [{ id: "b1", text: "" }] },
      { ...unit("c"), objectives: [{ id: "c1", text: "" }] },
    ] }],
  };
  const p = initialProgress(c);
  p.units.a.status = "completed";
  p.units.b.status = "completed";
  for (const [id, m] of [["a1", 0.9], ["a2", 0.5], ["a3", 0.6], ["b1", 0.4]] as const) p.objectives[id].mastery = m;
  assert.deepEqual(pickPractice(c, p), ["b1", "a2", "a3"], "max 2 per unit, interleaved, unstudied unit c excluded");
  assert.deepEqual(pickPractice(c, initialProgress(c)), []);
});

test("a practice session updates objectives without changing unit status", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    const storage = new FileStorage(dir);
    const nexed = new NexEd(storage, new FakeLLM());
    const course = await nexed.createCourse("local", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
    await nexed.buildCurriculum("local", course.id);
    await assert.rejects(nexed.startSession("local", course.id, "practice", "practice"), /Finish at least one unit/);
    await nexed.startTestOut("local", course.id, "m1u1");
    await nexed.submitTestOut("local", course.id, "m1u1", await checkAnswers(storage, course.id, "m1u1"));
    assert.equal((await nexed.overview("local", course.id)).plan?.practiceAvailable, true);
    const s = await nexed.startSession("local", course.id, "ignored", "practice");
    assert.equal(s.unitId, "practice");
    assert.deepEqual(s.objectiveIds.sort(), ["m1u1o1", "m1u1o2"]);
    const view = await nexed.sessionView("local", course.id, s.id);
    assert.match(view.objectives[0].text, /from: Net operating income/);
    for await (const _ of nexed.tutorReply("local", course.id, s.id, null)) void _;
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "answer")) void _;
    for await (const _ of nexed.tutorReply("local", course.id, s.id, "second answer")) void _;
    const { review } = await nexed.endSession("local", course.id, s.id);
    assert.ok(review);
    const ov = await nexed.overview("local", course.id);
    assert.equal(ov.progress?.units.m1u1.status, "skipped", "unit status unchanged");
    assert.ok(ov.progress!.objectives.m1u1o1.mastery >= 0.8);
    assert.equal(ov.progress?.units.practice, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("archiving hides a course without deleting it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-"));
  try {
    const nexed = new NexEd(new FileStorage(dir), new FakeLLM());
    const course = await nexed.createCourse("local", { topic: "X", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" }, false);
    await nexed.buildCurriculum("local", course.id);
    await nexed.setArchived("local", course.id, true);
    const [row] = await nexed.listCourses("local");
    assert.equal(row.course.archived, true);
    assert.equal(row.nextUnit, "Net operating income");
    await nexed.setArchived("local", course.id, false);
    assert.equal((await nexed.listCourses("local"))[0].course.archived, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
