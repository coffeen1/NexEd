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
