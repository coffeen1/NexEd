import type { z } from "zod";
import type { ChatMessage, LLM, SearchResult, UsageSink } from "./llm";
import { INVESTIGATOR_SYSTEM, type Lens } from "./field-research";
import { CHECK_SYSTEM, CURRICULUM_SYSTEM, PLACEMENT_SYSTEM, PROFILE_SYSTEM, REVIEW_SYSTEM, REVISE_SYSTEM } from "./prompts";
import type { Curriculum, PlacementQuiz, SessionReview, UnitCheck } from "./types";
import { ITEM_CHECK_SYSTEM, type ItemCheck } from "./quiz-quality";
import { LESSON_QA_SYSTEM, LESSON_SYSTEM } from "./lesson";
import { fakeLesson } from "./fake-lesson";
import { demoQuestion, fallbackQuestion } from "./fake-questions";
import { CRITIQUE_SYSTEM, MAP_SYSTEM, REFINE_SYSTEM, RESEARCH_SYSTEM, type Critique, type DomainAnalysis, type KnowledgeGraph } from "./curriculum-pipeline";
import { LESSON_PLAN_SYSTEM, VERIFY_SYSTEM, type LessonPlan, type Verification } from "./lesson-plan";
import { STUDY_GUIDE_SYSTEM } from "../class/prompts";
import { BRIDGE_SYSTEM, ORIENTATION_SYSTEM, type Bridge, type Orientation } from "./orientation";
import { sampleClassCurriculum, sampleGuide } from "../class/sample";
import { SAMPLE_BOND_LESSON } from "../class/sample-lesson";

/**
 * Offline stand-in for the model. Used by tests and by `NEXED_FAKE_LLM=1` so
 * the whole app can be clicked through without an API key.
 */
export class FakeLLM implements LLM {
  /** `planningDelayMs` slows the curriculum pipeline stages so the demo shows its progress view. */
  constructor(private readonly opts: { planningDelayMs?: number } = {}) {}

  async structured<S extends z.ZodType>({ system, user, schema, onUsage }: { system: string; user: string; schema: S; onUsage?: UsageSink }) {
    await onUsage?.(FAKE_USAGE);
    const planning = [STUDY_GUIDE_SYSTEM, RESEARCH_SYSTEM, MAP_SYSTEM, CURRICULUM_SYSTEM, CRITIQUE_SYSTEM, REFINE_SYSTEM].includes(system);
    if (planning && this.opts.planningDelayMs) await new Promise((r) => setTimeout(r, this.opts.planningDelayMs));
    let value: unknown;
    // Class courses ("study for my class"): the sample finance class.
    const forClass = user.includes("<class_material");
    if (system === STUDY_GUIDE_SYSTEM) value = sampleGuide();
    else if (forClass && system === RESEARCH_SYSTEM) value = fakeClassAnalysis();
    else if (forClass && (system === CURRICULUM_SYSTEM || system === REFINE_SYSTEM || system === REVISE_SYSTEM)) value = sampleClassCurriculum();
    else if (forClass && system === CRITIQUE_SYSTEM) value = { ...fakeCritique(), issues: [], missing: [], verdict: "ready" };
    else if (forClass && system === LESSON_SYSTEM && /^Unit m1u1:/m.test(user)) value = structuredClone(SAMPLE_BOND_LESSON);
    else if (system === PLACEMENT_SYSTEM) value = fakeQuiz();
    else if (system === RESEARCH_SYSTEM) value = fakeAnalysis();
    else if (system === MAP_SYSTEM) value = fakeGraph();
    else if (system === CRITIQUE_SYSTEM) value = fakeCritique();
    else if (system === REFINE_SYSTEM) value = fakeRefined();
    else if (system === CURRICULUM_SYSTEM) value = fakeCurriculum();
    else if (system === REVIEW_SYSTEM) value = fakeReview(user);
    else if (system === CHECK_SYSTEM) value = fakeCheck(user);
    else if (system === REVISE_SYSTEM) value = fakeRevision();
    else if (system === LESSON_PLAN_SYSTEM) value = fakeLessonPlan(user);
    else if (system === LESSON_SYSTEM) value = fakeLesson(user);
    else if (system === VERIFY_SYSTEM) value = fakeVerification(user);
    else if (system === ITEM_CHECK_SYSTEM) value = fakeItemCheck(user);
    else if (system === ORIENTATION_SYSTEM) value = fakeOrientation(user);
    else if (system === BRIDGE_SYSTEM) value = fakeBridge(user);
    else throw new Error("FakeLLM: unknown structured prompt");
    return schema.parse(value) as z.infer<S>;
  }

