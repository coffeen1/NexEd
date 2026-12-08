/**
 * Real-looking demo questions for the offline model (demo mode), matched to an
 * objective by its wording. The correct answer is always first: the app shuffles
 * options before showing them, and the offline solver answers 0.
 */
export type DemoQuestion = { prompt: string; options: [string, string, string, string]; explanation: string };

const BANK: { match: RegExp; q: DemoQuestion }[] = [
  {
    match: /T-12|calculate NOI|NOI from income/i,
    q: {
      prompt: "A building collects $210,000 in rent a year. Operating costs are $70,000 and the mortgage payments are $60,000. What is its NOI?",
      options: ["$140,000", "$80,000", "$210,000", "$150,000"],
      explanation: "NOI = rent collected − operating costs = $210,000 − $70,000. Mortgage payments are financing, not operating, so they stay out.",
    },
  },
  {
    match: /debt service is excluded/i,
    q: {
      prompt: "Two identical buildings sit side by side. One is owned outright, the other has a large mortgage. How do their NOIs compare?",
      options: ["They are the same, because NOI ignores how the building is financed", "The mortgaged one is lower, because loan payments are an expense", "The mortgaged one is higher, because leverage raises income", "You can't tell without the interest rate"],
      explanation: "NOI describes the building, not the owner. Financing changes the owner's cash flow, not the property's NOI.",
    },
  },
  {
    match: /cap rate/i,
    q: {
      prompt: "A property has an NOI of $90,000 and similar buildings trade at a 6% cap rate. What is it worth?",
      options: ["$1,500,000", "$540,000", "$5,400,000", "$1,060,000"],
      explanation: "Value = NOI ÷ cap rate = $90,000 ÷ 0.06 = $1,500,000.",
    },
  },
  {
    match: /DSCR|loan size/i,
    q: {
      prompt: "NOI is $120,000 and the lender requires a DSCR of at least 1.25. What is the most annual debt service the loan can have?",
      options: ["$96,000", "$150,000", "$120,000", "$80,000"],
      explanation: "DSCR = NOI ÷ debt service, so max debt service = $120,000 ÷ 1.25 = $96,000.",
    },
  },
  {
    match: /2008|CMBS/i,
    q: {
      prompt: "What made the 2008 commercial mortgage (CMBS) crisis so severe?",
      options: ["Loose underwriting, pooled into securities sold widely", "Interest rates jumped to 20% almost overnight", "Banks stopped accepting cash for loan payments", "Property taxes doubled across the whole US"],
      explanation: "Aggressive underwriting plus securitisation meant falling income hit many investors at once.",
    },
  },
  {
    match: /depreciation/i,
    q: {
      prompt: "A rental building (not the land) cost $275,000. Residential property is depreciated over 27.5 years. What is the yearly depreciation?",
      options: ["$10,000", "$27,500", "$7,563", "$2,750"],
      explanation: "$275,000 ÷ 27.5 = $10,000 a year.",
    },
  },
  {
    match: /coupon payment and number of periods/i,
    q: {
      prompt: "A 10-year bond has a $1,000 face value and a 6% coupon paid semiannually. What are the coupon payment C and the number of periods N?",
      options: ["C = $30, N = 20", "C = $60, N = 10", "C = $30, N = 10", "C = $60, N = 20"],
      explanation: "Semiannual: C = 6% × $1,000 ÷ 2 = $30, and N = 10 years × 2 = 20 periods.",
    },
  },
  {
    match: /price a semiannual coupon bond/i,
    q: {
      prompt: "A semiannual bond has a coupon rate equal to its YTM. What is its price as a share of face value?",
      options: ["Exactly 100% (par)", "Above 100% (premium)", "Below 100% (discount)", "It depends on the maturity"],
      explanation: "When coupon rate = YTM, the coupons exactly pay the required return, so the bond prices at par.",
    },
  },
  {
    match: /YTM from its price|quote it as an APR/i,
    q: {
      prompt: "Solving a semiannual bond's cash flows gives a yield of 3.5% per six months. How is its YTM quoted?",
      options: ["7%", "3.5%", "7.12%", "1.75%"],
      explanation: "Bond YTMs are quoted as APRs: the per-period yield times 2.",
    },
  },
  {
    match: /premium, discount or par/i,
    q: {
      prompt: "A bond's coupon rate is 5% and market yields are 7%. What is it trading at, and what happens to its price if yields fall?",
      options: ["A discount, and its price rises", "A premium, and its price falls", "Par, and its price stays the same", "A discount, and its price falls"],
      explanation: "Coupon below yield means a discount. Prices move opposite to yields, so falling yields raise the price.",
    },
  },
  {
    match: /Compute NPV and IRR/i,
    q: {
      prompt: "A project costs $1,000 today and pays $1,100 in one year. The cost of capital is 5%. What are its NPV and IRR?",
      options: ["NPV ≈ $47.62, IRR = 10%", "NPV = $100, IRR = 5%", "NPV ≈ $47.62, IRR = 5%", "NPV = $50, IRR = 10%"],
      explanation: "NPV = −1,000 + 1,100/1.05 ≈ 47.62. IRR solves 1,100/(1+r) = 1,000, so r = 10%.",
    },
  },
  {
    match: /mutually exclusive/i,
    q: {
      prompt: "Project A has the higher IRR, project B the higher NPV. You can only do one. Which do you pick?",
      options: ["B, because NPV is the value added in dollars", "A, because a higher IRR is always better", "Whichever one costs less to start today", "Neither, because the two rules disagree"],
      explanation: "For mutually exclusive projects, take the highest NPV. IRR can mislead when size or timing differs.",
    },
  },
  {
    match: /constant-growth stock|Div1/i,
    q: {
      prompt: "A stock will pay a $2.00 dividend next year, growing 4% a year forever. Investors require 10%. What is it worth today?",
      options: ["$33.33", "$20.00", "$50.00", "$34.67"],
      explanation: "P0 = Div1 ÷ (rE − g) = $2.00 ÷ (0.10 − 0.04) = $33.33.",
    },
  },
  {
    match: /dividend yield/i,
    q: {
      prompt: "You buy a stock at $50. Over the year it pays a $2 dividend and rises to $53. What is your total return?",
      options: ["10%", "6%", "4%", "16%"],
      explanation: "Dividend yield = 2/50 = 4%, capital gain = 3/50 = 6%, total = 10%.",
    },
  },
  {
    match: /CAPM/i,
    q: {
      prompt: "The risk-free rate is 3%, the market's expected return is 9% and a stock's beta is 1.5. What is its expected return under the CAPM?",
      options: ["12%", "13.5%", "9%", "16.5%"],
      explanation: "r = 3% + 1.5 × (9% − 3%) = 12%.",
    },
  },
];

/** A demo question for an objective, or null when the bank has none. */
export function demoQuestion(objectiveText: string): DemoQuestion | null {
  return BANK.find((b) => b.match.test(objectiveText))?.q ?? null;
}

/**
 * Fallback for objectives the bank doesn't know (e.g. a unit added by "adjust my plan"):
 * pick which goal belongs to this unit.
 */
export function fallbackQuestion(objectiveText: string): DemoQuestion {
  return {
    prompt: "Which of these is a goal of this unit?",
    options: [objectiveText, "Memorise definitions without using them", "Pick a career path in the field", "Choose which study software to use"],
    explanation: `This unit's goal: ${objectiveText}.`,
  };
}
