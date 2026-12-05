import assert from "node:assert/strict";
import { test } from "node:test";
import type { z } from "zod";
import { FakeLLM } from "../src/engine/fake-llm";
import { CRITIQUE_SYSTEM, MAP_SYSTEM, PIPELINE_STAGES, needsRefine, repairGraph, type KnowledgeGraph, type PipelineState } from "../src/engine/curriculum-pipeline";
import { NexEd, PIPELINE_DOC } from "../src/engine/service";
import { applySkillLoop, pickDrill, skillReport, skillState, CONFIRM_WITHIN_DAYS } from "../src/engine/skills";
import { applyPractice, initialProgress } from "../src/engine/scheduler";
import type { Curriculum, ObjectiveProgress, SessionReview } from "../src/engine/types";
import { MemoryStorage } from "../src/storage/memory-storage";

const DAY = 86_400_000;
const request = { topic: "Real estate", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "", background: "" } as const;

test("curriculum planning runs evidence → research → map → draft → critique → refine, one stage per step, with progress", async () => {
  const storage = new MemoryStorage();
  const app = new NexEd(storage, new FakeLLM());
  const course = await app.createCourse("l", request, false);
  const seen: string[] = [];
  for (let i = 0; i < PIPELINE_STAGES.length; i++) {
    const r = await app.buildCurriculumStep("l", course.id);
    const done = r.pipeline.stages.filter((s) => s.status === "done").map((s) => s.stage);
    seen.push(done[done.length - 1]);
    assert.equal(r.curriculum === null, i < PIPELINE_STAGES.length - 1, `curriculum only after the last stage (step ${i})`);
  }
  assert.deepEqual(seen, [...PIPELINE_STAGES]);
  const status = await app.planningStatus("l", course.id);
  assert.ok(status.stages.every((s) => s.summary), "every stage reports its findings");
  assert.ok(status.findings!.targetPerformances.length > 0);
  assert.ok(status.review!.fixes.length > 0);
  const curriculum = await storage.getCurriculum("l", course.id);
  assert.match(curriculum!.modules[0].units[0].objectives[0].text, /T-12/, "the refined plan includes the reviewer's fix");
  assert.equal((await storage.getCourse("l", course.id))!.status, "active");
  assert.match((await app.memory("l", course.id)).planning, /Expert review of the draft/);
  // Idempotent once done.
  const again = await app.buildCurriculumStep("l", course.id);
  assert.ok(again.curriculum);
});

test("a failed stage is saved with its error and retried on its own; earlier stages are not redone", async () => {
  const storage = new MemoryStorage();
  let failMap = true;
  const calls: string[] = [];
  class Flaky extends FakeLLM {
    override async structured<S extends z.ZodType>(args: { system: string; user: string; schema: S }) {
      calls.push(args.system.slice(0, 30));
      if (args.system === MAP_SYSTEM && failMap) {
        failMap = false;
        throw new Error("model timeout");
      }
      return super.structured(args);
    }
  }
  const app = new NexEd(storage, new Flaky());
  const course = await app.createCourse("l", request, false);
  await app.buildCurriculumStep("l", course.id); // evidence
  await app.buildCurriculumStep("l", course.id); // research
  await assert.rejects(app.buildCurriculumStep("l", course.id), /model timeout/);
  const status = await app.planningStatus("l", course.id);
  assert.equal(status.error, "model timeout");
  assert.equal(status.stages.find((s) => s.stage === "map")!.status, "failed");
  const before = calls.length;
  await app.buildCurriculum("l", course.id);
  assert.equal(calls.length - before, 4, "map, draft, critique, refine; research not repeated");
  assert.equal((await app.planningStatus("l", course.id)).error, null);
});