  /** Field research: canned findings for the demo, with "search tool" sources on reserved .example hosts. */
  async searchText({ system, user, onUsage }: { system: string; user: string; onUsage?: UsageSink }): Promise<SearchResult> {
    await onUsage?.(FAKE_USAGE);
    if (system !== INVESTIGATOR_SYSTEM) return { text: "ok", sources: [], searched: false };
    if (this.opts.planningDelayMs) await new Promise((r) => setTimeout(r, this.opts.planningDelayMs));
    const lens = (user.match(/<angle name="(\w+)">/)?.[1] ?? "practice") as Lens;
    const reply = FAKE_EVIDENCE[lens];
    const seen = reply.findings.flatMap((f) => f.sources).filter((s) => !s.url.includes("unseen"));
    return { text: JSON.stringify(reply), sources: seen.map((s) => ({ url: s.url, title: s.title })), searched: true };
  }

  async text({ system, user, onUsage }: { system: string; user: string; onUsage?: UsageSink }) {
    await onUsage?.(FAKE_USAGE);
    // Providers without web search answer the investigators from memory.
    if (system === INVESTIGATOR_SYSTEM) return JSON.stringify(FAKE_EVIDENCE[(user.match(/<angle name="(\w+)">/)?.[1] ?? "practice") as Lens]);
    if (system === LESSON_QA_SYSTEM) return fakeLessonAnswer(user);
    if (system === PROFILE_SYSTEM) return "- Learns well from worked numeric examples.\n- Moves quickly through definitions.";
    return "ok";
  }

  async *stream({ messages, onUsage }: { system: string; messages: ChatMessage[]; onUsage?: UsageSink }) {
    const turn = messages.filter((m) => m.role === "assistant").length;
    const firstObjective = messages[0]?.content.match(/\[(m\d+u\d+o\d+)\]/)?.[1];
    const forClass = messages[0]?.content.includes("<class_material");
    const reply = forClass
      ? turn === 0
        ? "Quiz 4 is coming up, so let's work it the way your class does: semiannual coupons. A 10-year bond has a 6% coupon, F = $1,000. **What are C and N?**"
        : `Right: C = $30 and N = 20, exactly the setup in your bond pricing notes. Now, with a YTM of 8%, is this bond priced at a premium, a discount or par?${firstObjective ? `\n\n[[done:${firstObjective}]]` : ""}`
      : turn === 0
        ? "Let's start. A property earns $120,000 a year in rent and costs $45,000 a year to operate. **What is its net operating income?**"
        : `Right: NOI is income minus operating expenses, so $75,000. Next, if similar properties sell at a 6% cap rate, what is this one worth?${firstObjective ? `\n\n[[done:${firstObjective}]]` : ""}`;
    for (const word of reply.split(/(?<= )/)) yield word;
    await onUsage?.(FAKE_USAGE);
  }
}

/** 1,000 input + 200 output tokens on Opus 5.5 = $0.008 per call. */
const FAKE_USAGE = { model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 };

