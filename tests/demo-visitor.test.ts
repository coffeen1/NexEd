import { test } from "node:test";
import assert from "node:assert/strict";
import { DemoVisitorIdentity, isVisitorId, newVisitorId, VISITOR_COOKIE } from "../src/platform/identity";
import { demoQuestion } from "../src/engine/fake-questions";
import { cueProblems } from "../src/engine/quiz-quality";

test("demo visitors each get their own learner id, and bad cookies can't pick a path", async () => {
  const id = newVisitorId();
  assert.ok(isVisitorId(id));
  const identity = new DemoVisitorIdentity();
  const req = (cookie: string) => new Request("http://x/", { headers: { cookie } });
  assert.equal(await identity.learnerId(req(`a=1; ${VISITOR_COOKIE}=${id}`)), id);
  assert.equal(await identity.learnerId(req(`${VISITOR_COOKIE}=../../etc`)), "demo");
  assert.equal(await identity.learnerId(), "demo");
  assert.notEqual(newVisitorId(), id);
});

test("demo test-out questions are real questions without a length cue", () => {
  for (const text of ["Calculate NOI from income and expenses", "Value a property from NOI and a cap rate", "Compute DSCR and max loan size", "Compute a stock's expected return with the CAPM"]) {
    const q = demoQuestion(text);
    assert.ok(q, text);
    assert.deepEqual(cueProblems({ id: "q", prompt: q.prompt, options: [...q.options], correctIndex: 0 } as never), []);
  }
});
