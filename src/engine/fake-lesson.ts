import type { Lesson, Scene } from "./lesson";
import { boardNarration, type Beat } from "./board";

/**
 * Demo lessons for the offline model (`NEXED_FAKE_LLM=1`), written by hand so
 * the demo shows what a real lesson looks like. Every multiple-choice key is
 * option 0, as the fake item checker expects; the quality gate then shuffles
 * the options like it does for real lessons.
 */

const scene = (layout: Scene["layout"], heading: string, items: string[], narration: string, extra: Partial<Scene> = {}): Scene => ({
  layout,
  heading,
  items,
  rightItems: [],
  labels: [],
  beats: [],
  narration,
  ...extra,
});

/** A whiteboard scene: its narration is its beats' sentences, so the pre-recorded audio still matches. */
const beat = (say: string, action: Beat["action"], id = "", text = "", target = "", to = ""): Beat => ({ say, action, id, text, target, to });
const board = (heading: string, beats: Beat[]): Scene => scene("board", heading, [], boardNarration(beats), { beats });

const NOI: Lesson = {
  title: "Net operating income: what a property earns on its own",
  hook: "Two identical buildings sit side by side. One is owned outright, the other has a big mortgage. Which one earns more? Hold your guess; you'll know by the end.",
  sections: [
    {
      id: "s1",
      heading: "From rent to NOI",
      objectiveIds: ["m1u1o1"],
      explainer: [
        scene("title", "Net operating income", ["What the property itself earns"], "Every valuation in real estate starts with one number: net operating income, or NOI. Let's build it from scratch."),
        board("Building NOI", [
          beat("Start with the rent you'd collect if every unit were full.", "write", "a", "Potential rent (every unit full)"),
          beat("Take off vacancy and bad debt", "write", "b", "− Vacancy & bad debt"),
          beat("to get what you actually collect.", "underline", "", "", "b"),
          beat("Then subtract the costs of running the building.", "write", "c", "− Operating expenses"),
          beat("What's left is NOI.", "formula", "d", "= NOI"),
        ]),
        scene("compare", "What counts as an operating expense?", ["Property taxes", "Insurance", "Repairs & maintenance", "Management, utilities"], "Operating expenses are the costs any owner would pay to keep the building running. Mortgage payments, big renovations and income tax are not on that list.", {
          rightItems: ["Mortgage payments", "Capital improvements", "Owner's income tax", "Depreciation"],
          labels: ["In NOI", "Not in NOI"],
        }),
        scene("highlight", "The formula", ["NOI = Income − Operating expenses", "before financing and taxes"], "So the formula is short: income minus operating expenses. Learn which costs belong in it, and you can read any deal."),
      ],
      body: `**Net operating income (NOI)** is what a property earns in a year from operating it, before any financing or income taxes.

To get there:

1. **Potential gross income**: rent if every unit were leased all year.
2. Subtract **vacancy and credit loss** (empty units, tenants who don't pay) to get **effective gross income**.
3. Subtract **operating expenses**: property taxes, insurance, repairs, management, utilities the owner pays.

**Worked example.** A 10-unit building rents each unit for $1,000 a month.

| Step | Calculation | Amount |
|---|---|---|
| Potential gross income | 10 × $1,000 × 12 | $120,000 |
| Vacancy (5%) | 5% × $120,000 | −$6,000 |
| Effective gross income | | $114,000 |
| Operating expenses | taxes, insurance, repairs, management | −$45,000 |
| **NOI** | | **$69,000** |

Notice what is *not* in the table: the mortgage payment. That's on purpose, and it's the next section.`,
      check: {
        kind: "choice",
        prompt: "A building collects $200,000 in rent after vacancy. It pays $60,000 in operating expenses and $50,000 in mortgage payments. What is its NOI?",
        options: ["$140,000", "$90,000", "$150,000", "$200,000"],
        correctIndex: 0,
        explanation: "NOI is effective income minus operating expenses: $200,000 − $60,000 = $140,000. The $50,000 mortgage is financing, not an operating expense, so $90,000 is the tempting wrong answer.",
        keyPoints: [],
      },
    },
    {
      id: "s2",
      heading: "Why debt stays out of NOI",
      objectiveIds: ["m1u1o2"],
      explainer: [
        scene("compare", "Same building, two owners", ["Owner A: paid cash", "NOI $69,000"], "Picture the same building owned by two people. One paid cash, the other borrowed most of the price. The building, its tenants and its costs are identical.", {
          rightItems: ["Owner B: big mortgage", "NOI $69,000"],
          labels: ["No loan", "With loan"],
        }),
        scene("bullets", "Financing is the owner's choice", ["Property: rents, costs", "Owner: loan, taxes", "NOI measures the property"], "How much someone borrows is a choice the owner makes, not a feature of the building. NOI measures the building, so both owners have the same NOI."),
        board("Where debt shows up", [
          beat("Debt still matters.", "node", "n", "NOI"),
          beat("It shows up one line lower:", "node", "c", "Cash flow before tax"),
          beat("subtract the loan payments from NOI", "arrow", "", "− debt service", "n", "c"),
          beat("and you get the owner's cash flow.", "circle", "", "", "c"),
        ]),
      ],
      body: `NOI leaves out financing because it is meant to measure **the property, not the owner**.

Two buyers could buy the same building, one with cash and one with an 80% loan. The rents, vacancy and running costs are identical, so the building performs identically. If NOI included mortgage payments, the same building would appear to earn two different amounts depending on who owned it, and you couldn't compare it with other buildings.

Debt still matters to the owner. It appears in the next line down:

- **NOI − debt service = cash flow before tax**

That is why lenders and appraisers start from NOI: it lets them compare buildings fairly, then layer each owner's financing on top.`,
      check: {
        kind: "recall",
        prompt: "In your own words: why would including mortgage payments in NOI make it useless for comparing buildings?",
        options: [],
        correctIndex: 0,
        explanation: "Because financing depends on the owner, not the building. The same property would show a different NOI under each buyer, so NOI would stop describing the property itself.",
        keyPoints: ["Financing is the owner's choice, not a feature of the property", "The same building would show different NOIs under different owners", "Debt service comes after NOI, giving cash flow before tax"],
      },
    },
  ],
  takeaways: [
    "NOI is income after vacancy minus operating expenses, before financing and income taxes.",
    "Operating expenses include taxes, insurance, repairs, management and owner-paid utilities.",
    "Mortgage payments, capital improvements, depreciation and income tax are not operating expenses.",
    "NOI measures the property, so the same building has the same NOI whoever owns it and however it's financed.",
    "Cash flow before tax is NOI minus debt service.",
  ],
  quiz: [
    {
      id: "q1",
      objectiveId: "m1u1o1",
      prompt: "A 20-unit building rents units at $800 a month with 10% vacancy and $70,000 of operating expenses. What is its NOI?",
      options: ["$102,800", "$122,000", "$192,000", "$172,800"],
      correctIndex: 0,
      explanation: "Potential rent is 20 × $800 × 12 = $192,000. After 10% vacancy that's $172,800, minus $70,000 of expenses = $102,800.",
    },
    {
      id: "q2",
      objectiveId: "m1u1o1",
      prompt: "Which of these reduces a property's NOI?",
      options: ["A rise in property insurance premiums", "Refinancing into a larger loan", "A new roof paid for as a capital improvement", "The owner's higher income tax bracket"],
      correctIndex: 0,
      explanation: "Insurance is an operating expense. Loans, capital improvements and the owner's taxes sit outside NOI.",
    },
    {
      id: "q3",
      objectiveId: "m1u1o2",
      prompt: "An investor pays off the mortgage on a building. What happens to its NOI?",
      options: ["It stays the same", "It rises by the old mortgage payment", "It falls because the investor lost leverage", "It depends on the interest rate"],
      correctIndex: 0,
      explanation: "NOI excludes financing, so paying off the loan changes the owner's cash flow, not the property's NOI.",
    },
  ],
};

