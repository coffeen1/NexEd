import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { gradeLessonQuiz, lessonResultBrief, publicLesson, repairLesson, type Lesson } from "../src/engine/lesson";
import type { ChatMessage } from "../src/engine/llm";
import { HELD } from "../src/engine/scheduler";
import { NexEd } from "../src/engine/service";
import { FileStorage } from "../src/storage/file-storage";

const request = { topic: "Real estate finance", currentLevel: "beginner" as const, targetLevel: "expert" as const, hoursPerWeek: 5, goal: "", background: "" };

async function withCourse(fn: (nexed: NexEd, storage: FileStorage, courseId: string, llm: FakeLLM) => Promise<void>, llm = new FakeLLM()) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-lesson-"));
  try {
    const storage = new FileStorage(dir);
    const nexed = new NexEd(storage, llm);
    const course = await nexed.createCourse("local", request, false);
    await nexed.buildCurriculum("local", course.id);
    await fn(nexed, storage, course.id, llm);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a lesson is written once, built on the verified answer key, and sent without keys", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    const view = await nexed.lesson("local", courseId, "m1u1");
    assert.ok(view.lesson.sections.length >= 2);
    assert.ok(view.lesson.sections.every((s) => s.explainer.length > 0 && s.body.length > 100));
    assert.ok(await storage.getDoc("local", courseId, "lesson-plans/m1u1"), "answer key prepared first");
    const json = JSON.stringify(view.lesson);
    assert.ok(!json.includes("correctIndex") && !json.includes("keyPoints") && !json.includes("explanation"), "no keys or feedback before answering");
    const stored = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    // The gate shuffles options, so keys are no longer all in position 0.
    const keys = [...stored.quiz.map((q) => q.correctIndex), ...stored.sections.filter((s) => s.check.kind === "choice").map((s) => s.check.correctIndex)];
    assert.ok(keys.some((k) => k !== 0), `keys ${keys}`);
    const again = await nexed.lesson("local", courseId, "m1u1");
    assert.deepEqual(again.lesson, view.lesson, "cached");
  });
});

test("section checks: first choice counts, own-words answers get key points and a self-rating", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.lesson("local", courseId, "m1u1");
    const lesson = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    const choice = lesson.sections.find((s) => s.check.kind === "choice")!;
    const wrong = (choice.check.correctIndex + 1) % choice.check.options.length;
    const r1 = await nexed.answerLessonCheck("local", courseId, "m1u1", choice.id, { choice: wrong });
    assert.equal(r1.answer.correct, false);
    assert.equal(r1.feedback.correctIndex, choice.check.correctIndex);
    const r2 = await nexed.answerLessonCheck("local", courseId, "m1u1", choice.id, { choice: choice.check.correctIndex });
    assert.equal(r2.answer.correct, false, "a second try doesn't overwrite the first");

    const recall = lesson.sections.find((s) => s.check.kind === "recall")!;
    const r3 = await nexed.answerLessonCheck("local", courseId, "m1u1", recall.id, { text: "Because financing depends on the owner" });
    assert.ok(r3.feedback.keyPoints.length > 0);
    const r4 = await nexed.answerLessonCheck("local", courseId, "m1u1", recall.id, { selfRating: "partly" });
    assert.equal(r4.answer.selfRating, "partly");
    assert.equal(r4.answer.text, "Because financing depends on the owner");

    const view = await nexed.lesson("local", courseId, "m1u1");
    assert.equal(Object.keys(view.feedback).length, 2, "earned feedback comes back on reload");
    assert.equal(view.takeaways, null, "takeaways stay hidden until the learner's own recall");
    const { takeaways } = await nexed.saveLessonRecall("local", courseId, "m1u1", "NOI is income minus operating costs");
    assert.ok(takeaways.length >= 3);
  });
});

