import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { LESSON_FORMAT, gradeLessonQuiz, lessonResultBrief, publicLesson, repairLesson, type Lesson } from "../src/engine/lesson";
import { TUTOR_SYSTEM } from "../src/engine/prompts";
import { ruleStrategy } from "../src/engine/strategy";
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
    const keys = [...stored.quiz.map((q) => q.correctIndex), ...stored.sections.flatMap((s) => (s.check?.kind === "choice" ? [s.check.correctIndex] : []))];
    assert.ok(keys.some((k) => k !== 0), `keys ${keys}`);
    const again = await nexed.lesson("local", courseId, "m1u1");
    assert.deepEqual(again.lesson, view.lesson, "cached");
  });
});

test("section checks: first choice counts, own-words answers get key points and a self-rating", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.lesson("local", courseId, "m1u1");
    const lesson = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    const choice = lesson.sections.find((s) => s.check?.kind === "choice")!;
    const key = choice.check!.correctIndex;
    const wrong = (key + 1) % choice.check!.options.length;
    const r1 = await nexed.answerLessonCheck("local", courseId, "m1u1", choice.id, { choice: wrong });
    assert.equal(r1.answer.correct, false);
    assert.equal(r1.feedback.correctIndex, key);
    const r2 = await nexed.answerLessonCheck("local", courseId, "m1u1", choice.id, { choice: key });
    assert.equal(r2.answer.correct, false, "a second try doesn't overwrite the first");

    // Give the unchecked part an own-words check to exercise that path.
    const recall = lesson.sections.find((s) => !s.check)!;
    recall.check = { kind: "recall", prompt: "Why?", options: [], correctIndex: 0, explanation: "Financing depends on the owner.", keyPoints: ["Financing is the owner's choice"] };
    await storage.saveDoc("local", courseId, "lessons/m1u1", lesson);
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
    assert.match(spy.lastContext, /Don't repeat the lesson wholesale, but do teach/);
    assert.match(spy.lastContext, /Missed objectives: \[m1u1o1\]/);
  }, spy as unknown as FakeLLM);
});

const part = { keyIdea: "", explainer: [], objectiveIds: [] as string[], workedExample: { title: "", problem: "", steps: [], result: "" }, analogy: "", pitfalls: [], inPractice: "" };

test("repairLesson drops unknown objectives and turns broken choice checks into own-words checks", () => {
  const unit = { id: "u", title: "U", summary: "", objectives: [{ id: "o1", text: "x" }], prerequisites: [], estimatedMinutes: 10, priority: "core" as const, alreadyKnown: false };
  const lesson: Lesson = {
    title: "T",
    hook: "?",
    overview: "",
    keyTerms: [],
    connections: "",
    sections: [
      { ...part, id: "a", heading: "H", objectiveIds: ["o1", "bogus"], body: "text", check: { kind: "choice", prompt: "p", options: ["only one"], correctIndex: 3, explanation: "e", keyPoints: [] } },
      { ...part, id: "b", heading: "Empty", body: "  ", check: { kind: "recall", prompt: "p", options: [], correctIndex: 0, explanation: "e", keyPoints: [] } },
    ],
    takeaways: [],
    quiz: [{ id: "x", objectiveId: "bogus", prompt: "p", options: ["a", "b"], correctIndex: 0, explanation: "" }],
  };
  const fixed = repairLesson(lesson, unit);
  assert.equal(fixed.sections.length, 1);
  assert.deepEqual(fixed.sections[0].objectiveIds, ["o1"]);
  assert.equal(fixed.sections[0].check!.kind, "recall");
  assert.deepEqual(fixed.sections[0].check!.keyPoints, ["e"]);
  assert.equal(fixed.quiz.length, 0);
  assert.equal(publicLesson(fixed).sections[0].check!.options.length, 0);
  assert.equal(fixed.format, LESSON_FORMAT);
});

test("quiz grading counts 'I don't know' as wrong and the brief is empty before any work", () => {
  const lesson = { quiz: [{ id: "q1", objectiveId: "o1", prompt: "", options: ["a", "b"], correctIndex: 1, explanation: "" }] } as unknown as Lesson;
  const g = gradeLessonQuiz(lesson, [{ questionId: "q1", choice: null }]);
  assert.equal(g.score, 0);
  assert.deepEqual(g.missed, ["o1"]);
  const unit = { id: "u", title: "U", summary: "", objectives: [], prerequisites: [], estimatedMinutes: 10, priority: "core" as const, alreadyKnown: false };
  assert.equal(lessonResultBrief({ ...lesson, title: "T", hook: "", sections: [], takeaways: [] }, { checks: {} }, unit), null);
});


test("lessons explain first: big picture, full explanations and worked examples, with only a few checks", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    const view = await nexed.lesson("local", courseId, "m1u1");
    const l = view.lesson;
    assert.ok(l.overview.length > 300, "a big-picture overview opens the lesson");
    assert.ok(l.keyTerms.length >= 3);
    assert.ok(l.connections.length > 100, "a closing synthesis ties the parts together");
    for (const s of l.sections) {
      assert.ok(s.body.split(/\s+/).length > 200, `part "${s.heading}" is a real explanation`);
      assert.ok(s.workedExample.steps.length >= 2 && s.workedExample.steps.every((st) => st.why), "worked example with reasons");
    }
    const checks = l.sections.filter((s) => s.check).length;
    assert.ok(checks < l.sections.length, "not every part ends in a question");
    // The class demo lesson follows the same shape.
    const stored = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    assert.equal(stored.format, LESSON_FORMAT);
  });
});

