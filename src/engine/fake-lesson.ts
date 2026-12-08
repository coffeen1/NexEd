import { demoQuestion, fallbackQuestion } from "./fake-questions";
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
  overview: `Every serious conversation about a property's value, whether it's a bank deciding on a loan, an appraiser writing a report or an investor comparing deals, starts from one number: **net operating income (NOI)**. NOI answers a simple question: *if you strip away who owns this building and how they paid for it, how much money does the building itself produce in a year?*

That question matters because buildings are bought for their income. Once you can measure a property's income cleanly, you can compare a small apartment block with a big one, price a building from its income (that's the next unit, cap rates), and judge whether a loan is safe.`,
  keyTerms: [
    { term: "Potential gross income (PGI)", definition: "The rent a property would collect in a year if every unit were leased and every tenant paid." },
    { term: "Vacancy and credit loss", definition: "Income lost to empty units and tenants who don't pay." },
    { term: "Effective gross income (EGI)", definition: "What the property actually collects: PGI minus vacancy and credit loss." },
    { term: "Operating expenses", definition: "The recurring costs of running the property: taxes, insurance, repairs, management, owner-paid utilities." },
    { term: "Net operating income (NOI)", definition: "EGI minus operating expenses: what the property earns before financing and income taxes." },
    { term: "Debt service", definition: "The owner's loan payments (interest and principal) over the year." },
  ],
  connections: `Put the two parts together and you have one clean picture: **NOI measures the property; everything about the owner comes after it.** Rents and running costs go above the NOI line. Loans, the owner's income tax and big one-off upgrades go below it.

That separation is what makes the next unit possible. Because NOI is the same whoever owns the building, investors can compare NOI with price across many sales and read off a market **cap rate**, then use it to value a building from its NOI. Later, when you study loans, you'll come back to this lesson: lenders size a loan by how comfortably NOI covers debt service.

The idea to carry forward: *start from the building's own income, then layer on the owner's choices.*`,
  sections: [
    {
      id: "s1",
      heading: "From rent to NOI",
      objectiveIds: ["m1u1o1"],
      keyIdea: "NOI is the rent a building actually collects minus the costs of running it, before any loan payments or income tax.",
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
      body: `### What NOI measures

Think of a rental building as a small business. Money comes in as rent; money goes out to keep the place running. **Net operating income (NOI)** is what's left over in a year from *operating* the property, before anything to do with how it was paid for and before the owner's income taxes.

### Building NOI line by line

You build NOI from the top down, and each line answers a question.

**1. What could it earn?** Start with **potential gross income (PGI)**: the rent you'd collect if every unit were leased all year and every tenant paid. It's a ceiling, not a forecast.

**2. What will it actually collect?** Real buildings have empty units between tenants and the occasional tenant who doesn't pay. Subtract an allowance for **vacancy and credit loss**, usually a percentage of PGI based on the local market (5% is common for stable apartments). What's left is **effective gross income (EGI)**. If the property has other income, such as parking or laundry, it's added here too.

**3. What does it cost to run?** Subtract the **operating expenses**: the recurring costs any owner would pay to keep the building working and leased. The usual ones are property taxes, insurance, repairs and maintenance, property management, and utilities the owner pays.

What's left is NOI:

**NOI = Effective gross income − Operating expenses**

### Deciding what counts as an expense

The hard part isn't the arithmetic; it's deciding what counts as an operating expense. The test is: *would any owner pay this, every year, just to run the building?* Property taxes and insurance pass. A mortgage payment fails, because it depends on how this owner chose to buy. A new roof fails too: it's a one-off **capital improvement** that lasts decades, so it's tracked separately rather than knocking one year's NOI down. Depreciation and the owner's income tax are accounting and personal-tax items, not costs of running the building.`,
      workedExample: {
        title: "NOI for a 10-unit building",
        problem: "A 10-unit building rents each unit for $1,000 a month. The market vacancy rate is 5%. Operating expenses (taxes, insurance, repairs, management) total $45,000 a year. The owner also pays $38,000 a year on a mortgage. What is the NOI?",
        steps: [
          { work: "PGI = 10 units × $1,000 × 12 months = **$120,000**", why: "Start from the most the building could earn if it were always full." },
          { work: "Vacancy = 5% × $120,000 = **$6,000**", why: "Real buildings have gaps between tenants; the market rate is the best estimate." },
          { work: "EGI = $120,000 − $6,000 = **$114,000**", why: "This is what the property can actually expect to collect." },
          { work: "NOI = $114,000 − $45,000 = **$69,000**", why: "Subtract only the costs of running the building." },
          { work: "The $38,000 mortgage is **not** subtracted.", why: "Loan payments depend on the owner's financing, not on the building." },
        ],
        result: "NOI is **$69,000**. Sanity check: expenses are about 39% of EGI, a normal range for apartments (roughly 35-50%), so the number is plausible.",
      },
      analogy: "NOI is like a shop's operating profit: sales minus the costs of running the shop (rent, staff, stock). Whether the shop's owner has a car loan or a mortgage on their house doesn't change how well the shop itself does. The analogy breaks down on vacancy: a shop's lost sales aren't usually estimated as a fixed percentage up front.",
      pitfalls: [
        "Subtracting the mortgage payment. It's financing, not an operating expense; it comes after NOI.",
        "Starting from potential rent and forgetting vacancy. A building is almost never 100% full all year.",
        "Expensing a big capital improvement (a new roof, new elevators) in one year. It's tracked separately as a capital expenditure.",
      ],
      inPractice: "When you look at a listing, the broker's \"pro forma\" NOI is your starting point. Rebuild it yourself: brokers often use optimistic rents, low vacancy or leave out management fees, and each of those inflates NOI and the asking price.",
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
      keyIdea: "NOI measures the building, not the owner, so how the purchase was paid for never changes it.",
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
      body: `### Same building, two owners

The rule that NOI leaves out financing isn't an accounting quirk. It follows from what NOI is *for*: measuring **the property, not the owner**.

Imagine two buyers purchase identical buildings next door to each other. Owner A pays cash. Owner B puts 20% down and borrows the rest. The buildings have the same tenants, the same rents, the same vacancy and the same running costs. In every way that describes the *building*, they perform identically.

Now suppose NOI did include mortgage payments. Owner A's building would show a high NOI and Owner B's a much lower one, even though nothing about the buildings differs. Worse, if Owner A later took out a loan, the building's "income" would suddenly drop without a single tenant leaving. A measure that changes when nothing about the property changes is useless for comparing properties, and comparing properties is exactly what investors, lenders and appraisers need to do.

### Where debt shows up instead

So NOI stops before financing. Debt still matters enormously to the owner; it just appears on the **next line down**:

**NOI − Debt service = Cash flow before tax (CFBT)**

This gives you two numbers with two jobs. NOI describes the building and drives its value. Cash flow before tax describes this owner's deal: how much cash they actually pocket after paying the bank. Two owners of identical buildings have the same NOI but can have very different cash flows.

Lenders rely on the same separation. They look at NOI and ask how comfortably it covers the loan payments. That ratio, the **debt service coverage ratio**, is something you'll meet in the financing units.`,
      workedExample: {
        title: "Same building, two owners",
        problem: "Two identical buildings each have NOI of $69,000. Owner A paid cash. Owner B has a loan with annual payments of $38,000. What is each building's NOI, and what is each owner's cash flow before tax?",
        steps: [
          { work: "NOI for both buildings = **$69,000**", why: "Rents, vacancy and operating costs are identical, and NOI ignores financing." },
          { work: "Owner A: CFBT = $69,000 − $0 = **$69,000**", why: "No loan means no debt service to subtract." },
          { work: "Owner B: CFBT = $69,000 − $38,000 = **$31,000**", why: "Debt service comes off after NOI, giving this owner's cash flow." },
        ],
        result: "Same NOI ($69,000), different cash flows ($69,000 vs $31,000). The building is equally good; the owners' deals differ. (Owner B also invested far less cash up front, which is why borrowing can still make sense.)",
      },
      analogy: "Two people earn the same salary at the same job. One has a big mortgage and one rents. Their salaries are identical; their take-home cash after housing differs. NOI is the salary; cash flow before tax is what's left after the mortgage. The analogy stops at taxes: a salary is quoted before income tax, and NOI is too, but property taxes (unlike income tax) do come out of NOI.",
      pitfalls: [
        "Thinking a paid-off building \"earns more\". Its NOI is the same; only the owner's cash flow is higher.",
        "Confusing property taxes (an operating expense, in NOI) with the owner's income tax (not in NOI).",
      ],
      inPractice: "When you compare deals, compare NOI to price first to see which building is the better asset. Only then model your own loan to see what cash flow you'd actually get; a great building can still be a bad deal with the wrong financing.",
      check: null,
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
  overview: `In the last unit you learned to measure what a building earns on its own: its NOI. This unit answers the question every buyer and seller cares about next: **what is that income worth?**

The tool for that is the **capitalization rate**, or cap rate. It links a property's income to its price, so you can read value from what similar buildings have sold for. It's the single most quoted number in commercial real estate: brokers advertise it, investors screen deals with it, and appraisers use it in almost every valuation.`,
  keyTerms: [
    { term: "Capitalization rate (cap rate)", definition: "A property's NOI divided by its value or price: the income it produces per dollar of price." },
    { term: "Comparable sales (comps)", definition: "Recent sales of similar properties, used to find the market cap rate." },
    { term: "Direct capitalization", definition: "Valuing a property by dividing one year's NOI by a market cap rate." },
    { term: "Required yield", definition: "The return buyers demand for the risk they take on; higher risk means a higher required yield." },
  ],
  connections: `The two parts are one relationship seen from two sides: **Value = NOI ÷ Cap rate**. The first part uses it to turn income into a price; the second shows that, because the cap rate sits underneath the line, anything that raises it (more risk, higher interest rates) pushes value down.

This builds directly on NOI: a cap rate is only meaningful if the NOI is measured properly, before financing. If someone's NOI includes the mortgage, or ignores vacancy, the value you calculate from it is wrong by the same amount.

Later units refine this picture. Direct capitalization uses one year's income; discounted cash flow analysis values every future year separately, which matters when income is expected to change. The idea to carry forward: *a property's value is its income divided by the return buyers require.*`,
  sections: [
    {
      id: "s1",
      heading: "What a cap rate is",
      objectiveIds: ["m1u2o1"],
      keyIdea: "A cap rate is income per dollar of price, so dividing NOI by the market's cap rate gives a building's value.",
      explainer: [
        scene("title", "The capitalization rate", ["Income as a share of price"], "A cap rate tells you how much income a property produces for each dollar of price."),
        scene("highlight", "The formula", ["Cap rate = NOI ÷ Value", "Value = NOI ÷ Cap rate"], "Divide NOI by the price and you get the cap rate. Flip it around, and if you know the market cap rate, you can value any building from its NOI."),
        board("Worked example", [
          beat("Say similar buildings trade at a six percent cap rate.", "write", "a", "NOI $75,000 · market cap rate 6%"),
          beat("Seventy-five thousand divided by point zero six", "formula", "b", "Value = 75,000 ÷ 0.06"),
          beat("gives one point two five million dollars.", "formula", "c", "= $1,250,000"),
        ]),
      ],
      body: `### Income per dollar of price

Back to the hook: a building earns $75,000 a year. Is that worth $750,000 or $1.5 million? On its own, you can't say. You need to know what buyers are paying for income like this *right now*, in this market, for this kind of building. The cap rate is how the market expresses that.

The **capitalization rate (cap rate)** is a property's NOI divided by its value (or the price paid for it):

**Cap rate = NOI ÷ Value**

Read it as *income per dollar of price*. A 6% cap rate means the building produces $6 of NOI a year for every $100 a buyer pays. It's like the yield on a bond or the dividend yield on a stock: the annual income you get for what you pay, before any financing.

### Valuing a building with comps

Rearrange the formula and it becomes a valuation tool:

**Value = NOI ÷ Cap rate**

This is called **direct capitalization**. The steps are always the same. First, measure the property's NOI (last unit). Second, find the **market cap rate**: look at recent sales of similar buildings (**comparable sales**, or comps), and for each one divide its NOI by its sale price. If similar apartment buildings nearby sold at 5.8%, 6.0% and 6.3%, the market rate is about 6%. Third, divide your property's NOI by that rate.

### Why it works, and two cautions

Why does this work? Because buyers of similar buildings demand similar returns. If comparable buildings give buyers 6% on their money, a buyer won't accept much less for yours, and a seller won't take much less than a 6%-yield price either.

Two cautions. Cap rates only work with **NOI**: not gross rent and not cash flow after the mortgage. And comps must be genuinely comparable: same property type, similar location, age and quality.`,
      workedExample: {
        title: "Valuing a building from comps",
        problem: "A building has NOI of $75,000. Three similar buildings recently sold: one with NOI $60,000 for $1,000,000, one with NOI $90,000 for $1,500,000, and one with NOI $48,000 for $800,000. What is the building worth?",
        steps: [
          { work: "Comp cap rates: 60,000 ÷ 1,000,000 = 6.0%; 90,000 ÷ 1,500,000 = 6.0%; 48,000 ÷ 800,000 = 6.0%", why: "Each comp's cap rate is its NOI divided by its sale price." },
          { work: "Market cap rate ≈ **6%**", why: "Similar buildings trade at similar yields, so their cap rates tell you what buyers require." },
          { work: "Value = $75,000 ÷ 0.06", why: "Direct capitalization: divide NOI by the market cap rate. Divide, don't multiply." },
          { work: "Value = **$1,250,000**", why: "This is the price at which a buyer would earn the market's 6% on NOI." },
        ],
        result: "About **$1,250,000**. Check: $1,250,000 × 6% = $75,000, the building's NOI. So of the hook's two guesses, neither is right at a 6% market; $1.5 million would be right only if buyers accepted a 5% yield.",
      },
      analogy: "A cap rate works like the interest rate on a savings account, run backwards. If a bank pays 5%, an account that pays you $500 a year must hold $10,000. If buildings like yours yield 6%, a building that pays $75,000 a year must be worth $1.25 million. The analogy breaks down on risk: a savings account's income is nearly guaranteed, a building's NOI is not, which is why cap rates differ between properties.",
      pitfalls: [
        "Multiplying NOI by the cap rate instead of dividing. If your \"value\" is smaller than the NOI, you multiplied.",
        "Using gross rent or post-mortgage cash flow instead of NOI.",
        "Using comps that aren't comparable (a new downtown office to value an old suburban one).",
      ],
      inPractice: "Listings quote a cap rate on the asking price. Recompute it with your own NOI: if the broker's NOI is optimistic, the real cap rate you'd be buying at is lower than advertised.",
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
      keyIdea: "For the same income, a higher cap rate means a lower value, and riskier buildings trade at higher cap rates.",
      explainer: [
        scene("compare", "Same NOI, different cap rates", ["Cap 5%", "$100k ÷ 0.05", "= $2.0M"], "Keep NOI fixed at one hundred thousand. At a five percent cap rate the building is worth two million.", {
          rightItems: ["Cap 8%", "$100k ÷ 0.08", "= $1.25M"],
          labels: ["Low cap rate", "High cap rate"],
        }),
        scene("bullets", "Why", ["Higher risk → higher cap rate", "Higher cap rate → lower price", "Cap rate ≈ required yield"], "A higher cap rate means buyers demand more income per dollar, usually because they see more risk. Demanding more income per dollar means paying fewer dollars."),
      ],
      body: `### The relationship runs backwards

Because the cap rate sits *under* the line in **Value = NOI ÷ Cap rate**, the relationship runs backwards: **for the same NOI, a higher cap rate means a lower value**, and a lower cap rate means a higher one.

| NOI | Cap rate | Value |
|---|---|---|
| $100,000 | 5% | $2,000,000 |
| $100,000 | 6% | $1,666,667 |
| $100,000 | 8% | $1,250,000 |

### Why buyers demand more

The intuition comes from thinking of the cap rate as the **yield buyers require**. If buyers want 8% on their money, they'll pay less for each dollar of income than buyers who are happy with 5%. Same income, smaller price.

Why would buyers require more? Mainly **risk**. Income that might shrink is worth less than income that's secure. A building in a weak location, an older property needing work, or one dependent on a single shaky tenant all carry more risk, so buyers demand a higher yield and they trade at higher cap rates. A new building leased long-term to a strong tenant trades at a low cap rate because its income is dependable.

### When the whole market moves

Cap rates also move with the wider market. When interest rates rise, safer investments like bonds pay more, so buyers demand more from property too. Cap rates drift up, and values fall even if every building's NOI stays exactly the same. That's how property values can drop without a single tenant leaving.

Because the effect is a ratio, small changes in cap rates cause big changes in value: going from 5% to 6% cuts value by about a sixth.`,
      workedExample: {
        title: "When market cap rates rise",
        problem: "An office building has NOI of $420,000. Last year similar offices traded at a 6% cap rate; this year, after interest rates rose, they trade at 7%. NOI hasn't changed. How much has the building's value changed?",
        steps: [
          { work: "Last year: $420,000 ÷ 0.06 = **$7,000,000**", why: "Value at the old market cap rate." },
          { work: "This year: $420,000 ÷ 0.07 = **$6,000,000**", why: "Same NOI, divided by the new, higher cap rate." },
          { work: "Change = $6,000,000 − $7,000,000 = **−$1,000,000** (−14.3%)", why: "Value scales with 6/7 ≈ 0.857: a one-point rise in the cap rate removes about a seventh of the value." },
        ],
        result: "The building lost **$1 million (about 14%)** of value with no change in its income. That's why investors watch interest rates and cap rate trends, not just rents.",
      },
      analogy: "It's like buying a bond: when market interest rates rise, existing bonds with fixed payments fall in price, because buyers now want a higher yield from the same payments. A building's NOI behaves like those payments. The analogy stops at income: a bond's coupon is fixed, while a building's NOI can grow, which a single-year cap rate doesn't capture.",
      pitfalls: [
        "Thinking a higher cap rate is simply \"better\". It means a higher yield for the buyer, but usually because the income is riskier, and it means a lower value for the seller.",
        "Treating a one-point change as small. Going from 6% to 7% cuts value by about 14%.",
      ],
      inPractice: "If you hold a property while market cap rates rise, its value falls even with steady rent. Lenders re-check values when you refinance, so rising cap rates can shrink the loan you can get.",
      check: null,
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
    hook: `Where does ${unitTitle.toLowerCase()} show up in real life? This lesson starts from the big picture.`,
    overview: `**Demo content.** With an AI connected, this is the big picture for *${unitTitle}*: what it is about, why it matters for your goal, and how it fits with the rest of your course.`,
    keyTerms: [],
    connections: "**Demo content.** With an AI connected, this ties the parts together and links them to the rest of your course.",
    sections: objectives.map((o, i) => ({
      id: `s${i + 1}`,
      heading: o.text,
      objectiveIds: [o.id],
      keyIdea: `Demo content: the one idea of this part, in a sentence.`,
      explainer: [
        scene("title", o.text, [unitTitle], `This part covers one idea: ${o.text.toLowerCase()}.`),
        scene("steps", "How it works", ["Name the idea", "See it worked", "Try it yourself"], "In a real course this explainer walks through the idea with a worked example. This is demo content."),
      ],
      body: `**Demo content.** With an AI connected, this part explains *${o.text.toLowerCase()}* the way a good textbook and lecturer would: the idea in plain words, why it works, the key formula or structure, and how it connects to what you already know.`,
      workedExample: {
        title: "Demo worked example",
        problem: "With an AI connected, a realistic problem from your goal appears here.",
        steps: [
          { work: "Set up the problem", why: "Each step shows what is done and why." },
          { work: "Apply the idea", why: "The reason for every step is spelled out." },
        ],
        result: "The answer, and what it means.",
      },
      analogy: "",
      pitfalls: ["Demo: the common mistakes people make with this idea appear here."],
      inPractice: "",
      check: i > 0 ? null : {
        kind: "choice" as const,
        prompt: (demoQuestion(o.text) ?? fallbackQuestion(o.text)).prompt,
        options: [...(demoQuestion(o.text) ?? fallbackQuestion(o.text)).options],
        correctIndex: 0,
        explanation: "In a real lesson, this explains why the right answer is right and the tempting one is wrong.",
        keyPoints: [],
      },
    })),
    takeaways: objectives.map((o) => o.text),
    quiz: objectives.map((o, i) => {
      const q = demoQuestion(o.text) ?? fallbackQuestion(o.text);
      return { id: `q${i + 1}`, objectiveId: o.id, prompt: q.prompt, options: [...q.options], correctIndex: 0, explanation: q.explanation };
    }),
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