const CAP: Lesson = {
  title: "Cap rates: turning income into value",
  hook: "A building earns $75,000 a year. Is it worth $750,000 or $1.5 million? What else would you need to know?",
  sections: [
    {
      id: "s1",
      heading: "What a cap rate is",
      objectiveIds: ["m1u2o1"],
      explainer: [
        scene("title", "The capitalization rate", ["Income as a share of price"], "A cap rate tells you how much income a property produces for each dollar of price."),
        scene("highlight", "The formula", ["Cap rate = NOI ÷ Value", "Value = NOI ÷ Cap rate"], "Divide NOI by the price and you get the cap rate. Flip it around, and if you know the market cap rate, you can value any building from its NOI."),
        board("Worked example", [
          beat("Say similar buildings trade at a six percent cap rate.", "write", "a", "NOI $75,000 · market cap rate 6%"),
          beat("Seventy-five thousand divided by point zero six", "formula", "b", "Value = 75,000 ÷ 0.06"),
          beat("gives one point two five million dollars.", "formula", "c", "= $1,250,000"),
        ]),
      ],
      body: `The **capitalization rate (cap rate)** is a property's NOI divided by its value:

- **Cap rate = NOI ÷ Value**, so **Value = NOI ÷ Cap rate**.

Investors read market cap rates from recent sales of similar buildings, then apply them to the property in front of them.

**Worked example.** A building has NOI of $75,000. Comparable buildings sold at a 6% cap rate.

1. Value = NOI ÷ cap rate
2. = $75,000 ÷ 0.06
3. = **$1,250,000**

Always use NOI here, not rent and not cash flow after the mortgage.`,
      check: {
        kind: "choice",
        prompt: "A building with NOI of $90,000 is in a market where similar buildings trade at a 7.5% cap rate. What is it worth?",
        options: ["$1,200,000", "$675,000", "$1,500,000", "$6,750,000"],
        correctIndex: 0,
        explanation: "$90,000 ÷ 0.075 = $1,200,000. Multiplying instead of dividing ($90,000 × 0.075 = $6,750) is the classic slip.",
        keyPoints: [],
      },
    },
    {
      id: "s2",
      heading: "Higher cap rate, lower value",
      objectiveIds: ["m1u2o1"],
      explainer: [
        scene("compare", "Same NOI, different cap rates", ["Cap 5%", "$100k ÷ 0.05", "= $2.0M"], "Keep NOI fixed at one hundred thousand. At a five percent cap rate the building is worth two million.", {
          rightItems: ["Cap 8%", "$100k ÷ 0.08", "= $1.25M"],
          labels: ["Low cap rate", "High cap rate"],
        }),
        scene("bullets", "Why", ["Higher risk → higher cap rate", "Higher cap rate → lower price", "Cap rate ≈ required yield"], "A higher cap rate means buyers demand more income per dollar, usually because they see more risk. Demanding more income per dollar means paying fewer dollars."),
      ],
      body: `Because value = NOI ÷ cap rate, **a higher cap rate means a lower value** for the same income.

| NOI | Cap rate | Value |
|---|---|---|
| $100,000 | 5% | $2,000,000 |
| $100,000 | 8% | $1,250,000 |

Think of the cap rate as the yield buyers require. Riskier properties (weaker location, older building, shaky tenants) need a higher yield to attract buyers, so they trade at higher cap rates and lower prices.`,
      check: {
        kind: "choice",
        prompt: "Market cap rates for offices rise from 6% to 7% while a building's NOI stays the same. What happens to its value?",
        options: ["It falls by about 14%", "It rises by about 17%", "It falls by exactly 1%", "It doesn't change, since NOI didn't change"],
        correctIndex: 0,
        explanation: "Value = NOI ÷ cap rate, so value scales with 6/7 ≈ 0.857, a fall of about 14%. Rising cap rates push values down.",
        keyPoints: [],
      },
    },
  ],
  takeaways: [
    "Cap rate = NOI ÷ value, so value = NOI ÷ cap rate.",
    "Market cap rates come from recent sales of similar properties.",
    "For the same NOI, a higher cap rate means a lower value.",
    "Higher perceived risk means buyers demand a higher cap rate.",
  ],
  quiz: [
    {
      id: "q1",
      objectiveId: "m1u2o1",
      prompt: "A retail center has NOI of $240,000 and comparable sales at an 8% cap rate. What's its value?",
      options: ["$3,000,000", "$1,920,000", "$19,200,000", "$2,400,000"],
      correctIndex: 0,
      explanation: "$240,000 ÷ 0.08 = $3,000,000.",
    },
    {
      id: "q2",
      objectiveId: "m1u2o1",
      prompt: "A buyer pays $2,000,000 for a building with NOI of $110,000. What cap rate did they pay?",
      options: ["5.5%", "18.2%", "11%", "4.5%"],
      correctIndex: 0,
      explanation: "Cap rate = NOI ÷ price = $110,000 ÷ $2,000,000 = 5.5%.",
    },
  ],
};