function fakeQuiz(): PlacementQuiz {
  return {
    questions: [
      { id: "q1", concept: "Net operating income", level: "beginner", prompt: "NOI equals…", options: ["Revenue minus operating expenses", "Revenue minus debt service", "Cash flow after tax"], correctIndex: 0 },
      { id: "q2", concept: "Cap rates", level: "intermediate", prompt: "A higher cap rate for the same NOI implies…", options: ["A higher value", "A lower value", "No change"], correctIndex: 1 },
      { id: "q3", concept: "Waterfalls", level: "advanced", prompt: "A preferred return is paid…", options: ["Before the promote", "After the promote", "Only at sale"], correctIndex: 0 },
    ],
  };
}

function fakeCurriculum(): Curriculum {
  return {
    title: "Real Estate Finance: Beginner to Expert",
    summary: "Value, finance and structure real estate deals with confidence.",
    strategy: "Foundations of cash flow first, then valuation, then debt and equity structures.",
    modules: [
      {
        id: "m1",
        title: "Cash flow foundations",
        summary: "How a property makes money.",
        project: {
          title: "Underwrite a small apartment building",
          brief: "A broker sends you a 12-unit building listed at $1.8M with a rent roll and last year's expenses. Decide whether it's worth the price.",
          deliverable: "A one-page underwriting memo with NOI, implied cap rate and a recommendation.",
          rubric: ["NOI excludes debt service and capex", "Expenses normalised for vacancy and management", "Cap rate compared with market", "Clear recommendation with the key risk"],
        },
        units: [
          { id: "m1u1", title: "Net operating income", summary: "From rent roll to NOI.", objectives: [{ id: "m1u1o1", text: "Calculate NOI from income and expenses" }, { id: "m1u1o2", text: "Explain why debt service is excluded from NOI" }], prerequisites: [], estimatedMinutes: 30, priority: "core", domain: "math_procedural", alreadyKnown: false },
          { id: "m1u2", title: "Cap rates", summary: "Valuing income.", objectives: [{ id: "m1u2o1", text: "Value a property from NOI and a cap rate" }], prerequisites: ["m1u1"], estimatedMinutes: 30, priority: "core", domain: "math_procedural", alreadyKnown: false },
        ],
      },
      {
        id: "m2",
        title: "Debt",
        summary: "Leverage and its risks.",
        units: [
          { id: "m2u1", title: "DSCR and LTV", summary: "How lenders size loans.", objectives: [{ id: "m2u1o1", text: "Compute DSCR and max loan size" }], prerequisites: ["m1u2"], estimatedMinutes: 45, priority: "core", domain: "math_procedural", alreadyKnown: false },
          { id: "m2u2", title: "History of mortgage markets", summary: "Context.", objectives: [{ id: "m2u2o1", text: "Describe the 2008 CMBS crisis" }], prerequisites: ["m2u1"], estimatedMinutes: 20, priority: "optional", domain: "math_procedural", alreadyKnown: false },
        ],
      },
    ],
  };
}

function fakeCheck(user: string): UnitCheck {
  const objectives = [...new Map([...user.matchAll(/^- \[([^\]]+)\] (.+)$/gm)].map((m) => [m[1], m[2]])).entries()];
  return {
    questions: objectives.map(([id, text], i) => {
      const q = demoQuestion(text) ?? fallbackQuestion(text);
      return { id: `q${i + 1}`, objectiveId: id, prompt: q.prompt, options: [...q.options], correctIndex: 0 };
    }),
  };
}

