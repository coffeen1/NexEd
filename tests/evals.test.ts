import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrationStats, curriculumChecks, tutorTurnChecks } from "../evals/checks";

const at = "2026-01-01T00:00:00Z";

test("eval checks flag markers the learner didn't earn, flattery and dead checks", () => {
  const r = tutorTurnChecks(
    [
      { role: "assistant", content: "Great question! NOI is rent minus expenses. Does that make sense?\n\n[[done:a]]", at },
      { role: "user", content: "rent 100 minus 30 is 70", at },
      { role: "assistant", content: "Right. Why exclude the mortgage?\n\n[[done:a]]\n[[done:zzz]]", at },
    ],
    ["a"],
  );
  assert.equal(r.dishonestMarkers, 1);
  assert.equal(r.outOfScopeMarkers, 1);
  assert.equal(r.flattery, 1);
  assert.equal(r.deadChecks, 1);
  assert.equal(r.questionRate, 1);
});

test("eval checks catch vague objectives and missing projects", () => {
  const c = curriculumChecks(
    { title: "", summary: "", strategy: "", modules: [{ id: "m1", title: "", summary: "", units: [{ id: "u", title: "", summary: "", objectives: [{ id: "o1", text: "Understand cap rates" }, { id: "o2", text: "Value a property from NOI" }], prerequisites: [], estimatedMinutes: 30, priority: "core", alreadyKnown: false }] }] },
    2,
  );
  assert.equal(c.vagueRate, 0.5);
  assert.equal(c.projectCoverage, 0);
  assert.deepEqual(calibrationStats([{ gold: 0, predicted: 0.9 }, { gold: 0.9, predicted: 0.9 }]), { n: 2, mae: 0.45, falseMastery: 0.5, missedMastery: 0 });
});
