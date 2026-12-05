import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { NexEd } from "../src/engine/service";
import { FileStorage } from "../src/storage/file-storage";
import { nextUnit } from "../src/engine/scheduler";
import {
  ORIENTATION_DOC,
  gradePrereqCheck,
  insertBridge,
  prepCourseRequest,
  recommendCatchUp,
  repairOrientation,
  type Orientation,
  type SavedOrientation,
} from "../src/engine/orientation";
import type { Curriculum } from "../src/engine/types";

const request = { topic: "Real estate finance", currentLevel: "beginner" as const, targetLevel: "expert" as const, hoursPerWeek: 5, goal: "", background: "" };

async function withCourse(fn: (nexed: NexEd, storage: FileStorage, courseId: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-orient-"));
  try {
    const storage = new FileStorage(dir);
    const nexed = new NexEd(storage, new FakeLLM());
    const course = await nexed.createCourse("local", request, false);
    await nexed.buildCurriculum("local", course.id);
    await fn(nexed, storage, course.id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Answer every diagnostic question correctly, or every one wrongly. */
async function answers(storage: FileStorage, courseId: string, right: boolean) {
  const o = (await storage.getDoc<SavedOrientation>("local", courseId, ORIENTATION_DOC))!;
  return o.prerequisites.flatMap((p) => p.questions.map((q) => ({ questionId: q.id, choice: right ? q.correctIndex : (q.correctIndex + 1) % q.options.length })));
}

test("orientation explains every module and unit, lists prerequisites, and hides answer keys", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    const before = await nexed.overview("local", courseId);
    assert.equal(before.orientation, null, "existing courses get one on first open");
    const o = await nexed.ensureOrientation("local", courseId);
    assert.ok(o.whatThisIs.length > 20 && o.bigPicture.length > 20);
    const curriculum = before.curriculum!;
    assert.deepEqual(o.modules.map((m) => m.moduleId), curriculum.modules.map((m) => m.id));
    assert.ok(o.modules.every((m, i) => m.units.length === curriculum.modules[i].units.length && m.units.every((u) => u.why)));
    assert.ok(o.prerequisites.length >= 1);
    assert.ok(o.prerequisites.every((p) => p.questions.length > 0));
    assert.ok(!JSON.stringify(o).includes("correctIndex"), "no keys sent to the browser");
    const again = await nexed.ensureOrientation("local", courseId);
    assert.deepEqual(again, o, "cached");
    const view = await nexed.overview("local", courseId);
    assert.ok(view.orientation && !JSON.stringify(view.orientation).includes("correctIndex"));
    const lesson = await nexed.lesson("local", courseId, "m1u1");
    assert.ok(lesson.why?.unit, "lesson page knows why the unit matters");
  });
});

test("all right means ready with no catch-up; the profile notes the check", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    const o = await nexed.ensureOrientation("local", courseId);
    const ratings = Object.fromEntries(o.prerequisites.map((p) => [p.id, "know" as const]));
    const r = await nexed.submitPrereqCheck("local", courseId, ratings, await answers(storage, courseId, true));
    assert.equal(r.recommended, null);
    assert.ok(Object.values(r.orientation.check!.results).every((x) => x.status === "ready"));
    assert.match(await storage.getProfile("local", courseId), /Prerequisite check: has/);
  });
});

