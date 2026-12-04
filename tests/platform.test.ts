import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import { NexEd } from "../src/engine/service";
import { MonthlyBudget, QuotaExceededError } from "../src/platform/entitlements";
import { describeError } from "../src/server";
import { MemoryStorage } from "../src/storage/memory-storage";

const request = { topic: "Real estate finance", currentLevel: "beginner" as const, targetLevel: "expert" as const, hoursPerWeek: 4, goal: "", background: "" };

async function finishUnit(app: NexEd, courseId: string, unitId: string) {
  const s = await app.startSession("u", courseId, unitId, "learn");
  for await (const _ of app.tutorReply("u", courseId, s.id, null));
  for await (const _ of app.tutorReply("u", courseId, s.id, "75000"));
  for await (const _ of app.tutorReply("u", courseId, s.id, "1.25 million at a 6% cap"));
  await app.endSession("u", courseId, s.id);
  return s;
}

test("learning sessions warm up on prerequisites; projects open when a module is done", async () => {
  const storage = new MemoryStorage();
  const app = new NexEd(storage, new FakeLLM());
  const course = await app.createCourse("u", request, false);
  await app.buildCurriculum("u", course.id);
  let ov = await app.overview("u", course.id);
  assert.deepEqual(ov.plan?.projects, [{ moduleId: "m1", title: "Underwrite a small apartment building", available: false }]);
  await assert.rejects(app.startSession("u", course.id, "m2", "project"), /no project/);

  const first = await finishUnit(app, course.id, "m1u1");
  assert.equal(first.warmupObjectiveIds, undefined, "nothing to warm up on yet");
  // Right away there's nothing worth retrieving (it was just practised)...
  const tooSoon = await app.startSession("u", course.id, "m1u2", "learn");
  assert.equal(tooSoon.warmupObjectiveIds, undefined);
  await app.endSession("u", course.id, tooSoon.id);
  // ...but three days later, m1u2 (which builds on m1u1) opens with retrieval of m1u1.
  const p = (await storage.getProgress("u", course.id))!;
  for (const o of Object.values(p.objectives)) if (o.lastReviewed) o.lastReviewed = new Date(Date.now() - 3 * 86400000).toISOString();
  await storage.saveProgress("u", course.id, p);
  const second = await app.startSession("u", course.id, "m1u2", "learn");
  assert.ok(second.warmupObjectiveIds?.every((id) => id.startsWith("m1u1")) && second.warmupObjectiveIds.length > 0);
  await app.endSession("u", course.id, second.id);
  await finishUnit(app, course.id, "m1u2");

  ov = await app.overview("u", course.id);
  assert.equal(ov.plan?.projects[0].available, true);
  const project = await app.startSession("u", course.id, "m1", "project");
  assert.deepEqual(project.objectiveIds, ["m1u1o1", "m1u1o2", "m1u2o1"]);
  const view = await app.sessionView("u", course.id, project.id);
  assert.equal(view.unit.title, "Underwrite a small apartment building");
  for await (const _ of app.tutorReply("u", course.id, project.id, null));
  for await (const _ of app.tutorReply("u", course.id, project.id, "Here is my memo"));
  const { review } = await app.endSession("u", course.id, project.id);
  assert.ok(review);
  assert.match((await app.memory("u", course.id)).journal, /Project: Underwrite/);
});

test("entitlements gate AI calls and map to 402", async () => {
  let spent = 0;
  const app = new NexEd(new MemoryStorage(), new FakeLLM(), { entitlements: new MonthlyBudget(async () => 1, async () => spent) });
  const course = await app.createCourse("u", request, false);
  await app.buildCurriculum("u", course.id);
  const s = await app.startSession("u", course.id, "m1u1", "learn");
  for await (const _ of app.tutorReply("u", course.id, s.id, null));
  spent = 5;
  await assert.rejects(async () => {
    for await (const _ of app.tutorReply("u", course.id, s.id, "hi"));
  }, QuotaExceededError);
  // Ending a started session is still allowed so progress isn't lost.
  await app.endSession("u", course.id, s.id);
  assert.equal(describeError(new QuotaExceededError("x")).status, 402);
});