/** A lesson for any other unit, built from its objectives so the demo stays clickable. */
function generic(unitTitle: string, objectives: { id: string; text: string }[]): Lesson {
  return {
    title: unitTitle,
    hook: `Before you start: what do you already know about ${unitTitle.toLowerCase()}? Make a guess; the lesson will check it.`,
    sections: objectives.map((o, i) => ({
      id: `s${i + 1}`,
      heading: o.text,
      objectiveIds: [o.id],
      explainer: [
        scene("title", o.text, [unitTitle], `This part covers one idea: ${o.text.toLowerCase()}.`),
        scene("steps", "How it works", ["Name the idea", "See it worked", "Try it yourself"], "In a real course this explainer walks through the idea with a worked example. This is demo content."),
      ],
      body: `**Demo content.** With an AI connected, this section explains *${o.text.toLowerCase()}* with a worked example tailored to your goal.`,
      check: {
        kind: "choice" as const,
        prompt: `Demo check for “${o.text}”: pick “I read the section”.`,
        options: ["I read the section", "I skipped it", "Not sure"],
        correctIndex: 0,
        explanation: "In a real lesson, this explains why the right answer is right and the tempting one is wrong.",
        keyPoints: [],
      },
    })),
    takeaways: objectives.map((o) => o.text),
    quiz: objectives.map((o, i) => ({
      id: `q${i + 1}`,
      objectiveId: o.id,
      prompt: `Demo question on “${o.text}”: pick the first option.`,
      options: ["Correct", "Wrong", "Also wrong"],
      correctIndex: 0,
      explanation: "Demo explanation.",
    })),
  };
}

export function fakeLesson(user: string): Lesson {
  const unitId = user.match(/^Unit (\S+):/m)?.[1];
  const title = user.match(/^Unit \S+: (.+?): /m)?.[1] ?? "This unit";
  const objectives = [...user.matchAll(/^- \[([^\]]+)\] (.+)$/gm)].map((m) => ({ id: m[1], text: m[2] }));
  if (unitId === "m1u1") return structuredClone(NOI);
  if (unitId === "m1u2") return structuredClone(CAP);
  return generic(title, objectives);
}