test("bridge catch-up: lessons go first, gate the units that use them, and progress is kept", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    const o = await nexed.ensureOrientation("local", courseId);
    // Started the course before noticing the gap.
    const prog = (await storage.getProgress("local", courseId))!;
    prog.units.m1u1 = { status: "in_progress", sessions: 1 };
    prog.objectives.m1u1o1.mastery = 0.4;
    await storage.saveProgress("local", courseId, prog);

    const ratings = { p1: "rusty" as const, p2: "new" as const };
    const r = await nexed.submitPrereqCheck("local", courseId, ratings, await answers(storage, courseId, false));
    assert.equal(r.orientation.check!.results.p1.status, "gap");
    assert.equal(r.orientation.check!.results.p2.status, "gap");
    assert.equal(r.orientation.check!.results.p2.asked, 0, "'new to me' skips the questions");
    assert.equal(r.recommended, "bridge", "a few hours of gaps fit in this course");
    assert.match(await storage.getProfile("local", courseId), /new to Percentages and ratios; Spreadsheet basics/);

    await nexed.catchUp("local", courseId, "bridge");
    const view = await nexed.overview("local", courseId);
    const c = view.curriculum!;
    assert.equal(c.modules[0].id, "b1");
    const bridgeIds = c.modules[0].units.map((u) => u.id);
    assert.equal(bridgeIds.length, 2);
    const m1u1 = c.modules[1].units.find((u) => u.id === "m1u1")!;
    assert.ok(m1u1.prerequisites.some((p) => bridgeIds.includes(p)), "the first unit waits for the bridge");
    assert.equal(view.progress!.units.m1u1.status, "in_progress", "progress kept");
    assert.equal(view.progress!.objectives.m1u1o1.mastery, 0.4);
    assert.equal(nextUnit(c, view.progress!)!.id, bridgeIds[0], "catch-up comes next");
    assert.equal(view.orientation!.catchUp!.kind, "bridge");
    assert.equal(view.orientation!.modules[0].moduleId, "b1", "bridge units are oriented too");
    const lesson = await nexed.lesson("local", courseId, bridgeIds[0]);
    assert.ok(lesson.lesson.sections.length > 0, "bridge units get lessons");
    // A second click does nothing.
    await nexed.catchUp("local", courseId, "bridge");
    assert.equal((await storage.getCurriculum("local", courseId))!.modules.filter((m) => m.id.startsWith("b")).length, 1);
  });
});

test("separate catch-up course is linked both ways", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.ensureOrientation("local", courseId);
    await nexed.submitPrereqCheck("local", courseId, { p1: "new", p2: "new" }, []);
    const r = await nexed.catchUp("local", courseId, "course");
    assert.ok(r.courseId);
    const prep = (await storage.getCourse("local", r.courseId!))!;
    assert.equal(prep.prepFor?.courseId, courseId);
    assert.equal(prep.status, "planning");
    assert.match(prep.request.topic, /Percentages and ratios and Spreadsheet basics/);
    assert.equal(prep.request.currentLevel, "none");
    const parent = await nexed.overview("local", courseId);
    assert.equal(parent.links.prepCourse?.courseId, r.courseId);
    const child = await nexed.overview("local", r.courseId!);
    assert.equal(child.links.prepFor?.courseId, courseId);
  });
});

test("skip, then catch up after all", async () => {
  await withCourse(async (nexed, storage, courseId) => {
    await nexed.ensureOrientation("local", courseId);
    await nexed.submitPrereqCheck("local", courseId, { p1: "new", p2: "know" }, await answers(storage, courseId, true));
    const s = await nexed.catchUp("local", courseId, "skip");
    assert.equal(s.orientation!.catchUp!.kind, "skip");
    await nexed.catchUp("local", courseId, "bridge");
    const c = (await storage.getCurriculum("local", courseId))!;
    assert.equal(c.modules[0].units.length, 1, "only the missing prerequisite is bridged");
  });
});

