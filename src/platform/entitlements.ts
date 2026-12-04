import type { UsagePurpose } from "../engine/usage";

/** The learner's plan doesn't cover this AI call (out of credits, trial ended...). */
export class QuotaExceededError extends Error {}

/**
 * Billing port. The engine asks before every AI call; usage is recorded
 * afterwards in the course usage ledger. Self-hosted: unlimited (you pay your
 * own provider). Hosted: back this with the subscription state that payment
 * webhooks write (plan, period, credits used) and throw QuotaExceededError
 * when a call isn't covered.
 */
export interface Entitlements {
  authorize(learnerId: string, purpose: UsagePurpose): Promise<void>;
}

export class Unlimited implements Entitlements {
  async authorize(): Promise<void> {}
}

/**
 * A simple hosted policy: a monthly budget in US dollars of estimated AI cost
 * per learner. `spentThisMonth` reads from wherever usage is aggregated.
 */
export class MonthlyBudget implements Entitlements {
  constructor(
    private readonly budgetUsd: (learnerId: string) => Promise<number>,
    private readonly spentThisMonth: (learnerId: string) => Promise<number>,
  ) {}

  async authorize(learnerId: string, purpose: UsagePurpose): Promise<void> {
    const [budget, spent] = await Promise.all([this.budgetUsd(learnerId), this.spentThisMonth(learnerId)]);
    // Let a learner finish a session they started: reviews and profile updates always run.
    if (purpose === "review" || purpose === "profile") return;
    if (spent >= budget) throw new QuotaExceededError("You've used this month's tutoring allowance. Upgrade your plan or wait for it to reset.");
  }
}
