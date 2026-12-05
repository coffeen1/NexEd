import type { Lesson, Scene } from "../engine/lesson";

/**
 * Demo lesson for the sample class's first unit, written the way a real
 * class-grounded lesson reads: it follows the instructor's semiannual
 * convention, formula and worked example, and names the class sources.
 * Every multiple-choice key is option 0, as the fake item checker expects.
 */

const scene = (layout: Scene["layout"], heading: string, items: string[], narration: string, extra: Partial<Scene> = {}): Scene => ({ layout, heading, items, rightItems: [], labels: [], beats: [], narration, ...extra });

export const SAMPLE_BOND_LESSON: Lesson = {
  title: "Pricing a semiannual coupon bond (Quiz 4)",
  hook: "A 10-year bond pays a 6% coupon, but the market wants 8%. Will it sell for more or less than its $1,000 face value, and by roughly how much? Guess before you start.",
  sections: [
    {
      id: "s1",
      heading: "Coupons and periods, the class's way",
      objectiveIds: ["m1u1o1"],
      explainer: [
        scene("title", "Semiannual bonds", ["FIN 3010 convention"], "Your syllabus sets one rule for every bond problem: coupons are paid twice a year unless the question says otherwise. Everything in this lesson follows that rule."),
        scene("steps", "Turn the bond into periods", ["C = coupon rate × F ÷ 2", "N = 2 × years", "Rate per period = y ÷ 2"], "Halve the annual coupon to get each payment, double the years to count the periods, and halve the yield to get the rate per period."),
        scene("highlight", "10-year, 6%, F = $1,000", ["C = $30, N = 20, y/2 = 4%", "the example from your bond notes"], "For the bond in your notes: thirty dollars every six months, twenty payments, discounted at four percent per period."),
      ],
      body: `Your class prices bonds with **semiannual coupons** unless a question says otherwise (syllabus, "Conventions used in this class"). So before any formula, convert the bond into six-month periods:

- **Coupon payment** C = coupon rate × F ÷ 2
- **Number of periods** N = 2 × years to maturity
- **Rate per period** = YTM ÷ 2 (the YTM is quoted as an APR)

**Worked example** (from *Bond pricing notes*): 10 years, 6% coupon, F = $1,000, YTM 8%.

| Input | Calculation | Value |
|---|---|---|
| C | 0.06 × 1,000 ÷ 2 | $30 |
| N | 2 × 10 | 20 |
| y/2 | 8% ÷ 2 | 4% |

The most common mistake on past quizzes (*Lecture 9 slides*, slide 5) is using annual periods for a semiannual bond: $60, 10 periods and 8%. That gives a different, wrong price.`,
      check: {
        kind: "choice",
        prompt: "A 7-year bond has a 5% coupon and F = $1,000. Using the class convention, what are C and N?",
        options: ["C = $25, N = 14", "C = $50, N = 7", "C = $25, N = 7", "C = $50, N = 14"],
        correctIndex: 0,
        explanation: "Semiannual: C = 0.05 × 1,000 ÷ 2 = $25 and N = 2 × 7 = 14. $50 and 7 periods is the annual setup the slides warn about.",
        keyPoints: [],
      },
    },
    {
      id: "s2",
      heading: "The price formula",
      objectiveIds: ["m1u1o2"],
      explainer: [
        scene("flow", "Two pieces of value", ["Coupons: an annuity", "+ Face value: one payment", "= Price"], "A bond is two things: a stream of equal coupons, which is an annuity, and one face-value payment at the end. Price them separately and add."),
        scene("highlight", "Your class's formula", ["P = C × [1 − (1 + y/2)^(−N)] / (y/2) + F / (1 + y/2)^N", "from Bond pricing notes"], "This is the formula exactly as your notes write it. The first part is the present value of the coupons; the second is the present value of the face value."),
        scene("steps", "Work the example", ["30 × [1 − 1.04^−20] / 0.04 = 407.71", "1,000 / 1.04^20 = 456.39", "P = $864.10"], "Thirty dollars over twenty periods at four percent is worth about four hundred and eight dollars today. The thousand at the end is worth about four fifty-six. Together: eight sixty-four ten."),
        scene("compare", "Why below $1,000?", ["Coupon 6%", "pays less than the market wants"], "The bond pays six percent when the market wants eight, so buyers only take it at a discount.", { rightItems: ["YTM 8%", "price falls until the return is 8%"], labels: ["Bond pays", "Market wants"] }),
      ],
      body: `The price is the present value of everything the bond pays, discounted at the rate per period:

**P = C × [1 − (1 + y/2)^(−N)] / (y/2) + F / (1 + y/2)^N**

The first term values the coupons (an annuity of C for N periods); the second values the face value paid at maturity.

**Worked example** (continued): C = $30, N = 20, y/2 = 0.04.

1. Coupons: 30 × [1 − 1.04^−20] / 0.04 = 30 × 13.5903 = **$407.71**
2. Face value: 1,000 / 1.04^20 = 1,000 / 2.1911 = **$456.39**
3. Price: 407.71 + 456.39 = **$864.10**

The price is below face value because the coupon rate (6%) is below the YTM (8%): a **discount bond**. On your calculator: N = 20, I/Y = 4, PMT = 30, FV = 1,000, compute PV (it shows −864.10).`,
      check: {
        kind: "choice",
        prompt: "A 2-year bond has an 8% coupon, F = $1,000 and a YTM of 6%. What is its price?",
        options: ["$1,037.17", "$1,036.67", "$962.83", "$1,000.00"],
        correctIndex: 0,
        explanation: "C = $40, N = 4, y/2 = 3%: 40 × [1 − 1.03^−4]/0.03 + 1,000/1.03^4 = 148.68 + 888.49 = $1,037.17, a premium because 8% > 6%. $1,036.67 comes from annual periods ($80, 2 periods, 6%).",
        keyPoints: [],
      },
    },
  ],
  takeaways: [
    "In this class, bonds pay semiannual coupons unless told otherwise: C = coupon rate × F ÷ 2, N = 2 × years, rate = YTM ÷ 2.",
    "Price = PV of the coupons (an annuity) + PV of the face value.",
    "Coupon rate below YTM means a discount price; above means a premium.",
    "The classic quiz mistake is using annual periods for a semiannual bond.",
  ],
  quiz: [
    { id: "q1", objectiveId: "m1u1o1", prompt: "A 15-year bond with a 4% coupon and F = $1,000. Which inputs do you use?", options: ["C = $20, N = 30, rate = YTM ÷ 2", "C = $40, N = 15, rate = YTM", "C = $20, N = 15, rate = YTM ÷ 2", "C = $40, N = 30, rate = YTM ÷ 2"], correctIndex: 0, explanation: "Halve the coupon, double the years, halve the yield." },
    { id: "q2", objectiveId: "m1u1o2", prompt: "A 5-year, 7% coupon bond (F = $1,000) has a YTM of 7%. What is its price?", options: ["$1,000.00", "$1,041.58", "$960.44", "$1,070.00"], correctIndex: 0, explanation: "When the coupon rate equals the YTM, the bond prices at par: $1,000." },
  ],
};
