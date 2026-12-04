import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { applyReview, dueReviews, gradePlacement, initialProgress, nextUnit, scheduleObjective } from "../src/engine/scheduler";
import { NexEd, sanitizeCurriculum } from "../src/engine/service";
import type { Curriculum } from "../src/engine/types";
import { FileStorage } from "../src/storage/file-storage";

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

test("review completes unit and schedules spaced repetition", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const p = initialProgress(curriculum, now);
  const next = applyReview(p, curriculum, "m1u3", { summary: "", objectives: [{ id: "m1u3o1", mastery: 0.9, evidence: "" }, { id: "bogus", mastery: 1, evidence: "" }], unitComplete: false, strengths: [], misconceptions: [], nextFocus: "" }, 30, now);
  assert.equal(next.units.m1u3.status, "completed");
  assert.equal(next.objectives.bogus, undefined);
  assert.equal(next.objectives.m1u3o1.nextReview, "2026-01-02T00:00:00.000Z");
  assert.equal(dueReviews(curriculum, next, new Date("2026-01-03T00:00:00Z")).some((d) => d.unit.id === "m1u3"), true);
  const again = scheduleObjective(next.objectives.m1u3o1, 0.9, new Date("2026-01-02T00:00:00Z"));
  assert.equal(again.intervalDays, 2.5);
  assert.equal(scheduleObjective(again, 0.3).intervalDays, 1);
});

test("placement grading treats null as unknown", () => {
  const quiz = { questions: [{ id: "q1", concept: "a", level: "beginner" as const, prompt: "", options: ["x", "y"], correctIndex: 1 }, { id: "q2", concept: "b", level: "advanced" as const, prompt: "", options: ["x", "y"], correctIndex: 0 }] };
  assert.deepEqual(gradePlacement(quiz, [{ questionId: "q1", choice: 1 }, { questionId: "q2", choice: null }]).map((r) => r.outcome), ["correct", "unknown"]);
});

test("sanitize drops forward and dangling prerequisites", () => {
  const c = { modules: [{ units: [{ id: "a", prerequisites: ["b", "zzz"] }, { id: "b", prerequisites: ["a", "a"] }] }] };
  sanitizeCurriculum(c);
  assert.deepEqual(c.modules[0].units.map((u) => u.prerequisites), [[], ["a"]]);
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