test("refine is skipped when the expert review finds nothing", async () => {
  class Clean extends FakeLLM {
    override async structured<S extends z.ZodType>(args: { system: string; user: string; schema: S }) {
      if (args.system === CRITIQUE_SYSTEM) return args.schema.parse({ scores: { coverage: 5, sequencing: 5, efficiency: 5, rigor: 5, application: 5 }, issues: [], missing: [], verdict: "ready" });
      return super.structured(args);
    }
  }
  const storage = new MemoryStorage();
  const app = new NexEd(storage, new Clean());
  const course = await app.createCourse("l", request, false);
  await app.buildCurriculum("l", course.id);
  const state = await storage.getDoc<PipelineState>("l", course.id, PIPELINE_DOC);
  assert.equal(needsRefine(state!.critique), false);
  assert.deepEqual(state!.final, state!.draft);
  assert.match(state!.log.at(-1)!.summary, /passed review unchanged/);
});

test("knowledge graph repair drops dangling edges, self-loops, duplicates and cycles", () => {
  const n = (id: string) => ({ id, name: id, kind: "concept" as const, importance: "essential" as const, learnerHolds: false, serves: [0] });
  const g: KnowledgeGraph = {
    nodes: [n("a"), n("b"), n("c"), n("a")],
    edges: [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "c", to: "a" },
      { from: "a", to: "a" },
      { from: "a", to: "zzz" },
      { from: "a", to: "b" },
    ],
  };
  repairGraph(g);
  assert.equal(g.nodes.length, 3);
  assert.deepEqual(g.edges, [{ from: "a", to: "b" }, { from: "b", to: "c" }]);
});

// ---------- Weak-spot loop ----------

const base = (over: Partial<ObjectiveProgress> = {}): ObjectiveProgress => ({ mastery: 0.85, lastReviewed: new Date(0).toISOString(), nextReview: new Date(30 * DAY).toISOString(), intervalDays: 30, ...over });

test("a skill goes weak → confirming → solid only after two clean showings on different days", () => {
  const t0 = new Date(100 * DAY);
  let p = applySkillLoop(base({ mastery: 0.5, lastReviewed: t0.toISOString(), nextReview: new Date(t0.getTime() + 5 * DAY).toISOString(), intervalDays: 5 }), { correctUnaided: 0, incorrect: 2 }, t0);
  assert.equal(skillState(p), "weak");
  assert.ok(Date.parse(p.nextReview!) <= t0.getTime() + DAY, "weak skills come back within a day");

  const t1 = new Date(t0.getTime() + DAY);
  p = applySkillLoop({ ...p, mastery: 0.82, lastReviewed: t1.toISOString(), nextReview: new Date(t1.getTime() + 10 * DAY).toISOString(), intervalDays: 10 }, { correctUnaided: 2, incorrect: 0, firstAttempt: "unaided_correct" }, t1);
  assert.equal(skillState(p), "confirming");
  assert.ok(Date.parse(p.nextReview!) <= t1.getTime() + CONFIRM_WITHIN_DAYS * DAY, "held once: re-checked within a few days");

  // A second clean showing the same afternoon does not count: it could be short-term memory.
  const t1b = new Date(t1.getTime() + 2 * 3_600_000);
  p = applySkillLoop({ ...p, lastReviewed: t1b.toISOString() }, { correctUnaided: 1, incorrect: 0, firstAttempt: "unaided_correct" }, t1b);
  assert.equal(skillState(p), "confirming");

  const t2 = new Date(t1.getTime() + 2 * DAY);
  p = applySkillLoop({ ...p, mastery: 0.88, lastReviewed: t2.toISOString(), nextReview: new Date(t2.getTime() + 12 * DAY).toISOString(), intervalDays: 12 }, { correctUnaided: 2, incorrect: 0, firstAttempt: "unaided_correct" }, t2);
  assert.equal(skillState(p), "solid");
  assert.equal(p.intervalDays, 12, "solid skills keep the forgetting-curve spacing");

  // Slipping below held resets it to weak.
  const t3 = new Date(t2.getTime() + 12 * DAY);
  p = applySkillLoop({ ...p, mastery: 0.6, lastReviewed: t3.toISOString() }, { correctUnaided: 0, incorrect: 1, firstAttempt: "incorrect" }, t3);
  assert.equal(skillState(p), "weak");
  assert.equal(p.confirmations, 0);
});