test("lessons are organised: a key idea and subheadings in every part", async () => {
  await withCourse(async (nexed, _storage, courseId) => {
    const { lesson } = await nexed.lesson("local", courseId, "m1u1");
    for (const s of lesson.sections) {
      assert.ok(s.keyIdea.length > 20, `part "${s.heading}" states its key idea`);
      assert.ok((s.body.match(/^### /gm) ?? []).length >= 2, `part "${s.heading}" is broken up with subheadings`);
    }
  });
});

test("a lesson in the previous format is kept, and rewriting it on request uses the new format and clears its answers", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.lesson("local", courseId, "m1u1");
    const stored = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    await storage.saveDoc("local", courseId, "lessons/m1u1", { ...stored, format: 2, title: "Old lesson" });
    await nexed.markLessonRead("local", courseId, "m1u1", "s2");
    const kept = await nexed.lesson("local", courseId, "m1u1");
    assert.equal(kept.lesson.title, "Old lesson");
    assert.equal(kept.lesson.format, 2);
    const fresh = await nexed.rewriteLesson("local", courseId, "m1u1");
    assert.equal(fresh.lesson.format, LESSON_FORMAT);
    assert.notEqual(fresh.lesson.title, "Old lesson");
    assert.deepEqual(fresh.progress.read ?? {}, {});
  });
});

test("repairLesson keeps at most three checks", () => {
  const unit = { id: "u", title: "U", summary: "", objectives: [{ id: "o1", text: "x" }], prerequisites: [], estimatedMinutes: 10, priority: "core" as const, alreadyKnown: false };
  const check = { kind: "recall" as const, prompt: "p", options: [], correctIndex: 0, explanation: "e", keyPoints: ["k"] };
  const lesson = { title: "T", hook: "", overview: "", keyTerms: [], connections: "", takeaways: [], quiz: [], sections: [1, 2, 3, 4, 5].map((i) => ({ ...part, id: `x${i}`, heading: `H${i}`, body: "b", check })) } as Lesson;
  const fixed = repairLesson(lesson, unit);
  assert.equal(fixed.sections.filter((s) => s.check).length, 3);
});

test("parts without a check are marked read; questions about a part get answered and reach the tutor", async () => {
  class Spy extends FakeLLM {
    lastContext = "";
    override async *stream(args: { system: string; messages: ChatMessage[] }) {
      this.lastContext = args.messages[0]?.content ?? "";
      yield* super.stream(args);
    }
  }
  const spy = new Spy();
  await withCourse(async (nexed, storage, courseId) => {
    const view = await nexed.lesson("local", courseId, "m1u1");
    const plain = view.lesson.sections.find((s) => !s.check)!;
    const { read } = await nexed.markLessonRead("local", courseId, "m1u1", plain.id);
    assert.ok(read[plain.id]);
    const q = await nexed.askAboutLesson("local", courseId, "m1u1", plain.id, "Give me another example");
    assert.match(q.answer, /fresh one/);
    const overviewQ = await nexed.askAboutLesson("local", courseId, "m1u1", null, "Why does this matter?");
    assert.equal(overviewQ.sectionId, null);
    const again = await nexed.lesson("local", courseId, "m1u1");
    assert.equal(again.progress.questions?.length, 2, "questions are kept with the lesson");
    await assert.rejects(nexed.askAboutLesson("local", courseId, "m1u1", "nope", "?"), /Section not found/);

    const session = await nexed.startSession("local", courseId, "m1u1", "learn");
    for await (const _ of nexed.tutorReply("local", courseId, session.id, null)) void _;
    assert.match(spy.lastContext, /Questions they asked while reading: "Give me another example"/);
  }, spy as unknown as FakeLLM);
});

test("a lesson written in the old format is rewritten on open, and its stale answers cleared", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.lesson("local", courseId, "m1u1");
    const stored = (await storage.getDoc<Lesson>("local", courseId, "lessons/m1u1"))!;
    const old = { ...stored, format: undefined, overview: undefined, title: "Old thin lesson" } as unknown as Lesson;
    await storage.saveDoc("local", courseId, "lessons/m1u1", old);
    await storage.saveDoc("local", courseId, "lesson-progress/m1u1", { checks: { s1: { choice: 0, correct: true, at: "x" } } });
    const view = await nexed.lesson("local", courseId, "m1u1");
    assert.notEqual(view.lesson.title, "Old thin lesson");
    assert.ok(view.lesson.overview.length > 0);
    assert.deepEqual(view.progress.checks, {});
  });
});

test("the tutor explains new ideas before questioning, and answers questions directly", () => {
  assert.match(TUTOR_SYSTEM, /teacher first and a questioner second/);
  assert.match(TUTOR_SYSTEM, /Never answer a learner's question with a question/);
  assert.match(TUTOR_SYSTEM, /never ask more than two questions in a row without explaining/);
  assert.doesNotMatch(TUTOR_SYSTEM, /Your own explanations should be short/);
  // Novices and developing learners get explanation first; learner-led explaining only for the proficient.
  const base = { errorRate: null, helpRate: null, wheelSpinning: [], overconfident: false, lastAffect: null };
  assert.equal(ruleStrategy({ ...base, band: "novice" }).talk, "explain_then_check");
  assert.equal(ruleStrategy({ ...base, band: "developing" }).talk, "explain_then_check");
  assert.equal(ruleStrategy({ ...base, band: "proficient", errorRate: 0.1 }).talk, "socratic");
});
