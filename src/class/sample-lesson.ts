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
  hook: "A 10-year bond pays a 6% coupon, but the market wants 8%. Will it sell for more or less than its $1,000 face value, and by roughly how much?",
  overview: `A bond is a loan you can buy and sell: the issuer promises fixed **coupon** payments and the **face value** back at maturity. Its price is simply what those promised payments are worth today. That's the time-value-of-money idea from earlier in the course, applied to a real security, and it's what Quiz 4 tests.

Pricing bonds matters beyond the quiz: it explains why bond prices fall when interest rates rise, and the same "present value of promised cash flows" logic values loans, leases and later, stocks.

Your class has one convention that changes every answer: **coupons are paid twice a year unless a question says otherwise** (syllabus). This lesson has two parts:

1. **Coupons and periods, the class's way**: turning a bond into six-month periods.
2. **The price formula**: valuing the coupons and the face value, and why the price lands above or below $1,000.`,
  keyTerms: [
    { term: "Face value (F)", definition: "The amount repaid at maturity, usually $1,000." },
    { term: "Coupon rate", definition: "The annual interest the bond pays, as a percentage of face value." },
    { term: "Yield to maturity (YTM)", definition: "The annual return the market requires on the bond, quoted as an APR." },
    { term: "Discount / premium bond", definition: "A bond priced below / above face value, because its coupon rate is below / above the YTM." },
  ],
  connections: `The two parts form one procedure for every bond question on Quiz 4: **convert to semiannual periods, then price the coupons as an annuity and the face value as a single payment, and add.** The comparison of coupon rate with YTM then tells you before you calculate whether the answer should be above or below $1,000, a quick check that catches most mistakes.

This is the annuity and lump-sum present value you learned in the time value of money unit, applied twice. Next, the course uses the same formula backwards to find a bond's YTM from its price, and to see how much prices move when rates change (interest rate risk).`,
  sections: [
    {
      id: "s1",
      heading: "Coupons and periods, the class's way",
      objectiveIds: ["m1u1o1"],
      keyIdea: "Your class pays coupons twice a year, so halve the coupon and the yield and double the years before pricing any bond.",
      explainer: [
        scene("title", "Semiannual bonds", ["FIN 3010 convention"], "Your syllabus sets one rule for every bond problem: coupons are paid twice a year unless the question says otherwise. Everything in this lesson follows that rule."),
        scene("steps", "Turn the bond into periods", ["C = coupon rate × F ÷ 2", "N = 2 × years", "Rate per period = y ÷ 2"], "Halve the annual coupon to get each payment, double the years to count the periods, and halve the yield to get the rate per period."),
        scene("highlight", "10-year, 6%, F = $1,000", ["C = $30, N = 20, y/2 = 4%", "the example from your bond notes"], "For the bond in your notes: thirty dollars every six months, twenty payments, discounted at four percent per period."),
      ],
      body: `A bond's terms are quoted in annual numbers: a "6% coupon, 10-year bond with an 8% yield". But most bonds in the US actually pay interest **every six months**, and your class prices bonds that way unless a question says otherwise (syllabus, "Conventions used in this class"). So the first job in any bond problem is to translate the annual quotes into **six-month periods**, because the present-value formulas work period by period.

Three conversions do it:

- **Coupon payment per period:** C = coupon rate × F ÷ 2. A 6% coupon on $1,000 is $60 a year, paid as two $30 payments.
- **Number of periods:** N = 2 × years to maturity. Ten years of semiannual payments is 20 payments.
- **Rate per period:** YTM ÷ 2. The YTM is quoted as an annual percentage rate (APR), so an 8% YTM means 4% per six-month period.

Why does the convention matter so much? Because getting money sooner is worth more. Half of each year's coupon arrives six months early, and discounting at the six-month rate over twice as many periods gives a slightly different, and correct, price. Use annual periods on a semiannual bond and every number in the formula is off, even though the setup "looks" fine. That's exactly why it's the most common mistake on past quizzes (*Lecture 9 slides*, slide 5).`,
      workedExample: {
        title: "Setting up the bond from your notes",
        problem: "From *Bond pricing notes*: a 10-year bond, 6% coupon, F = $1,000, YTM 8%. Find C, N and the rate per period.",
        steps: [
          { work: "C = 0.06 × $1,000 ÷ 2 = **$30**", why: "The annual coupon ($60) is split into two semiannual payments." },
          { work: "N = 2 × 10 = **20**", why: "Two payments a year for ten years." },
          { work: "Rate per period = 8% ÷ 2 = **4%**", why: "The quoted YTM is an annual rate; each period is half a year." },
        ],
        result: "**C = $30, N = 20, y/2 = 4%.** The annual setup ($60, 10 periods, 8%) is the version the slides warn against.",
      },
      analogy: "It's like a salary quoted per year but paid twice a month: to plan your budget you work with the per-paycheck amount and the number of paychecks, not the annual figure. The analogy stops at interest: with bonds you also have to halve the rate, which has no salary equivalent.",
      pitfalls: [
        "Using annual periods for a semiannual bond ($60, 10 periods, 8%).",
        "Halving the coupon but forgetting to halve the YTM (or double N): all three conversions go together.",
      ],
      inPractice: "US Treasury and most corporate bonds pay semiannually, so this is how bond prices you see quoted are actually computed.",
      check: null,
    },
    {
      id: "s2",
      heading: "The price formula",
      objectiveIds: ["m1u1o2"],
      keyIdea: "A bond's price is the present value of its coupons (an annuity) plus the present value of its face value.",
      explainer: [
        scene("flow", "Two pieces of value", ["Coupons: an annuity", "+ Face value: one payment", "= Price"], "A bond is two things: a stream of equal coupons, which is an annuity, and one face-value payment at the end. Price them separately and add."),
        scene("highlight", "Your class's formula", ["P = C × [1 − (1 + y/2)^(−N)] / (y/2) + F / (1 + y/2)^N", "from Bond pricing notes"], "This is the formula exactly as your notes write it. The first part is the present value of the coupons; the second is the present value of the face value."),
        scene("steps", "Work the example", ["30 × [1 − 1.04^−20] / 0.04 = 407.71", "1,000 / 1.04^20 = 456.39", "P = $864.10"], "Thirty dollars over twenty periods at four percent is worth about four hundred and eight dollars today. The thousand at the end is worth about four fifty-six. Together: eight sixty-four ten."),
        scene("compare", "Why below $1,000?", ["Coupon 6%", "pays less than the market wants"], "The bond pays six percent when the market wants eight, so buyers only take it at a discount.", { rightItems: ["YTM 8%", "price falls until the return is 8%"], labels: ["Bond pays", "Market wants"] }),
      ],
      body: `A bond's price is the **present value of everything it promises to pay**, discounted at the market's required return. A bond promises two kinds of cash flow, and you already know how to value each:

1. **The coupons**: the same payment C every period for N periods. That's an **annuity**, so you use the annuity present-value formula.
2. **The face value**: one payment F at the very end. That's a **single lump sum**, so you discount it N periods.

Add them and you have your class's formula (*Bond pricing notes*):

**P = C × [1 − (1 + y/2)^(−N)] / (y/2) + F / (1 + y/2)^N**

Here y/2 is the rate per period from Part 1. The bracketed part is the annuity factor: how many dollars today one dollar per period is worth.

Before calculating, you can already predict the answer's direction. If the bond's **coupon rate equals the YTM**, it pays exactly what the market requires, so it sells at **par** ($1,000). If the **coupon rate is below the YTM**, the bond pays less than the market wants; nobody will pay full price, so the price falls until a buyer earning the coupons *plus* the gain from buying cheap gets the YTM. That's a **discount bond**. If the coupon rate is above the YTM, buyers compete for the generous coupons and push the price above $1,000: a **premium bond**.

This is also why bond prices fall when interest rates rise: the coupons are fixed, so when the market's required return goes up, the present value of those fixed payments goes down.`,
      workedExample: {
        title: "Pricing the 10-year, 6% bond at an 8% YTM",
        problem: "Continue with C = $30, N = 20, y/2 = 4%, F = $1,000. What is the price?",
        steps: [
          { work: "Predict: coupon 6% < YTM 8%, so the price should be **below $1,000**", why: "A quick direction check catches setup errors before they cost points." },
          { work: "Coupons: 30 × [1 − 1.04^−20] / 0.04 = 30 × 13.5903 = **$407.71**", why: "Present value of an annuity of $30 for 20 periods at 4%." },
          { work: "Face value: 1,000 / 1.04^20 = 1,000 / 2.1911 = **$456.39**", why: "Present value of the single $1,000 payment, 20 periods away." },
          { work: "Price = 407.71 + 456.39 = **$864.10**", why: "The bond is worth the sum of what its two kinds of payment are worth today." },
          { work: "Calculator: N = 20, I/Y = 4, PMT = 30, FV = 1,000, CPT PV → −864.10", why: "The calculator does both pieces at once; the minus sign just means you pay it." },
        ],
        result: "**$864.10**, a discount bond, as predicted. That answers the hook: below face value, by about $136.",
      },
      analogy: "Think of a gift card that pays you $30 every six months for ten years plus $1,000 at the end. If you could earn 4% per half-year elsewhere, you'd only pay what those payments are worth to you at that return. The analogy breaks down because bonds can be resold before maturity at a price that changes with rates; a gift card can't.",
      pitfalls: [
        "Forgetting the face value term and pricing only the coupons.",
        "Using the coupon rate instead of the YTM to discount. The coupon rate sets the payments; the YTM sets the discount rate.",
        "Getting a premium when the coupon rate is below the YTM: if the direction contradicts your prediction, recheck the setup.",
      ],
      inPractice: "When you read that \"bond prices fell as yields rose\", this formula is the reason: fixed coupons discounted at a higher rate are worth less today.",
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