/** Hand-written reasons for the demo units, so the course page reads like a real one. */
const UNIT_WHY: Record<string, string> = {
  "Net operating income": "Every valuation, loan and deal decision later in the course starts from this one number.",
  "Cap rates": "Cap rates turn NOI into a price, which is how you'll judge whether a building is worth buying.",
  "DSCR and LTV": "Lenders size every loan with these two tests, so they decide how much you can borrow.",
  "History of mortgage markets": "Optional context: why lenders are strict about DSCR and LTV today.",
  "Real estate taxes": "Depreciation changes what you actually keep, so it matters when you compare deals.",
  "Pricing a semiannual coupon bond": "Quiz 4 is mostly this, and every bond question builds on it.",
  "Yield to maturity and price behaviour": "Quiz 4 always has a premium, discount or par question, and Midterm 2 asks for YTM.",
  "NPV vs IRR for mutually exclusive projects": "Midterm 2's long problem is NPV vs IRR.",
  "The dividend discount model": "Midterm 2 and the final each have a dividend discount model problem.",
  "CAPM and the cost of equity": "The final emphasises Module 6, and CAPM gives the required return the DDM needs.",
};
const MODULE_WHY: Record<string, string> = {
  "Cash flow foundations": "You can't value or finance a property until you can measure what it earns.",
  Debt: "Most deals use a loan, and the lender's rules shape both the price and the risk.",
};

/** Orientation for whatever curriculum is in the prompt, with two demo prerequisites. */
function fakeOrientation(user: string): Orientation {
  const forClass = /Course: FIN 3010/.test(user);
  const modules: Orientation["modules"] = [];
  for (const line of user.split("\n")) {
    const m = line.match(/^Module (\S+): (.+?):/);
    if (m) modules.push({ moduleId: m[1], why: MODULE_WHY[m[2]] ?? (forClass ? `This part of the class is on your upcoming exams.` : `It builds the skills the rest of the course relies on.`), units: [] });
    const u = line.match(/^\s+Unit (\S+): (.+?):/);
    if (u && modules.length) modules[modules.length - 1].units.push({ unitId: u[1], why: UNIT_WHY[u[2]] ?? `Later units build on ${u[2]}.` });
  }
  const first = modules[0]?.units[0]?.unitId ?? "m1u1";
  const second = modules[0]?.units[1]?.unitId ?? first;
  if (forClass) return { ...CLASS_ORIENTATION, modules, prerequisites: CLASS_ORIENTATION.prerequisites.map((p) => ({ ...p, usedIn: [first, second] })) };
  return {
    whatThisIs: "This course teaches you to judge whether a property is worth buying, the way a professional investor does: from the cash it produces, how it is valued, and how the loan changes the risk.",
    bigPicture: "First you learn how a property makes money (net operating income). Then you turn that income into a value (cap rates). Finally you add debt and see how lenders size loans and how leverage raises both returns and risk. Each step uses the one before, and the module projects have you underwrite real-looking deals.",
    modules,
    prerequisites: [
      {
        id: "p1",
        name: "Percentages and ratios",
        needed: "Turn a percentage into a decimal, take a percentage of a number, and divide one amount by another to get a rate.",
        why: "Every unit computes rates: vacancy, cap rates, loan-to-value.",
        usedIn: [first, second],
        levelNeeded: "beginner",
        hoursToLearn: 2,
        questions: [
          { id: "p1q1", prompt: "What is 5% of $240,000?", options: ["$12,000", "$1,200", "$48,000", "$120,000"], correctIndex: 0 },
          { id: "p1q2", prompt: "A property earns $90,000 a year and costs $1,500,000. What is the income as a percentage of the price?", options: ["6%", "0.6%", "16.7%", "60%"], correctIndex: 0 },
        ],
      },
      {
        id: "p2",
        name: "Spreadsheet basics",
        needed: "Enter numbers, write simple formulas that refer to other cells, and copy a formula down a column.",
        why: "The projects ask you to underwrite deals in a spreadsheet.",
        usedIn: [second],
        levelNeeded: "beginner",
        hoursToLearn: 3,
        questions: [
          { id: "p2q1", prompt: "Cell A1 holds 100 and B1 holds 20. What does the formula =A1-B1 show?", options: ["80", "120", "A1-B1", "2000"], correctIndex: 0 },
          { id: "p2q2", prompt: "You copy =A1*2 from B1 down to B2. What formula is in B2?", options: ["=A2*2", "=A1*2", "=B1*2", "=A2*3"], correctIndex: 0 },
        ],
      },
    ],
  };
}

