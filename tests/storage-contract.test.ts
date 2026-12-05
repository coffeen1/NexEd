import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Course, Session } from "../src/engine/types";
import { MemoryDocStore } from "../src/storage/doc-store";
import { FileStorage, FolderStorage } from "../src/storage/file-storage";
import { MemoryStorage } from "../src/storage/memory-storage";
import type { Storage } from "../src/storage/storage";

/**
 * Behaviour every Storage implementation must share. A future Postgres
 * storage for the hosted service should be added to this list.
 */
const implementations: [string, () => Promise<{ storage: Storage; done: () => Promise<void> }>][] = [
  ["MemoryStorage", async () => ({ storage: new MemoryStorage(), done: async () => {} })],
  // The folder layout on a key-value store, as the hosted build uses it with Vercel Blob.
  ["FolderStorage(MemoryDocStore)", async () => ({ storage: new FolderStorage(new MemoryDocStore()), done: async () => {} })],
  [
    "FileStorage",
    async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-contract-"));
      return { storage: new FileStorage(dir), done: () => rm(dir, { recursive: true, force: true }) };
    },
  ],
];

const course = (id: string, learnerId: string, updatedAt: string): Course => ({
  id, learnerId, status: "active", createdAt: updatedAt, updatedAt,
  request: { topic: "t", currentLevel: "none", targetLevel: "expert", hoursPerWeek: 3, goal: "", background: "" },
});
const session = (id: string, startedAt: string): Session => ({ id, courseId: "c1", unitId: "u", kind: "learn", objectiveIds: [], turns: [], startedAt, endedAt: null });

for (const [name, make] of implementations) {
  test(`${name}: courses are scoped per learner and sorted newest first`, async () => {
    const { storage, done } = await make();
    try {
      await storage.saveCourse(course("c1", "alice", "2026-01-01T00:00:00Z"));
      await storage.saveCourse(course("c2", "alice", "2026-01-02T00:00:00Z"));
      await storage.saveCourse(course("c3", "bob", "2026-01-03T00:00:00Z"));
      assert.deepEqual((await storage.listCourses("alice")).map((c) => c.id), ["c2", "c1"]);
      assert.equal(await storage.getCourse("bob", "c1"), null, "one learner can't read another's course");
      assert.deepEqual(await storage.listCourses("nobody"), []);
    } finally {
      await done();
    }
  });

  test(`${name}: missing things read as empty, and reads return copies`, async () => {
    const { storage, done } = await make();
    try {
      assert.equal(await storage.getProgress("a", "c1"), null);
      assert.equal(await storage.getProfile("a", "c1"), "");
      assert.equal(await storage.getJournal("a", "c1"), "");
      assert.equal(await storage.getDoc("a", "c1", "checks/x"), null);
      await storage.saveProgress("a", "c1", { units: {}, objectives: {}, totalMinutes: 5, updatedAt: "x" });
      const p = (await storage.getProgress("a", "c1"))!;
      p.totalMinutes = 99;
      assert.equal((await storage.getProgress("a", "c1"))!.totalMinutes, 5);
    } finally {
      await done();
    }
  });

  test(`${name}: sessions list oldest first, journal appends, docs nest`, async () => {
    const { storage, done } = await make();
    try {
      await storage.saveSession("a", session("s2", "2026-01-02T00:00:00Z"));
      await storage.saveSession("a", session("s1", "2026-01-01T00:00:00Z"));
      await storage.saveSession("a", { ...session("s1", "2026-01-01T00:00:00Z"), endedAt: "2026-01-01T01:00:00Z" });
      const list = await storage.listSessions("a", "c1");
      assert.deepEqual(list.map((s) => s.id), ["s1", "s2"]);
      assert.equal(list[0].endedAt, "2026-01-01T01:00:00Z", "save overwrites");
      await storage.appendJournal("a", "c1", "## one");
      await storage.appendJournal("a", "c1", "## two");
      const j = await storage.getJournal("a", "c1");
      assert.ok(j.indexOf("## one") < j.indexOf("## two"));
      await storage.saveDoc("a", "c1", "checks/m1u1", { ok: 1 });
      assert.deepEqual(await storage.getDoc("a", "c1", "checks/m1u1"), { ok: 1 });
    } finally {
      await done();
    }
  });
}
