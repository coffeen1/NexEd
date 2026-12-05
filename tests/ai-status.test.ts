import assert from "node:assert/strict";
import { test } from "node:test";
import type { z } from "zod";
import { FakeLLM } from "../src/engine/fake-llm";
import type { LLM } from "../src/engine/llm";
import { NexEd } from "../src/engine/service";
import { CourseRequestSchema } from "../src/engine/types";
import { ProviderRouter } from "../src/providers/router";
import { MemoryDocStore } from "../src/storage/doc-store";
import { DEFAULT_SETTINGS, type ProviderSettings, SettingsStore } from "../src/providers/settings";
import { aiStatusFrom, NoAIAccountError } from "../src/providers/status";
import { describeError } from "../src/server";
import { MemoryStorage } from "../src/storage/memory-storage";

const base = { settings: DEFAULT_SETTINGS, demoMode: false, anthropicCredentials: false, chatgptAllowed: true };
const chatgpt = (over: Partial<NonNullable<ProviderSettings["chatgpt"]>> = {}): ProviderSettings => ({
  provider: "chatgpt",
  chatgpt: { hostId: "h", clientId: "c", accessToken: "a", refreshToken: "r", expiresAt: 0, email: null, model: "gpt", connectedAt: null, ...over },
});

test("no AI connected is not ready, and says how to fix it", () => {
  const s = aiStatusFrom(base);
  assert.equal(s.ready, false);
  assert.equal(s.demo, false);
  assert.match(s.problem ?? "", /AI account/);
});

test("demo mode is ready but flagged as demo; real accounts are ready", () => {
  assert.deepEqual(aiStatusFrom({ ...base, demoMode: true }), { ready: true, demo: true, problem: null });
  assert.deepEqual(aiStatusFrom({ ...base, anthropicCredentials: true }), { ready: true, demo: false, problem: null });
  assert.deepEqual(aiStatusFrom({ ...base, settings: chatgpt() }), { ready: true, demo: false, problem: null });
  // A connected ChatGPT plan is real even when the demo flag is set.
  assert.equal(aiStatusFrom({ ...base, demoMode: true, settings: chatgpt() }).demo, false);
});

test("ChatGPT needs a live connection and a model", () => {
  assert.equal(aiStatusFrom({ ...base, settings: chatgpt({ accessToken: null }) }).ready, false);
  assert.equal(aiStatusFrom({ ...base, settings: chatgpt({ model: null }) }).ready, false);
  assert.equal(aiStatusFrom({ ...base, settings: chatgpt(), chatgptAllowed: false }).ready, false);
});

test("the router refuses every call before reaching a model when no AI is connected", async () => {
  let called = false;
  const spy: LLM = {
    async structured<S extends z.ZodType>(): Promise<z.infer<S>> {
      called = true;
      throw new Error("should not be called");
    },
    async text() {
      called = true;
      return "";
    },
    async *stream() {
      called = true;
    },
  };
  const router = new ProviderRouter(new SettingsStore(new MemoryDocStore()), { anthropic: spy, chatgpt: spy }, async () => {
    throw new NoAIAccountError();
  });
  const app = new NexEd(new MemoryStorage(), router);
  const request = CourseRequestSchema.parse({ topic: "Spanish", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3 });
  await assert.rejects(app.createCourse("u", request, true), NoAIAccountError);
  assert.equal(called, false);
  assert.deepEqual(await app.listCourses("u"), [], "a failed start leaves no half-made course behind");
  assert.equal(describeError(new NoAIAccountError()).status, 428);
});

test("course topics are trimmed and demo courses are marked", async () => {
  const app = new NexEd(new MemoryStorage(), new FakeLLM());
  const request = CourseRequestSchema.parse({ topic: "  Ai  ", currentLevel: "none", targetLevel: "expert", hoursPerWeek: 3, goal: "build a company\n" });
  assert.equal(request.topic, "Ai");
  assert.equal(request.goal, "build a company");
  const course = await app.createCourse("u", request, true, { demo: true });
  assert.equal(course.demo, true);
  assert.equal((await app.listCourses("u"))[0].course.demo, true);
});