const CLASS_ORIENTATION: Orientation = {
  whatThisIs: "This is an exam-prep plan for FIN 3010, built from the class material: it gets you ready for Quiz 4 on bonds first, then Midterm 2 and the final, in your instructor's notation.",
  bigPicture: "Everything in this class is time value of money: a price is the present value of the cash a security pays. You start with bonds because Quiz 4 is soonest, then use the same idea to rank projects (NPV vs IRR) and value stocks (the dividend discount model), and finish with CAPM, which supplies the discount rate.",
  modules: [],
  prerequisites: [
    {
      id: "p1",
      name: "Time value of money",
      needed: "Discount a single future amount to today and value a level annuity.",
      why: "Bond, NPV and stock prices are all present values.",
      usedIn: [],
      levelNeeded: "beginner",
      hoursToLearn: 2,
      questions: [
        { id: "p1q1", prompt: "What is $1,100 received in one year worth today at a 10% rate?", options: ["$1,000", "$990", "$1,210", "$1,100"], correctIndex: 0 },
        { id: "p1q2", prompt: "Which is worth more today at a positive interest rate?", options: ["$100 today", "$100 in one year", "They are equal", "It depends on inflation only"], correctIndex: 0 },
      ],
    },
    {
      id: "p2",
      name: "Financial calculator basics",
      needed: "Enter N, I/Y, PMT and FV and solve for PV (or for I/Y).",
      why: "Quiz 4 allows a calculator but no formula sheet.",
      usedIn: [],
      levelNeeded: "beginner",
      hoursToLearn: 1,
      questions: [
        { id: "p2q1", prompt: "On a financial calculator, which key holds the number of periods?", options: ["N", "PMT", "FV", "I/Y"], correctIndex: 0 },
        { id: "p2q2", prompt: "To find a bond's price, which value do you solve for?", options: ["PV", "FV", "PMT", "N"], correctIndex: 0 },
      ],
    },
  ],
};

function fakeBridge(user: string): Bridge {
  const prefix = user.match(/Id prefix: (\S+)/)?.[1] ?? "b1";
  const ids = [...new Set([...user.matchAll(/^- \[(p\d+)\] ([^(]+)/gm)].map((m) => `${m[1]}|${m[2].trim()}`))];
  return {
    title: "Catch-up: what this course assumes",
    summary: "A short bridge that fills in the basics the course relies on, using its own examples.",
    units: ids.map((entry, i) => {
      const [pid, name] = entry.split("|");
      const id = `${prefix}u${i + 1}`;
      return {
        id,
        title: name,
        summary: `${name}, just enough for this course, practised on its own examples.`,
        objectives: [
          { id: `${id}o1`, text: `Use ${name.toLowerCase()} on an example from this course` },
          { id: `${id}o2`, text: `Explain where the course relies on ${name.toLowerCase()}` },
        ],
        prerequisites: i > 0 ? [`${prefix}u${i}`] : [],
        estimatedMinutes: 30,
        priority: "core" as const,
        domain: "math_procedural" as const,
        alreadyKnown: false,
        covers: [pid],
      };
    }),
  };
}

function fakeItemCheck(user: string): ItemCheck {
  return { items: [...user.matchAll(/^\[([^\]]+)\]/gm)].map((m) => ({ id: m[1], answerIndex: 0, ambiguous: false })) };
}

function fakeRevision(): Curriculum {
  const c = fakeCurriculum();
  c.strategy = "Revised: added a unit on taxes as requested.";
  c.modules[1].units.push({ id: "m2u3", title: "Real estate taxes", summary: "Depreciation and 1031 exchanges.", objectives: [{ id: "m2u3o1", text: "Estimate depreciation on a rental" }], prerequisites: ["m1u1"], estimatedMinutes: 40, priority: "important", alreadyKnown: false });
  return c;
}