const curriculum: Curriculum = {
  title: "T",
  summary: "",
  strategy: "",
  modules: [
    {
      id: "m1",
      title: "M",
      summary: "",
      units: [
        { id: "u1", title: "U1", summary: "", objectives: [{ id: "a", text: "A" }, { id: "b", text: "B" }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false },
        { id: "u2", title: "U2", summary: "", objectives: [{ id: "c", text: "C" }, { id: "d", text: "D" }], prerequisites: ["u1"], estimatedMinutes: 30, priority: "core", alreadyKnown: false },
      ],
    },
  ],
};

test("drills pick weak skills first (weakest first), then due re-checks, interleaved across units; report splits strengths and weak spots", () => {
  const now = new Date(200 * DAY);
  const progress = initialProgress(curriculum, now);
  progress.objectives.a = base({ mastery: 0.4 });
  progress.objectives.b = base({ mastery: 0.85, confirmations: 2 });
  progress.objectives.c = base({ mastery: 0.7 });
  progress.objectives.d = base({ mastery: 0.85, confirmations: 1, nextReview: new Date(now.getTime() - DAY).toISOString() });
  assert.deepEqual(pickDrill(curriculum, progress, now), ["a", "c", "d"]);
  const report = skillReport(curriculum, progress, [], now);
  assert.deepEqual(report.weak.map((r) => r.id), ["a", "c"]);
  assert.deepEqual(report.confirming.map((r) => r.id), ["d"]);
  assert.deepEqual(report.strengths.map((r) => r.id), ["b"]);
});

test("a practice review that fails a held skill sends it back to weak with a next-day re-check", () => {
  const now = new Date(300 * DAY);
  const progress = initialProgress(curriculum, now);
  progress.objectives.a = base({ mastery: 0.85, confirmations: 2, lastReviewed: new Date(now.getTime() - 20 * DAY).toISOString(), stability: 30, difficulty: 5 });
  const review: SessionReview = {
    summary: "",
    objectives: [{ id: "a", mastery: 0.3, correctUnaided: 0, correctWithHelp: 1, incorrect: 2, hintsUsed: 2, confidentErrors: 0, transfer: false, graderConfidence: 0.8, evidence: "", firstAttempt: "incorrect", unaidedQuotes: [] }],
    unitComplete: false,
    calibration: "",
    affect: "engaged",
    strengths: [],
    misconceptions: [],
    nextFocus: "",
  };
  const after = applyPractice(progress, ["a"], review, 10, now);
  assert.equal(skillState(after.objectives.a), "weak");
  assert.ok(Date.parse(after.objectives.a.nextReview!) <= now.getTime() + DAY);
  assert.deepEqual(pickDrill(curriculum, after, now), ["a"]);
});

test("weak-spot drill sessions run end to end and report where each skill stands", async () => {
  const storage = new MemoryStorage();
  const app = new NexEd(storage, new FakeLLM());
  const course = await app.createCourse("l", request, false);
  await app.buildCurriculum("l", course.id);
  await assert.rejects(app.startSession("l", course.id, "drill", "drill"), /No weak spots/);
  const progress = (await storage.getProgress("l", course.id))!;
  progress.units.m1u1.status = "in_progress";
  progress.objectives.m1u1o1 = { mastery: 0.5, lastReviewed: new Date(Date.now() - DAY).toISOString(), nextReview: new Date().toISOString(), intervalDays: 1 };
  await storage.saveProgress("l", course.id, progress);
  const overview = await app.overview("l", course.id);
  assert.equal(overview.plan!.drillAvailable, true);
  assert.deepEqual(overview.plan!.skills.weak.map((r) => r.id), ["m1u1o1"]);

  const s = await app.startSession("l", course.id, "ignored", "drill");
  assert.equal(s.kind, "drill");
  assert.deepEqual(s.objectiveIds, ["m1u1o1"]);
  for await (const _ of app.tutorReply("l", course.id, s.id, null)) void _;
  for await (const _ of app.tutorReply("l", course.id, s.id, "120 minus 45 is 75")) void _;
  const r = await app.endSession("l", course.id, s.id);
  assert.ok(r.review);
  assert.ok("skills" in r && r.skills.length === 1);
  if ("skills" in r) assert.match(r.skills[0].status, /shown|weak|solid/);
  assert.match(await storage.getJournal("l", course.id), /Weak-spot drill/);
});
