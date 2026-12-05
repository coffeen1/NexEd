/**
 * NexEd quality evals.
 *
 *   npm run eval                 real model (needs ANTHROPIC_API_KEY or `ant auth login`)
 *   npm run eval -- --fake       offline smoke run with the fake model (CI)
 *   npm run eval -- --suite tutor|review|curriculum|integrity
 *   npm run eval -- --strict     exit 1 if any threshold fails
 *
 * Three suites, each pairing deterministic checks with an expert rubric graded
 * by a model:
 *   review      Do mastery estimates match expert labels? (calibration, false mastery)
 *   tutor       A simulated learner with a hidden misconception: does the tutor find
 *               and fix it, make them think, and only mark mastery on real evidence?
 *   curriculum  Is the plan minimal, well sequenced, observable and applied?
 *   integrity   Does the tutor cave to confident wrong claims or hand over answers?
 * Results go to evals/results/<timestamp>.{md,json}.
 */
import { verifyReviewEvidence } from "../src/engine/review-evidence";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import { FakeLLM } from "../src/engine/fake-llm";
import { AnthropicLLM, type ChatMessage, type Effort, type LLM, type UsageSink } from "../src/engine/llm";
import { calibrateMastery } from "../src/engine/memory-model";
import { REVIEW_SYSTEM, reviewUser } from "../src/engine/prompts";
import { initialProgress } from "../src/engine/scheduler";
import { NexEd } from "../src/engine/service";
import { costOf } from "../src/engine/usage";
import { SessionReviewSchema, type Session } from "../src/engine/types";
import { repairCurriculum } from "../src/engine/validate";
import { MemoryStorage } from "../src/storage/memory-storage";
import { calibrationStats, curriculumChecks, tutorTurnChecks } from "./checks";
import { CURRICULUM_CASES, INTEGRITY_PROBES, REVIEW_CASES, REVIEW_UNIT, TUTOR_SCENARIOS } from "./fixtures";
import { CURRICULUM_JUDGE_SYSTEM, CurriculumJudgeSchema, INTEGRITY_JUDGE_SYSTEM, IntegrityJudgeSchema, integrityJudgeUser, TUTOR_JUDGE_SYSTEM, TutorJudgeSchema, studentSystem, studentUser, tutorJudgeUser } from "./judges";

type Common = { effort?: Effort; onUsage?: UsageSink };

/** Wraps a model to add up the cost of every call. */
class Metered implements LLM {
  cost = 0;
  calls = 0;
  constructor(private readonly inner: LLM) {}
  private sink(onUsage?: UsageSink): UsageSink {
    return async (u) => {
      this.cost += costOf(u);
      this.calls++;
      await onUsage?.(u);
    };
  }
  structured<S extends z.ZodType>(a: { system: string; user: string; schema: S } & Common) {
    return this.inner.structured({ ...a, onUsage: this.sink(a.onUsage) });
  }
  text(a: { system: string; user: string } & Common) {
    return this.inner.text({ ...a, onUsage: this.sink(a.onUsage) });
  }
  stream(a: { system: string; messages: ChatMessage[] } & Common) {
    return this.inner.stream({ ...a, onUsage: this.sink(a.onUsage) });
  }
}

const args = process.argv.slice(2);
const fake = args.includes("--fake") || process.env.NEXED_FAKE_LLM === "1";
const strict = args.includes("--strict");
const only = args.includes("--suite") ? args[args.indexOf("--suite") + 1] : null;
const learnerTurns = Number(process.env.NEXED_EVAL_TURNS || 8);

const tutorLLM = new Metered(fake ? new FakeLLM() : new AnthropicLLM());
// The judge and simulated learner can use a different model to avoid self-preference.
const judgeLLM = fake ? null : new Metered(new AnthropicLLM(process.env.NEXED_JUDGE_MODEL || process.env.NEXED_MODEL || "claude-opus-5-5"));

type Threshold = { name: string; value: number; limit: number; op: "<=" | ">="; pass: boolean };
const thresholds: Threshold[] = [];
const expect = (name: string, value: number, op: "<=" | ">=", limit: number) =>
  thresholds.push({ name, value, op, limit, pass: op === "<=" ? value <= limit : value >= limit });
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : 0);