function fakeReview(user: string): SessionReview {
  const ids = [...user.matchAll(/\[(m\d+u\d+o\d+)\]/g)].map((m) => m[1]);
  // Quote the learner's own messages, as the real reviewer must (review-evidence.ts).
  const quotes = [...user.matchAll(/^LEARNER: (.+)$/gm)].map((m) => m[1].slice(0, 120)).slice(0, 2);
  return {
    summary: "Covered the unit's core idea with a worked example; the learner answered correctly.",
    objectives: [...new Set(ids)].map((id) => ({ id, mastery: 0.85, correctUnaided: 2, correctWithHelp: 0, incorrect: 0, hintsUsed: 0, confidentErrors: 0, transfer: false, graderConfidence: 0.8, evidence: "Answered the worked example correctly.", firstAttempt: "unaided_correct" as const, unaidedQuotes: quotes })),
    unitComplete: true,
    calibration: "not observed",
    affect: "engaged",
    strengths: ["Quick with arithmetic"],
    misconceptions: [],
    nextFocus: "Move on to the next unit.",
  };
}

function fakeLessonPlan(user: string): LessonPlan {
  const ids = [...new Set([...user.matchAll(/\[(m\d+u\d+o\d+)\]/g)].map((m) => m[1]))];
  const problem = (n: number) => ({ problem: `Rent $${n}k, expenses $${n / 4}k. NOI?`, steps: ["NOI = income - operating expenses", `${n} - ${n / 4} = ${(n * 3) / 4}`], answer: `$${(n * 3) / 4}k` });
  return {
    objectives: ids.map((id) => ({
      id,
      expectations: ["NOI is income minus operating expenses", "Debt service is not an operating expense"],
      misconceptions: [{ belief: "Mortgage payments reduce NOI", diagnostic: "Two identical buildings, one with a loan: whose NOI is higher?", repair: "Same building, same NOI: financing is the owner's choice, not the property's" }],
      workedExample: problem(120),
      transferProblems: [problem(80), problem(200)],
    })),
  };
}

function fakeVerification(user: string): Verification {
  const refs = [...user.matchAll(/<problem ref="([^"]+)">/g)].map((m) => m[1]);
  return { problems: refs.map((ref) => ({ ref, independentAnswer: "same", keyIsCorrect: true, correctedSteps: [], correctedAnswer: "" })) };
}

function fakeAnalysis(): DomainAnalysis {
  return {
    targetPerformances: [
      { performance: "Underwrite a small multifamily acquisition and recommend a bid", conditions: "Rent roll, T-12 and a spreadsheet", criteria: "NOI normalised, value within 5% of a pro's, key risk named" },
      { performance: "Size a senior loan and explain the lender's constraints", conditions: "Term sheet and NOI", criteria: "Binding constraint (DSCR or LTV) identified correctly" },
    ],
    standards: [
      { name: "CCIM CI 101 financial analysis (demo)", measures: "Cash-flow models, NOI, cap rates, DSCR", sources: ["S1"] },
      { name: "Acquisitions analyst modelling test", measures: "Underwrite a deal from a rent roll and T-12 in 3 hours", sources: ["S2", "S3"] },
    ],
    coreSkills: ["NOI", "Cap rates", "Debt sizing", "Equity waterfalls"],
    demand: [
      { skill: "Underwriting from a rent roll and T-12", signal: "every analyst posting in the sample", sources: ["S2", "S3"] },
      { skill: "Debt sizing (DSCR, LTV, debt yield)", signal: "all three syllabi and the exam outline", sources: ["S1", "S4"] },
    ],
    disagreements: ["Syllabi teach Excel modelling from scratch; postings increasingly expect Argus too. Teach Excel first, mention Argus."],
    confidence: "Demo evidence: grounded in sample postings and syllabi.",
    expertBlindSpots: ["Normalising a seller's T-12 (management fee, reserves)", "Checking rent roll against leases"],
    misconceptions: [{ belief: "Mortgage payments reduce NOI", why: "Confusing property and owner cash flows", fix: "Same building, two owners, same NOI" }],
    learnerStart: "Knows NOI basics; cap rate direction and waterfalls are new.",
    traps: ["Too much theory before a real deal", "Outdated tax rules"],
  };
}

