import { z } from "zod";
import type { CourseRequest, Unit } from "./types";

/**
 * Hidden lesson plan: the tutor's answer key and dialogue plan for one unit.
 *
 * Why: in the strongest AI-tutor trials the model was given correct,
 * pre-written step-by-step solutions (Kestin et al. 2025; Bastani et al. 2025,
 * where unaided GPT-4 got the method wrong 42% of the time). AutoTutor's
 * expectation-misconception tailoring adds the other half: a list of the ideas
 * a correct answer must contain and the misconceptions to probe for.
 *
 * A plan is generated once per unit, then checked by an independent second
 * pass that re-solves every problem without seeing the answers; disagreements
 * are corrected or the problem is dropped. It is never shown to the learner.
 */

const ProblemSchema = z.object({
  problem: z.string().describe("A concrete problem or question, set in the learner's goal or field where possible"),
  steps: z.array(z.string()).describe("The worked solution, one step per item, each with its reason"),
  answer: z.string().describe("The final answer, short and checkable"),
});

export const LessonPlanSchema = z.object({
  objectives: z.array(
    z.object({
      id: z.string(),
      expectations: z.array(z.string()).describe("2-5 key ideas a correct, complete explanation of this objective must contain, each one sentence"),
      misconceptions: z
        .array(
          z.object({
            belief: z.string().describe("The specific wrong belief, stated as the learner would hold it"),
            diagnostic: z.string().describe("A question or prediction whose answer reveals whether the learner holds it"),
            repair: z.string().describe("A counterexample or contrast that makes the conflict visible"),
          }),
        )
        .describe("1-3 common misconceptions for this objective"),
      workedExample: ProblemSchema.describe("A fully worked example for introducing the objective"),
      transferProblems: z.array(ProblemSchema).describe("2 problems for the unaided mastery check, different in surface features from the worked example"),
    }),
  ),
});
export type LessonPlan = z.infer<typeof LessonPlanSchema> & { verified?: boolean; createdAt?: string };

export const VerificationSchema = z.object({
  problems: z.array(
    z.object({
      ref: z.string().describe("The problem reference exactly as given, e.g. m1u1o1/worked or m1u1o1/transfer-1"),
      independentAnswer: z.string().describe("Your own final answer, worked out before looking at the key"),
      keyIsCorrect: z.boolean().describe("True if the key's final answer and method are correct"),
      correctedSteps: z.array(z.string()).describe("If the key is wrong: the correct worked steps. Empty if correct."),
      correctedAnswer: z.string().describe("If the key is wrong: the correct final answer. Empty if correct."),
    }),
  ),
});
export type Verification = z.infer<typeof VerificationSchema>;

export const LESSON_PLAN_SYSTEM = `You prepare the hidden lesson plan an expert one-to-one tutor uses to teach one unit. The tutor uses it as an answer key and a map of what to listen for; the learner never sees it.

For each objective write:
- expectations: the 2-5 ideas a correct, complete answer must contain (what the tutor checks the learner says in their own words).
- misconceptions: the 1-3 most common wrong beliefs for this objective among learners at this level, each with a diagnostic question and a repair (a counterexample or contrast that makes the conflict visible, not a restatement of the rule).
- workedExample: one fully worked example, steps with reasons.
- transferProblems: two problems for an unaided mastery check, different in surface details from the worked example (new numbers, context or form), each with worked steps and a short final answer.

Accuracy is the priority. Work every solution carefully step by step and double-check arithmetic, code and facts. For objectives that are conceptual rather than computational, the "answer" is a model explanation and the steps are its key points. Use the learner's goal or field for contexts where natural. Use the objective ids exactly as given.`;

export function lessonPlanUser(request: CourseRequest, unit: Unit, objectiveIds: string[]): string {
  const objectives = unit.objectives.filter((o) => objectiveIds.includes(o.id)).map((o) => `- [${o.id}] ${o.text}`).join("\n");
  return `Course: ${request.topic} (learner: ${request.currentLevel} → ${request.targetLevel}${request.goal ? `; goal: ${request.goal}` : ""})
Unit ${unit.id}: ${unit.title}: ${unit.summary}
Objectives:
${objectives}`;
}

export const VERIFY_SYSTEM = `You check a tutor's answer key. For each problem, first solve it yourself, independently and carefully, step by step. Only then compare with the key's answer.
- keyIsCorrect = true only if the key's final answer is right and its method is sound.
- If the key is wrong, give the corrected steps and answer. If the problem itself is ambiguous or flawed, set keyIsCorrect = false and leave correctedAnswer empty.
Return one entry per problem, using the ref exactly as given.`;

/** The problems of a plan with stable refs, for the verifier. */
export function planProblems(plan: LessonPlan) {
  return plan.objectives.flatMap((o) => [
    { ref: `${o.id}/worked`, objectiveId: o.id, p: o.workedExample },
    ...o.transferProblems.map((p, i) => ({ ref: `${o.id}/transfer-${i + 1}`, objectiveId: o.id, p })),
  ]);
}

export function verifyUser(plan: LessonPlan): string {
  return planProblems(plan)
    .map(({ ref, p }) => `<problem ref="${ref}">\n${p.problem}\n<key>\n${p.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\nAnswer: ${p.answer}\n</key>\n</problem>`)
    .join("\n\n");
}

/**
 * Apply the verifier's findings: correct wrong keys, drop transfer problems the
 * verifier found flawed with no correction. A wrong worked example with no
 * correction is dropped by keeping the first sound transfer problem in its place.
 */
export function applyVerification(plan: LessonPlan, v: Verification): { plan: LessonPlan; corrected: number; dropped: number } {
  const byRef = new Map(v.problems.map((p) => [p.ref, p]));
  let corrected = 0;
  let dropped = 0;
  const fix = (ref: string, p: z.infer<typeof ProblemSchema>) => {
    const check = byRef.get(ref);
    if (!check || check.keyIsCorrect) return p;
    if (check.correctedAnswer.trim()) {
      corrected++;
      return { ...p, steps: check.correctedSteps.length ? check.correctedSteps : p.steps, answer: check.correctedAnswer };
    }
    dropped++;
    return null;
  };
  const objectives = plan.objectives.map((o) => {
    const transfer = o.transferProblems.map((p, i) => fix(`${o.id}/transfer-${i + 1}`, p)).filter((p): p is NonNullable<typeof p> => !!p);
    const worked = fix(`${o.id}/worked`, o.workedExample) ?? transfer.shift() ?? o.workedExample;
    return { ...o, workedExample: worked, transferProblems: transfer };
  });
  return { plan: { ...plan, objectives, verified: true }, corrected, dropped };
}

/** The block the tutor reads (hidden from the learner). */
export function lessonPlanBrief(plan: LessonPlan, objectiveIds: string[]): string {
  const parts = plan.objectives
    .filter((o) => objectiveIds.includes(o.id))
    .map((o) => {
      const prob = (label: string, p: z.infer<typeof ProblemSchema>) => `${label}: ${p.problem}\n  Solution: ${p.steps.join(" → ")}\n  Answer: ${p.answer}`;
      return [
        `[${o.id}]`,
        `Expectations (the learner must say these in their own words): ${o.expectations.map((e) => `\n  - ${e}`).join("")}`,
        `Misconceptions to probe: ${o.misconceptions.map((m) => `\n  - ${m.belief} | diagnose: ${m.diagnostic} | repair: ${m.repair}`).join("")}`,
        prob("Worked example", o.workedExample),
        ...o.transferProblems.map((p, i) => prob(`Transfer problem ${i + 1}`, p)),
      ].join("\n");
    });
  return parts.join("\n\n");
}