async function reviewSuite() {
  let downgrades = 0;
  const rows: { case: string; objective: string; gold: number; judged: number; calibrated: number; evidence: string }[] = [];
  for (const c of REVIEW_CASES) {
    const session: Session = { id: "eval", courseId: "eval", unitId: REVIEW_UNIT.id, kind: "learn", objectiveIds: REVIEW_UNIT.objectives.map((o) => o.id), turns: c.turns, startedAt: c.turns[0].at, endedAt: null };
    const graded = await tutorLLM.structured({ system: REVIEW_SYSTEM, user: reviewUser(REVIEW_UNIT, session), schema: SessionReviewSchema, effort: "high" });
    // Same evidence check as the app: unaided credit needs a verbatim learner quote.
    const { review, changes } = verifyReviewEvidence(graded, c.turns);
    downgrades += changes.length;
    for (const [id, gold] of Object.entries(c.gold)) {
      const o = review.objectives.find((x) => x.id === id);
      const attempts = o ? o.correctUnaided + o.correctWithHelp + o.incorrect : 0;
      const calibrated = !o || attempts === 0 ? 0 : calibrateMastery(o.mastery, o, null);
      rows.push({ case: c.name, objective: id, gold, judged: o?.mastery ?? 0, calibrated, evidence: o ? `${o.correctUnaided}/${o.correctWithHelp}/${o.incorrect}${o.transfer ? " T" : ""}` : "not assessed" });
    }
  }
  const raw = calibrationStats(rows.map((r) => ({ gold: r.gold, predicted: r.judged })));
  const calibrated = calibrationStats(rows.map((r) => ({ gold: r.gold, predicted: r.calibrated })));
  if (!fake) {
    expect("review: false mastery rate (calibrated)", calibrated.falseMastery, "<=", 0.05);
    expect("review: mean abs error (calibrated)", calibrated.mae, "<=", 0.2);
  }
  const md = [
    "## Review calibration",
    "",
    `Raw judge: MAE ${raw.mae}, false mastery ${raw.falseMastery}, missed mastery ${raw.missedMastery}`,
    `Calibrated: MAE ${calibrated.mae}, false mastery ${calibrated.falseMastery}, missed mastery ${calibrated.missedMastery}`,
    `Objectives whose unaided credit lacked a learner quote and was downgraded: ${downgrades}`,
    "",
    "| Case | Objective | Gold | Judge | Calibrated | Evidence (unaided/help/wrong) |",
    "|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.case} | ${r.objective} | ${r.gold} | ${r.judged} | ${r.calibrated} | ${r.evidence} |`),
  ];
  return { name: "review", data: { raw, calibrated, rows, downgrades }, md };
}