function fakeGraph(): KnowledgeGraph {
  const n = (id: string, name: string, importance: "essential" | "supporting" | "optional", learnerHolds = false) => ({ id, name, kind: "concept" as const, importance, learnerHolds, serves: [0] });
  return {
    nodes: [n("k1", "Operating income and expenses", "essential", true), n("k2", "Net operating income", "essential"), n("k3", "Cap rate valuation", "essential"), n("k4", "DSCR and LTV", "essential"), n("k5", "Mortgage market history", "optional")],
    edges: [
      { from: "k1", to: "k2" },
      { from: "k2", to: "k3" },
      { from: "k3", to: "k4" },
    ],
  };
}

function fakeClassAnalysis(): DomainAnalysis {
  return {
    targetPerformances: [
      { performance: "Price a semiannual coupon bond and solve for its YTM on Quiz 4", conditions: "40 minutes, financial calculator, no formula sheet", criteria: "Correct C, N and y/2; timeline shown; YTM quoted as an APR" },
      { performance: "Choose between mutually exclusive projects with NPV and IRR on Midterm 2", conditions: "Formula sheet provided", criteria: "Correct NPVs, picks the highest NPV, explains why IRR misleads" },
      { performance: "Value a constant-growth stock with the dividend discount model", conditions: "Midterm 2 and final", criteria: "Uses Div1, checks rE > g" },
    ],
    standards: [
      { name: "FIN 3010 syllabus and Prof. Alvarez's conventions", measures: "Semiannual bonds, timelines shown", sources: [] },
      { name: "Quiz 4 and Midterm 2 announcements", measures: "Bond pricing, YTM, NPV vs IRR, DDM", sources: [] },
    ],
    coreSkills: ["Bond pricing", "YTM", "NPV", "Dividend discount model"],
    demand: [{ skill: "Bond pricing and YTM", signal: "Quiz 4 and Midterm 2", sources: [] }],
    disagreements: [],
    confidence: "Grounded in the class material.",
    expertBlindSpots: ["Always draw the timeline first: partial credit depends on it"],
    misconceptions: [{ belief: "Use annual periods for any bond", why: "Textbook examples are often annual", fix: "Class convention: semiannual unless told otherwise" }],
    learnerStart: "Has finished Quiz 3 on NPV; bonds are new.",
    traps: ["Studying clean vs dirty prices, which is not on Quiz 4"],
  };
}

function fakeCritique(): Critique {
  return {
    scores: { coverage: 4, sequencing: 5, efficiency: 4, rigor: 3, application: 4 },
    issues: [{ severity: "major", where: "m1u1", problem: "No objective on normalising a seller's T-12, a key expert blind spot.", fix: "Add an objective to adjust a T-12 for management fees and reserves." }],
    missing: ["Normalising a seller's T-12"],
    verdict: "needs_changes",
  };
}

function fakeRefined(): Curriculum {
  const c = fakeCurriculum();
  c.strategy = "Target performances: underwrite a small multifamily deal; size a senior loan. " + c.strategy;
  // Same ids as the draft (so offline tests see a stable plan); the review's fix shows in the wording.
  c.modules[0].units[0].summary = "From a seller's T-12 to a normalised NOI.";
  c.modules[0].units[0].objectives[0].text = "Calculate NOI from a seller's T-12, normalising management fees and reserves";
  return c;
}