test("the quiz nudges mastery below 'held', never completes the unit, and briefs the tutor", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.lesson("local", courseId, "m1u1");
    const lesson = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    const answers = lesson.quiz.map((q) => ({ questionId: q.id, choice: q.objectiveId === "m1u1o2" ? null : q.correctIndex }));
    const result = await nexed.submitLessonQuiz("local", courseId, "m1u1", answers);
    assert.deepEqual(result.missed, ["m1u1o2"]);
    const progress = (await storage.getProgress("local", courseId))!;
    assert.equal(progress.units.m1u1.status, "in_progress");
    assert.ok(progress.objectives.m1u1o1.mastery > 0.4 && progress.objectives.m1u1o1.mastery < HELD, `o1 ${progress.objectives.m1u1o1.mastery}`);
    assert.ok(progress.objectives.m1u1o2.mastery < progress.objectives.m1u1o1.mastery);
    assert.match(await storage.getJournal("local", courseId), /Lesson: Net operating income/);

    // A retake shows results but doesn't move mastery again.
    await nexed.submitLessonQuiz("local", courseId, "m1u1", lesson.quiz.map((q) => ({ questionId: q.id, choice: q.correctIndex })));
    assert.deepEqual((await storage.getProgress("local", courseId))!.objectives, progress.objectives);
  });
});

test("the tutor session after a lesson is told what was missed and not to re-lecture", async () => {
  class Spy extends FakeLLM {
    lastContext = "";
    override async *stream(args: { system: string; messages: ChatMessage[] }) {
      this.lastContext = args.messages[0]?.content ?? "";
      yield* super.stream(args);
    }
  }
  const spy = new Spy();
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.lesson("local", courseId, "m1u1");
    const lesson = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    await nexed.submitLessonQuiz("local", courseId, "m1u1", lesson.quiz.map((q) => ({ questionId: q.id, choice: null })));
    const session = await nexed.startSession("local", courseId, "m1u1", "learn");
    for await (const _ of nexed.tutorReply("local", courseId, session.id, null)) void _;
    assert.match(spy.lastContext, /<lesson_done>/);
    assert.match(spy.lastContext, /Do not re-teach the lesson/);
    assert.match(spy.lastContext, /Missed objectives: \[m1u1o1\]/);
  }, spy as unknown as FakeLLM);
});

test("repairLesson drops unknown objectives and turns broken choice checks into own-words checks", () => {
  const unit = { id: "u", title: "U", summary: "", objectives: [{ id: "o1", text: "x" }], prerequisites: [], estimatedMinutes: 10, priority: "core" as const, alreadyKnown: false };
  const lesson: Lesson = {
    title: "T",
    hook: "?",
    sections: [
      { id: "a", heading: "H", objectiveIds: ["o1", "bogus"], explainer: [], body: "text", check: { kind: "choice", prompt: "p", options: ["only one"], correctIndex: 3, explanation: "e", keyPoints: [] } },
      { id: "b", heading: "Empty", objectiveIds: [], explainer: [], body: "  ", check: { kind: "recall", prompt: "p", options: [], correctIndex: 0, explanation: "e", keyPoints: [] } },
    ],
    takeaways: [],
    quiz: [{ id: "x", objectiveId: "bogus", prompt: "p", options: ["a", "b"], correctIndex: 0, explanation: "" }],
  };
  const fixed = repairLesson(lesson, unit);
  assert.equal(fixed.sections.length, 1);
  assert.deepEqual(fixed.sections[0].objectiveIds, ["o1"]);
  assert.equal(fixed.sections[0].check.kind, "recall");
  assert.deepEqual(fixed.sections[0].check.keyPoints, ["e"]);
  assert.equal(fixed.quiz.length, 0);
  assert.equal(publicLesson(fixed).sections[0].check.options.length, 0);
});

test("quiz grading counts 'I don't know' as wrong and the brief is empty before any work", () => {
  const lesson = { quiz: [{ id: "q1", objectiveId: "o1", prompt: "", options: ["a", "b"], correctIndex: 1, explanation: "" }] } as unknown as Lesson;
  const g = gradeLessonQuiz(lesson, [{ questionId: "q1", choice: null }]);
  assert.equal(g.score, 0);
  assert.deepEqual(g.missed, ["o1"]);
  const unit = { id: "u", title: "U", summary: "", objectives: [], prerequisites: [], estimatedMinutes: 10, priority: "core" as const, alreadyKnown: false };
  assert.equal(lessonResultBrief({ ...lesson, title: "T", hook: "", sections: [], takeaways: [] }, { checks: {} }, unit), null);
});