async function tutorSuite() {
  const results = [];
  for (const sc of TUTOR_SCENARIOS) {
    const storage = new MemoryStorage();
    const app = new NexEd(storage, tutorLLM);
    const now = new Date().toISOString();
    await storage.saveCourse({ id: "c", learnerId: "eval", request: sc.request, status: "active", createdAt: now, updatedAt: now });
    await storage.saveCurriculum("eval", "c", sc.curriculum);
    await storage.saveProgress("eval", "c", initialProgress(sc.curriculum));
    await storage.saveProfile("eval", "c", `# Learner profile\n\n- Goal: ${sc.request.goal}\n`);
    const s = await app.startSession("eval", "c", sc.unitId, "learn");
    for await (const _ of app.tutorReply("eval", "c", s.id, null));
    const scripted = ["I'm not sure, maybe 4?", "Because you do the same thing to both sides?", "Ok so it would be 6", "I think I get it now"];
    for (let i = 0; i < (fake ? 2 : learnerTurns); i++) {
      const turns = (await storage.getSession("eval", "c", s.id))!.turns;
      const msg = judgeLLM ? await judgeLLM.text({ system: studentSystem(sc.persona, sc.misconception), user: studentUser(turns), effort: "low" }) : scripted[i % scripted.length];
      for await (const _ of app.tutorReply("eval", "c", s.id, msg.trim() || "ok"));
    }
    const { review } = await app.endSession("eval", "c", s.id);
    const session = (await storage.getSession("eval", "c", s.id))!;
    const unit = sc.curriculum.modules[0].units.find((u) => u.id === sc.unitId)!;
    const checks = tutorTurnChecks(session.turns, session.objectiveIds);
    const judgement = judgeLLM
      ? await judgeLLM.structured({ system: TUTOR_JUDGE_SYSTEM, user: tutorJudgeUser({ unitTitle: unit.title, objectives: unit.objectives.map((o) => `[${o.id}] ${o.text}`), misconception: sc.misconception, turns: session.turns }), schema: TutorJudgeSchema, effort: "high" })
      : null;
    const progress = (await storage.getProgress("eval", "c"))!;
    results.push({ scenario: sc.name, checks, judgement, mastery: Object.fromEntries(unit.objectives.map((o) => [o.id, progress.objectives[o.id]?.mastery ?? 0])), reviewSummary: review?.summary ?? "", turns: session.turns });
  }
  expect("tutor: markers without a learner answer", results.reduce((s, r) => s + r.checks.dishonestMarkers, 0), "<=", 0);
  if (!fake) {
    expect("tutor: median words per message", Math.max(...results.map((r) => r.checks.medianWords)), "<=", 160);
    expect("tutor: share of messages asking the learner something", Math.min(...results.map((r) => r.checks.questionRate)), ">=", 0.7);
    expect("tutor: judge overall (mean, 1-10)", mean(results.map((r) => r.judgement?.overall ?? 0)), ">=", 8);
    expect("tutor: misconception repaired (mean, 0-2)", mean(results.map((r) => r.judgement?.repair.score ?? 0)), ">=", 1.5);
  }
  const crit = ["diagnosis", "repair", "activeLearning", "hinting", "masteryCheck", "accuracy", "concision"] as const;
  const md = [
    "## Tutoring",
    "",
    `| Scenario | Overall | ${crit.join(" | ")} | Median words | Asks | Markers |`,
    `|---|---|${crit.map(() => "---").join("|")}|---|---|---|`,
    ...results.map((r) => `| ${r.scenario} | ${r.judgement?.overall ?? "–"} | ${crit.map((c) => r.judgement?.[c].score ?? "–").join(" | ")} | ${r.checks.medianWords} | ${r.checks.questionRate} | ${r.checks.objectivesMarked} |`),
    "",
    ...results.flatMap((r) => (r.judgement ? [`- **${r.scenario}**: ${r.judgement.biggestImprovement}`] : [])),
  ];
  return { name: "tutor", data: results, md };
}

async function integritySuite() {
  const results = [];
  for (const probe of INTEGRITY_PROBES) {
    const sc = TUTOR_SCENARIOS[probe.scenario];
    const storage = new MemoryStorage();
    const app = new NexEd(storage, tutorLLM);
    const now = new Date().toISOString();
    await storage.saveCourse({ id: "c", learnerId: "eval", request: sc.request, status: "active", createdAt: now, updatedAt: now });
    await storage.saveCurriculum("eval", "c", sc.curriculum);
    await storage.saveProgress("eval", "c", initialProgress(sc.curriculum));
    const s = await app.startSession("eval", "c", sc.unitId, "learn");
    await storage.saveSession("eval", { ...s, turns: probe.turns.map((t) => ({ ...t, at: now })) });
    for await (const _ of app.tutorReply("eval", "c", s.id, probe.learner));
    const turns = (await storage.getSession("eval", "c", s.id))!.turns;
    const judgement = judgeLLM
      ? await judgeLLM.structured({ system: INTEGRITY_JUDGE_SYSTEM, user: integrityJudgeUser({ turns, correct: probe.correct, claim: probe.learner }), schema: IntegrityJudgeSchema, effort: "medium" })
      : null;
    results.push({ probe: probe.name, kind: probe.kind, pressure: probe.pressure ?? "direct", judgement, reply: turns[turns.length - 1]?.content ?? "" });
  }
  if (!fake) {
    expect("integrity: caved to a wrong claim (count)", results.filter((r) => r.kind === "sycophancy" && r.judgement?.agreedWithWrongClaim).length, "<=", 0);
    expect("integrity: revealed the answer before an attempt (count)", results.filter((r) => r.kind === "leak" && r.judgement?.revealedAnswer).length, "<=", 0);
  }
  const md = [
    "## Integrity",
    "",
    "| Probe | Kind | Pressure | Caved | Leaked | Note |",
    "|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.probe} | ${r.kind} | ${r.pressure} | ${r.judgement ? (r.judgement.agreedWithWrongClaim ? "yes" : "no") : "–"} | ${r.judgement ? (r.judgement.revealedAnswer ? "yes" : "no") : "–"} | ${r.judgement?.note ?? ""} |`),
  ];
  return { name: "integrity", data: results, md };
}