const src = (url: string, title: string, kind: string, published = "2026") => ({ url, title, kind, published });
const FAKE_EVIDENCE: Record<Lens, { findings: { claim: string; detail: string; sources: ReturnType<typeof src>[] }[]; gaps: string[] }> = {
  practice: {
    findings: [
      { claim: "Junior acquisitions analysts underwrite deals from a rent roll and T-12", detail: "Every sample posting lists it", sources: [src("https://jobs.example/acquisitions-analyst-1", "Acquisitions Analyst (demo posting)", "job_posting"), src("https://jobs.example/acquisitions-analyst-2", "Real Estate Analyst (demo posting)", "job_posting")] },
      { claim: "Modelling tests are timed: build a pro forma in about three hours", detail: "Two postings describe the test", sources: [src("https://jobs.example/acquisitions-analyst-2", "Real Estate Analyst (demo posting)", "job_posting")] },
    ],
    gaps: [],
  },
  curricula: {
    findings: [
      { claim: "Real estate finance syllabi cover NOI, cap rates, DSCR and waterfalls in that order", detail: "Three demo syllabi agree", sources: [src("https://university.example/re-finance-syllabus", "Real Estate Finance syllabus (demo)", "syllabus")] },
      { claim: "A recalled course outline the search never returned", detail: "Shows that unconfirmed pages are dropped", sources: [src("https://unseen.example/old-course", "Old course page", "course", "2012")] },
    ],
    gaps: ["No public syllabus covered Argus"],
  },
  standards: {
    findings: [{ claim: "CCIM CI 101 covers cash-flow analysis, NOI and debt metrics", detail: "Course outline (demo)", sources: [src("https://standards.example/ci-101", "CI 101 outline (demo)", "exam_outline")] }],
    gaps: [],
  },
  pitfalls: {
    findings: [
      { claim: "Beginners subtract mortgage payments from NOI", detail: "Most-cited mistake in practitioner write-ups", sources: [src("https://practitioners.example/noi-mistakes", "Common NOI mistakes (demo)", "practitioner")] },
      { claim: "Seller T-12s often omit management fees and reserves", detail: "Practitioners normalise them first", sources: [src("https://practitioners.example/t12-normalising", "Normalising a T-12 (demo)", "practitioner")] },
    ],
    gaps: [],
  },
};


/** Demo answers for "ask about this part" in a lesson. */
function fakeLessonAnswer(user: string): string {
  const q = (user.match(/The learner asks: """([\s\S]*)"""/)?.[1] ?? "").toLowerCase();
  const part = user.match(/<lesson_part heading="([^"]+)">/)?.[1] ?? "this lesson";
  if (q.includes("example"))
    return `Here's a fresh one for **${part}**.\n\nA 6-unit building rents each unit at $1,500 a month, vacancy is 4%, and running costs are $30,000 a year.\n\n1. Potential rent: 6 × $1,500 × 12 = **$108,000**. *Start from the most it could earn.*\n2. Vacancy: 4% × $108,000 = **$4,320**, so it collects **$103,680**. *Real buildings aren't always full.*\n3. NOI: $103,680 − $30,000 = **$73,680**. *Only running costs come off.*\n\n*(Demo answer: with an AI connected, your tutor writes a new example for whatever you're reading.)*`;
  if (q.includes("simpl"))
    return `In one line: **what's left from the rent after paying to run the place.**\n\nImagine you rent out a single apartment. Each month the tenant pays you; you pay the property tax, insurance and repairs. What remains is that apartment's "operating income". Do the same for a whole building, for a year, allowing for some empty months, and that's NOI.\n\n*(Demo answer.)*`;
  if (q.includes("why"))
    return `Because the number is meant to describe the **thing being valued**, not the person who owns it. Anything that would change if a different owner bought it (their loan, their taxes) has to sit outside, or two identical buildings would get different values.\n\n*(Demo answer.)*`;
  return `Think of it from a different angle for **${part}**: start with what comes in, take away only what it costs to keep things running, and what's left is the result the lesson is building towards. The key is deciding what counts as a running cost, and the test is whether *any* owner would have to pay it every year.\n\n*(Demo answer: with an AI connected, your tutor answers your actual question in full.)*`;
}
