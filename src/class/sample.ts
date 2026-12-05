import type { Curriculum } from "../engine/types";
import type { ClassAssessment, ClassMaterial, StudyGuide } from "./types";

/**
 * A sample class for demo mode (NEXED_FAKE_LLM=1) and tests: a corporate
 * finance class with a syllabus, module pages, slides, an announcement and
 * dated quizzes and exams, as if imported from Canvas. Dates are relative to
 * today so the demo always has something coming up.
 */

export const SAMPLE_CLASS_NAME = "FIN 3010: Corporate Finance (sample class)";

const day = (n: number, now = new Date()) => {
  const d = new Date(now);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

export function sampleAssessments(now = new Date()): ClassAssessment[] {
  return [
    { id: "a100", title: "Quiz 3: NPV and IRR", kind: "quiz", dueAt: `${day(-8, now)}T23:59:00Z`, points: 20, description: "Online quiz, 30 minutes.", origin: "canvas" },
    { id: "a101", title: "Quiz 4: Bond valuation", kind: "quiz", dueAt: `${day(4, now)}T23:59:00Z`, points: 20, description: "10 questions, 40 minutes, financial calculator allowed. Covers Module 4 (bond pricing, yield to maturity, price-yield relationship).", origin: "canvas" },
    { id: "a102", title: "Problem Set 5", kind: "assignment", dueAt: `${day(6, now)}T23:59:00Z`, points: 30, description: "Bond and stock valuation problems.", origin: "canvas" },
  ];
}

export function sampleMaterials(now = new Date()): ClassMaterial[] {
  const at = now.toISOString();
  const m = (id: string, kind: ClassMaterial["kind"], title: string, text: string, module?: string): ClassMaterial => ({ id, kind, title, text, module, source: kind === "syllabus" ? "Canvas syllabus" : kind === "file" ? "Canvas file" : kind === "announcement" ? "Canvas announcements" : "Canvas page", addedAt: at });
  return [
    m(
      "s-syllabus",
      "syllabus",
      "Syllabus",
      `# FIN 3010 Corporate Finance

Instructor: Prof. R. Alvarez. Text: Berk/DeMarzo/Harford, Fundamentals of Corporate Finance.

## Grading
- Quizzes (best 5 of 6): 20%
- Problem sets: 15%
- Midterm 1: 20%
- Midterm 2: 20%
- Final exam (cumulative): 25%

## Exam schedule
- Midterm 2: ${day(11, now)}, in class, 75 minutes. Covers Modules 3-5 (NPV and IRR, bond valuation, stock valuation). One-page formula sheet provided; bring a financial calculator.
- Final exam: ${day(30, now)}, cumulative, emphasis on Modules 5-6.

## Conventions used in this class
- Bonds pay semiannual coupons unless a question says otherwise. Quote YTM as an APR (2 × the semiannual rate).
- Face value F = $1,000 unless stated.
- Show the timeline for every valuation problem; partial credit depends on it.

## Schedule
- Module 1: Time value of money
- Module 2: Annuities and perpetuities
- Module 3: NPV, IRR and capital budgeting decisions
- Module 4: Bond valuation
- Module 5: Stock valuation
- Module 6: Risk, return and the CAPM`,
    ),
    m(
      "s-ann",
      "announcement",
      "Announcements",
      `## Quiz 4 next week (posted ${day(-1, now)})
Quiz 4 covers Module 4 only: pricing a bond, solving for YTM, and why prices move opposite to yields. Expect at least one semiannual problem and one "premium, discount or par?" question. The formula sheet is NOT provided on quizzes.

## Midterm 2 review session (posted ${day(-3, now)})
Review session the Monday before Midterm 2. The midterm will have one long NPV vs IRR problem (mutually exclusive projects), one bond problem and one dividend discount model problem.`,
    ),
    m(
      "s-mod",
      "module",
      "Course modules (outline)",
      `## Module 3: NPV and IRR
- NPV decision rule (Page)
- Lecture 7 slides: IRR and its pitfalls (File)
- Quiz 3: NPV and IRR (Quiz)
## Module 4: Bond valuation
- Bond pricing notes (Page)
- Lecture 9 slides: bond prices and yields (File)
- Quiz 4: Bond valuation (Quiz)
## Module 5: Stock valuation
- Dividend discount model (Page)`,
    ),
    m(
      "s-npv",
      "page",
      "NPV decision rule",
      `NPV = −C0 + C1/(1+r) + C2/(1+r)^2 + … + CN/(1+r)^N

Rule: accept a project if NPV > 0. For mutually exclusive projects, pick the highest NPV, not the highest IRR.
IRR is the rate that makes NPV = 0. IRR can mislead when projects differ in scale or timing, or when cash flows change sign more than once (multiple IRRs).
Exam tip from Prof. Alvarez: "If NPV and IRR disagree, NPV wins. Say why in one sentence."`,
      "Module 3: NPV and IRR",
    ),
    m(
      "s-bond",
      "page",
      "Bond pricing notes",
      `## Bond terms
Face value F (also par), coupon rate, coupon payment C = coupon rate × F / 2 for semiannual bonds, maturity in years, number of periods N = 2 × years.

## Price of a bond
P = C × [1 − (1 + y/2)^(−N)] / (y/2) + F / (1 + y/2)^N
where y is the yield to maturity quoted as an APR. In this class we always divide the YTM by 2 and double the years for semiannual bonds.

Worked example: 10-year, 6% coupon, F = $1,000, YTM 8%.
C = 0.06 × 1000 / 2 = $30, N = 20, y/2 = 4%.
P = 30 × [1 − 1.04^−20]/0.04 + 1000/1.04^20 = 407.71 + 456.39 = $864.10 (a discount bond).

## Premium, discount, par
- Coupon rate > YTM → price above F (premium)
- Coupon rate < YTM → price below F (discount)
- Coupon rate = YTM → price = F (par)

## Yield to maturity
The YTM is the discount rate that sets the price formula equal to the market price. Solve with the calculator: N, PMT, FV, PV (enter price as negative), compute I/Y, then multiply by 2.`,
      "Module 4: Bond valuation",
    ),
    m(
      "s-l9",
      "file",
      "Lecture 9 slides: bond prices and yields.pdf",
      `## Slide 1
Bond prices and yields

## Slide 2
Prices and yields move in opposite directions
- Yield up → price down
- Yield down → price up

## Slide 3
Interest rate risk
- Longer maturity → more price sensitivity
- Lower coupon → more price sensitivity
- Zero-coupon bonds are the most sensitive for their maturity

## Slide 4
Clean vs dirty price (not on Quiz 4)

## Slide 5
Common mistakes on past quizzes
- Using annual periods for a semiannual bond
- Forgetting to double the semiannual rate to quote YTM
- Entering PV and PMT with the same sign on the calculator`,
      "Module 4: Bond valuation",
    ),
    m(
      "s-ddm",
      "page",
      "Dividend discount model",
      `P0 = Div1 / (rE − g) for a stock whose dividends grow at a constant rate g forever, with rE > g.
Div1 is NEXT year's dividend: Div1 = Div0 × (1 + g).
Total return = dividend yield + capital gain rate = Div1/P0 + g.
Mistake to avoid: plugging in this year's dividend (Div0) instead of Div1.`,
      "Module 5: Stock valuation",
    ),
  ];
}

/** The study guide the offline model "writes" for the sample class. */
export function sampleGuide(now = new Date()): StudyGuide {
  return {
    overview:
      "FIN 3010 values cash flows, bonds and stocks with time value of money. Quiz 4 in a few days is all bond valuation, Midterm 2 adds NPV vs IRR and the dividend discount model, and the final is cumulative.",
    assessments: [
      { id: "a101", title: "Quiz 4: Bond valuation", kind: "quiz", date: day(4, now), weight: "part of quizzes (20%)", format: "10 questions, 40 minutes, calculator, no formula sheet. At least one semiannual problem and one premium/discount/par question.", covers: ["t3", "t4", "t5"] },
      { id: "g1", title: "Midterm 2", kind: "exam", date: day(11, now), weight: "20%", format: "75 minutes, formula sheet provided. One long NPV vs IRR problem, one bond problem, one dividend discount model problem.", covers: ["t1", "t2", "t3", "t4", "t6"] },
      { id: "g2", title: "Final exam", kind: "exam", date: day(30, now), weight: "25%", format: "Cumulative, emphasis on Modules 5-6.", covers: ["t1", "t2", "t3", "t4", "t5", "t6", "t7"] },
    ],
    topics: [
      { id: "t1", name: "NPV decision rule", importance: "high", summary: "Discount every cash flow to today and add them up; accept when NPV > 0.", keyPoints: ["Write the timeline first", "Pick the highest NPV among mutually exclusive projects"], formulas: ["NPV = −C0 + Σ Ct/(1+r)^t"], pitfalls: ["Discounting C0"], sources: ["NPV decision rule"] },
      { id: "t2", name: "IRR and when it misleads", importance: "high", summary: "IRR sets NPV to zero; it can rank projects wrongly when scale or timing differ.", keyPoints: ["If NPV and IRR disagree, NPV wins", "Multiple sign changes can give multiple IRRs"], formulas: [], pitfalls: ["Choosing the higher IRR for mutually exclusive projects"], sources: ["NPV decision rule", "Lecture 7 slides: IRR and its pitfalls"] },
      { id: "t3", name: "Pricing a semiannual coupon bond", importance: "high", summary: "Price = PV of the coupons (an annuity) plus PV of the face value, using y/2 and N = 2 × years.", keyPoints: ["C = coupon rate × F / 2", "N = 2 × years", "Discount at y/2"], formulas: ["P = C × [1 − (1 + y/2)^(−N)] / (y/2) + F / (1 + y/2)^N"], pitfalls: ["Using annual periods for a semiannual bond"], sources: ["Bond pricing notes", "Lecture 9 slides: bond prices and yields.pdf"] },
      { id: "t4", name: "Yield to maturity", importance: "high", summary: "The discount rate that makes the price formula equal the market price, quoted as an APR.", keyPoints: ["Solve for the semiannual rate, then double it", "Calculator: PV negative, PMT and FV positive"], formulas: ["YTM (APR) = 2 × semiannual rate"], pitfalls: ["Forgetting to double", "Same sign for PV and PMT"], sources: ["Bond pricing notes", "Lecture 9 slides: bond prices and yields.pdf"] },
      { id: "t5", name: "Premium, discount, par and interest-rate risk", importance: "medium", summary: "Coupon vs YTM tells you where the price sits relative to face value; prices move opposite to yields, more so for long, low-coupon bonds.", keyPoints: ["Coupon > YTM → premium", "Yield up → price down", "Longer, lower-coupon → more sensitive"], formulas: [], pitfalls: [], sources: ["Bond pricing notes", "Lecture 9 slides: bond prices and yields.pdf"] },
      { id: "t6", name: "Dividend discount model", importance: "high", summary: "A constant-growth stock is worth next year's dividend divided by (rE − g).", keyPoints: ["Div1 = Div0 × (1 + g)", "Requires rE > g", "Return = Div1/P0 + g"], formulas: ["P0 = Div1 / (rE − g)"], pitfalls: ["Using Div0 instead of Div1"], sources: ["Dividend discount model"] },
      { id: "t7", name: "CAPM and the cost of equity", importance: "medium", summary: "Expected return = risk-free rate + beta × market risk premium.", keyPoints: ["Beta measures market risk"], formulas: ["E[R] = rf + β(E[Rm] − rf)"], pitfalls: [], sources: ["Syllabus"] },
    ],
    gaps: ["No slides for Module 6 (CAPM) yet: add them before studying for the final.", "Lecture 7 slides on IRR weren't readable; the guide relies on the NPV page."],
  };
}

const objective = (id: string, text: string) => ({ id, text });

/** The curriculum the offline model "plans" for the sample class: units tagged with the assessments they prepare for. */
export function sampleClassCurriculum(): Curriculum {
  return {
    title: "FIN 3010: Corporate Finance (exam prep)",
    summary: "Be ready for Quiz 4 on bonds, then Midterm 2 and the final, using your instructor's notation and conventions.",
    strategy:
      "Target performances: price a semiannual bond and solve for its YTM under quiz conditions; decide between projects with NPV vs IRR; value a growing stock. Bonds come first because Quiz 4 is in a few days; NPV and the dividend discount model follow for Midterm 2; CAPM is left for the final.",
    modules: [
      {
        id: "m1",
        title: "Bonds (Quiz 4)",
        summary: "Everything Quiz 4 tests, in the class's semiannual convention.",
        units: [
          { id: "m1u1", title: "Pricing a semiannual coupon bond", summary: "Price a bond as an annuity of coupons plus the face value, the way the class does it.", objectives: [objective("m1u1o1", "Compute the coupon payment and number of periods for a semiannual bond"), objective("m1u1o2", "Price a semiannual coupon bond from its coupon rate, maturity and YTM")], prerequisites: [], estimatedMinutes: 30, priority: "core", domain: "math_procedural", assessments: ["a101", "g1", "g2"], alreadyKnown: false },
          { id: "m1u2", title: "Yield to maturity and price behaviour", summary: "Solve for YTM, quote it as an APR, and predict premium, discount or par.", objectives: [objective("m1u2o1", "Solve for a bond's YTM from its price and quote it as an APR"), objective("m1u2o2", "Classify a bond as premium, discount or par and explain how its price moves when yields change")], prerequisites: ["m1u1"], estimatedMinutes: 30, priority: "core", domain: "math_procedural", assessments: ["a101", "g1", "g2"], alreadyKnown: false },
        ],
      },
      {
        id: "m2",
        title: "Capital budgeting and stocks (Midterm 2)",
        summary: "The long NPV vs IRR problem and the dividend discount model problem on Midterm 2.",
        units: [
          { id: "m2u1", title: "NPV vs IRR for mutually exclusive projects", summary: "Rank projects correctly and explain why NPV wins when the rules disagree.", objectives: [objective("m2u1o1", "Compute NPV and IRR for a project from its timeline"), objective("m2u1o2", "Choose between mutually exclusive projects and justify NPV over IRR")], prerequisites: [], estimatedMinutes: 40, priority: "core", domain: "math_procedural", assessments: ["g1", "g2"], alreadyKnown: false },
          { id: "m2u2", title: "The dividend discount model", summary: "Value a constant-growth stock and split its return into dividend yield and growth.", objectives: [objective("m2u2o1", "Value a constant-growth stock with P0 = Div1/(rE − g)"), objective("m2u2o2", "Compute a stock's dividend yield, capital gain rate and total return")], prerequisites: [], estimatedMinutes: 30, priority: "core", domain: "math_procedural", assessments: ["g1", "g2"], alreadyKnown: false },
        ],
      },
      {
        id: "m3",
        title: "Risk and return (final)",
        summary: "CAPM for the cumulative final.",
        units: [
          { id: "m3u1", title: "CAPM and the cost of equity", summary: "Estimate a stock's required return from its beta.", objectives: [objective("m3u1o1", "Compute a stock's expected return with the CAPM")], prerequisites: [], estimatedMinutes: 25, priority: "important", domain: "math_procedural", assessments: ["g2"], alreadyKnown: false },
        ],
      },
    ],
  };
}
