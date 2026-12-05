import assert from "node:assert/strict";
import { test } from "node:test";
import { accessToken, gateState, hasAccess, safeEqual, safeNext } from "../src/platform/access-gate";
import { MemoryDocStore } from "../src/storage/doc-store";
import { FolderStorage } from "../src/storage/file-storage";

test("access gate: open locally, locked with a password, closed when hosted without one", () => {
  assert.equal(gateState({ password: undefined, hosted: false }), "open");
  assert.equal(gateState({ password: "pw", hosted: false }), "locked");
  assert.equal(gateState({ password: "pw", hosted: true }), "locked");
  assert.equal(gateState({ password: undefined, hosted: true }), "misconfigured");
  assert.equal(gateState({ password: "", hosted: true }), "misconfigured");
  assert.equal(gateState({ password: undefined, hosted: true, demo: true }), "open", "a hosted demo costs nothing, so it can be shared by link");
  assert.equal(gateState({ password: "pw", hosted: true, demo: true }), "locked");
});

test("access gate: cookie proves the password without containing it", async () => {
  const token = await accessToken("correct horse");
  assert.ok(!token.includes("correct"));
  assert.equal(await hasAccess(token, "correct horse"), true);
  assert.equal(await hasAccess(token, "changed password"), false, "changing the password signs everyone out");
  assert.equal(await hasAccess(undefined, "correct horse"), false);
  assert.equal(await hasAccess(token, undefined), false);
  assert.equal(await safeEqual("a", "a"), true);
  assert.equal(await safeEqual("a", "ab"), false);
});

test("access gate: unlock only redirects within the site", () => {
  assert.equal(safeNext("/courses/abc?x=1"), "/courses/abc?x=1");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "", null, undefined]) assert.equal(safeNext(bad), "/");
});

test("folder storage on a key-value store keeps the self-hosted folder layout", async () => {
  const docs = new MemoryDocStore();
  const storage = new FolderStorage(docs);
  await storage.saveProfile("local", "c1", "likes examples");
  await storage.appendJournal("local", "c1", "## Day 1");
  await storage.saveDoc("local", "c1", "checks/m1u1", { ok: true });
  assert.deepEqual([...docs.files.keys()].sort(), [
    "learners/local/courses/c1/checks/m1u1.json",
    "learners/local/courses/c1/journal.md",
    "learners/local/courses/c1/profile.md",
  ]);
  assert.throws(() => storage.getCourse("../x", "c1"), /Invalid id/);
});

test("pasted Claude keys are format-checked, verified with Anthropic, and masked", async () => {
  const { verifyAnthropicKey, InvalidKeyError } = await import("../src/providers/anthropic-key");
  const { maskKey } = await import("../src/providers/settings");
  const good = "sk-ant-api03-" + "a".repeat(40);
  let calls = 0;
  const ok = { models: { list: async () => { calls++; return {}; } } } as never;
  await verifyAnthropicKey(good, ok);
  assert.equal(calls, 1);
  await assert.rejects(verifyAnthropicKey("sk-proj-abc", ok), InvalidKeyError);
  assert.equal(calls, 1, "malformed keys never reach the API");
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const rejecting = { models: { list: async () => { throw new Anthropic.AuthenticationError(401, undefined, "bad", new Headers()); } } } as never;
  await assert.rejects(verifyAnthropicKey(good, rejecting), /didn't accept that key/);
  assert.equal(maskKey(good), "sk-ant-…aaaa");
  assert.ok(!maskKey(good).includes("a".repeat(10)));
});

test("the Claude model reads the saved key on each call, and a server key wins", async () => {
  const { KeyedAnthropicLLM } = await import("../src/providers/anthropic-key");
  const { SettingsStore } = await import("../src/providers/settings");
  const store = new SettingsStore(new MemoryDocStore());
  const llm = new KeyedAnthropicLLM(store) as unknown as { llm(): Promise<unknown>; cached: { key?: string } | null };
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await store.update((s) => { s.anthropic = { apiKey: "sk-ant-one", addedAt: "" }; });
    await llm.llm();
    assert.equal(llm.cached?.key, "sk-ant-one");
    await store.update((s) => { s.anthropic = { apiKey: "sk-ant-two", addedAt: "" }; });
    await llm.llm();
    assert.equal(llm.cached?.key, "sk-ant-two", "a newly saved key takes effect without a restart");
    process.env.ANTHROPIC_API_KEY = "sk-ant-env";
    await llm.llm();
    assert.equal(llm.cached?.key, undefined, "the server's ANTHROPIC_API_KEY takes priority");
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});