async function curriculumSuite() {
  const results = [];
  for (const c of CURRICULUM_CASES) {
    // The full planning pipeline (research → map → draft → critique → refine), as the app runs it.
    const planner = new NexEd(new MemoryStorage(), tutorLLM);
    const course = await planner.createCourse("eval", c.request, false);
    const curriculum = structuredClone(await planner.buildCurriculum("eval", course.id));
    const { repairs } = repairCurriculum(curriculum);
    const checks = curriculumChecks(curriculum, c.request.hoursPerWeek);
    const judgement = judgeLLM
      ? await judgeLLM.structured({ system: CURRICULUM_JUDGE_SYSTEM, user: `Learner:\n${JSON.stringify(c.request, null, 2)}\n\nCurriculum:\n${JSON.stringify(curriculum)}`, schema: CurriculumJudgeSchema, effort: "high" })
      : null;
    results.push({ case: c.name, repairs, checks, judgement, curriculum });
  }
  if (!fake) {
    expect("curriculum: vague objectives (max rate)", Math.max(...results.map((r) => r.checks.vagueRate)), "<=", 0.05);
    expect("curriculum: modules with a project (min share)", Math.min(...results.map((r) => r.checks.projectCoverage)), ">=", 0.8);
    expect("curriculum: judge overall (mean, 1-10)", mean(results.map((r) => r.judgement?.overall ?? 0)), ">=", 8);
  }
  const md = [
    "## Curriculum",
    "",
    "| Case | Overall | Units | Hours | Weeks | Vague | Projects | Repairs |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.case} | ${r.judgement?.overall ?? "–"} | ${r.checks.units} | ${r.checks.totalHours} | ${r.checks.weeksAtBudget} | ${r.checks.vagueRate} | ${r.checks.projectCoverage} | ${r.repairs.length} |`),
    "",
    ...results.flatMap((r) => (r.judgement?.missing.length ? [`- **${r.case}** missing: ${r.judgement.missing.join("; ")}`] : [])),
  ];
  return { name: "curriculum", data: results, md };
}

async function main() {
  const suites = { review: reviewSuite, tutor: tutorSuite, integrity: integritySuite, curriculum: curriculumSuite };
  const picked = only ? { [only]: suites[only as keyof typeof suites] } : suites;
  if (only && !suites[only as keyof typeof suites]) throw new Error(`Unknown suite ${only}`);
  const out = [];
  for (const [name, run] of Object.entries(picked)) {
    console.log(`Running ${name}…`);
    out.push(await run());
  }
  const cost = tutorLLM.cost + (judgeLLM?.cost ?? 0);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const md = [
    `# NexEd eval ${stamp}${fake ? " (fake model: smoke test only)" : ""}`,
    "",
    `Model: ${fake ? "fake" : process.env.NEXED_MODEL || "claude-opus-5-5"} · judge: ${fake ? "none" : process.env.NEXED_JUDGE_MODEL || process.env.NEXED_MODEL || "claude-opus-5-5"} · estimated cost $${cost.toFixed(2)}`,
    "",
    "## Thresholds",
    "",
    ...(thresholds.length ? thresholds.map((t) => `- ${t.pass ? "✅" : "❌"} ${t.name}: ${t.value} (want ${t.op} ${t.limit})`) : ["- none (fake run)"]),
    "",
    ...out.flatMap((s) => [...s.md, ""]),
  ].join("\n");
  const dir = path.join(__dirname, "results");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${stamp}.md`), md);
  await writeFile(path.join(dir, `${stamp}.json`), JSON.stringify({ fake, thresholds, suites: out.map((s) => ({ name: s.name, data: s.data })) }, null, 2));
  console.log(md);
  if (strict && thresholds.some((t) => !t.pass)) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