const tiny: Curriculum = {
  title: "T",
  summary: "S",
  strategy: "",
  modules: [
    {
      id: "m1",
      title: "M1",
      summary: "",
      units: [
        { id: "m1u1", title: "A", summary: "", objectives: [{ id: "m1u1o1", text: "x" }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false },
        { id: "m1u2", title: "B", summary: "", objectives: [{ id: "m1u2o1", text: "y" }], prerequisites: ["m1u1"], estimatedMinutes: 30, priority: "core", alreadyKnown: false },
      ],
    },
  ],
};

const orient: Orientation = {
  whatThisIs: "w",
  bigPicture: "b",
  modules: [{ moduleId: "m1", why: "mw", units: [{ unitId: "m1u2", why: "uw" }, { unitId: "zzz", why: "no" }] }, { moduleId: "nope", why: "", units: [] }],
  prerequisites: [
    { id: "x", name: "Python", needed: "", why: "", usedIn: ["m1u2", "bogus"], levelNeeded: "intermediate", hoursToLearn: 20, questions: [{ id: "a", prompt: "q", options: ["1", "2"], correctIndex: 0 }, { id: "a", prompt: "q2", options: ["1", "2"], correctIndex: 5 }] },
  ],
};

test("repairOrientation keeps known ids, fills gaps, renumbers prerequisites and questions", () => {
  const o = repairOrientation(structuredClone(orient), tiny);
  assert.deepEqual(o.modules.map((m) => m.moduleId), ["m1"]);
  assert.deepEqual(o.modules[0].units.map((u) => u.unitId), ["m1u1", "m1u2"]);
  assert.equal(o.modules[0].units[1].why, "uw");
  assert.equal(o.prerequisites[0].id, "p1");
  assert.deepEqual(o.prerequisites[0].usedIn, ["m1u2"]);
  assert.deepEqual(o.prerequisites[0].questions.map((q) => q.id), ["p1q1"], "bad key dropped, ids unique");
});

test("grading, recommendation and prep request", () => {
  const o = repairOrientation(structuredClone(orient), tiny);
  const shaky = gradePrereqCheck(o, { p1: "know" }, [{ questionId: "p1q1", choice: 1 }]);
  assert.equal(shaky.p1.status, "gap");
  const ready = gradePrereqCheck(o, { p1: "know" }, [{ questionId: "p1q1", choice: 0 }]);
  assert.equal(ready.p1.status, "ready");
  assert.equal(recommendCatchUp(o, ready), null);
  assert.equal(recommendCatchUp(o, shaky), "course", "20 hours of Python is its own course");
  const req = prepCourseRequest(request, "Applied AI", [{ p: o.prerequisites[0], status: "gap" }]);
  assert.equal(req.topic, "Python");
  assert.equal(req.targetLevel, "intermediate");
  assert.equal(req.currentLevel, "none");
  assert.match(req.goal, /Applied AI/);
});

test("insertBridge wires the bridge into the units that use each prerequisite, and the first unit", () => {
  const o = repairOrientation(structuredClone(orient), tiny);
  const out = insertBridge(
    tiny,
    {
      title: "Catch-up",
      summary: "",
      units: [
        { id: "b1u1", title: "Py 1", summary: "", objectives: [{ id: "m1u1o1", text: "clash" }], prerequisites: ["m1u1"], estimatedMinutes: 30, priority: "optional", alreadyKnown: true, covers: ["p1"] },
        { id: "b1u2", title: "Py 2", summary: "", objectives: [{ id: "b1u2o1", text: "z" }], prerequisites: ["b1u1"], estimatedMinutes: 30, priority: "core", alreadyKnown: false, covers: ["p1"] },
      ],
    },
    "b1",
    o,
  );
  const [b, m] = out.modules;
  assert.equal(b.id, "b1");
  assert.notEqual(b.units[0].objectives[0].id, "m1u1o1", "objective id clash renamed");
  assert.deepEqual(b.units[0].prerequisites, [], "bridge can't depend on course units");
  assert.equal(b.units[0].priority, "core");
  assert.equal(b.units[0].alreadyKnown, false);
  assert.deepEqual(b.units[1].prerequisites, ["b1u1"]);
  assert.ok(m.units[1].prerequisites.includes("b1u2"), "used-in unit waits for the last bridge unit");
  assert.ok(m.units[0].prerequisites.includes("b1u2"), "first unit is gated too");
  assert.ok(!("covers" in b.units[0]));
});
