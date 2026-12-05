import { z } from "zod";
import type { CourseRequest, Unit } from "./types";
import { BeatSchema, boardNarration, repairBeats } from "./board";

/**
 * The readable, watchable lesson for one unit: short segments, each with a
 * narrated animated explainer, a written explanation and an embedded check the
 * learner must answer before moving on, then a free-recall "brain dump" and an
 * end-of-lesson quiz. The tutor session that follows does the transfer check.
 *
 * Why this shape (see docs/LEARNING-SCIENCE.md, "Lessons"):
 * - Segmenting: learner-paced chunks beat one continuous stream (Mayer & Pilegard).
 * - Interpolated tests: questions between segments of a video lecture cut mind
 *   wandering and raise final test scores (Szpunar, Khan & Schacter 2013).
 * - Testing effect: retrieval with feedback beats re-reading (Roediger &
 *   Karpicke 2006); free recall is the strongest form (Karpicke & Blunt 2011).
 * - Multimedia + modality: words with visuals beat words alone, and narration
 *   beats on-screen text over the same visual; so the explainer speaks and the
 *   screen shows keywords and structure, with captions off by default when the
 *   narration plays (redundancy principle).
 * - Pretesting: a question before teaching primes attention to what matters
 *   (Richland, Kornell & Kao 2009), so each lesson opens with a hook question.
 * - Feedback that explains why (Butler, Godbole & Marsh 2013), not just right/wrong.
 *
 * The lesson reuses the unit's verified worked example (lesson-plan.ts) so the
 * reading and the tutor's answer key agree, and it never uses the plan's
 * transfer problems: those stay unseen for the tutor's unaided mastery check.
 */

export const SCENE_LAYOUTS = ["title", "bullets", "steps", "compare", "flow", "highlight", "board"] as const;
export type SceneLayout = (typeof SCENE_LAYOUTS)[number];

export const SceneSchema = z.object({
  layout: z
    .enum(SCENE_LAYOUTS)
    .describe(
      "title: heading plus one subtitle in items[0]. bullets: 2-4 short keyword phrases. steps: 2-5 numbered steps of a method or worked example, one line each. compare: two columns, items = left column, rightItems = right column, labels = [left label, right label]. flow: 2-5 boxes joined by arrows (a process or cause and effect). highlight: one big number, formula or term in items[0] with a short caption in items[1]. board: a whiteboard the narrator draws on while talking, built from `beats` (items empty); best for worked examples, calculations, derivations and cause-and-effect diagrams.",
    ),
  heading: z.string().describe("On-screen heading, under 8 words"),
  items: z.array(z.string()).describe("On-screen text for the layout: keywords and short phrases, never full sentences of narration"),
  rightItems: z.array(z.string()).describe("compare only: the right column. Empty for other layouts."),
  labels: z.array(z.string()).describe("compare only: [left label, right label]. Empty for other layouts."),
  narration: z
    .string()
    .describe("What the narrator says while this scene is on screen: 1-3 short spoken sentences, under 45 words. Explains the visual; does not read its text aloud word for word. board: the beats' sentences joined in order."),
  beats: z
    .array(BeatSchema)
    .describe("board only: 3-10 beats, each one spoken sentence plus the drawing that happens as it is said, building the picture step by step. Empty for other layouts."),
});
export type Scene = z.infer<typeof SceneSchema>;

export const CheckSchema = z.object({
  kind: z
    .enum(["choice", "recall"])
    .describe("choice: multiple choice applying the idea. recall: the learner answers in their own words, then compares with the key points."),
  prompt: z.string().describe("The question. Asks the learner to apply, predict or explain, not to recognise a sentence from the text."),
  options: z.array(z.string()).describe("choice: 3-4 options, wrong ones drawn from real misconceptions. recall: empty."),
  correctIndex: z.number().int().describe("choice: 0-based index of the right option. recall: 0."),
  explanation: z.string().describe("Feedback shown after answering: why the right answer is right and why the most tempting wrong answer is wrong (choice), or a model answer (recall). 1-3 sentences."),
  keyPoints: z.array(z.string()).describe("recall: 2-4 points a complete answer contains. choice: empty."),
});
export type Check = z.infer<typeof CheckSchema>;

export const LessonSectionSchema = z.object({
  id: z.string().describe("Short id like s1"),
  heading: z.string(),
  objectiveIds: z.array(z.string()).describe("Ids of the objectives this section teaches"),
  explainer: z.array(SceneSchema).describe("3-6 scenes of a short narrated explainer (about 45-90 seconds) for this section's core idea"),
  body: z
    .string()
    .describe(
      "The written explanation in Markdown, 120-300 words: the idea, why it is true, and a concrete example (worked step by step for procedures). Plain, direct sentences; bold the one or two key terms; use a list or small table where it helps. No headings.",
    ),
  check: CheckSchema.describe("The question that stops the learner after this section, answered before they can continue"),
});
export type LessonSection = z.infer<typeof LessonSectionSchema>;

export const QuizItemSchema = z.object({
  id: z.string().describe("Short id like q1"),
  objectiveId: z.string(),
  prompt: z.string(),
  options: z.array(z.string()).describe("3-4 options, wrong ones from real misconceptions; no 'all/none of the above'"),
  correctIndex: z.number().int(),
  explanation: z.string().describe("Why the right answer is right, 1-2 sentences"),
});
export type QuizItem = z.infer<typeof QuizItemSchema>;

export const LessonSchema = z.object({
  title: z.string(),
  hook: z.string().describe("A short question or puzzle to think about before the lesson, which the lesson then answers (1-2 sentences)"),
  sections: z.array(LessonSectionSchema).describe("2-5 sections, one main idea each, in teaching order"),
  takeaways: z.array(z.string()).describe("3-6 one-sentence key takeaways, shown after the learner's own recall attempt"),
  quiz: z.array(QuizItemSchema).describe("End-of-lesson quiz: 1-2 application questions per objective, new situations rather than repeats of the section checks"),
});
export type Lesson = z.infer<typeof LessonSchema> & { createdAt?: string };

export const LESSON_SYSTEM = `You write the lesson a learner reads and watches before working with their tutor on one unit. It must teach the material well on its own: clear, concrete, accurate and short. It is not a textbook chapter; it is the minimum explanation a capable learner needs, segmented, with questions that make them think.

Structure:
- hook: one question or puzzle the learner can try before being taught; the lesson answers it.
- sections: 2-5, each one main idea, in the order they build. Cover every objective. Each section has:
  - explainer: a 3-6 scene narrated animated explainer. The screen shows structure (keywords, steps, a comparison, a flow, one big formula); the narration explains it in speech. Never put narration sentences on screen and never just read the screen aloud. Start with a scene that frames the idea and end with one that lands it. For a worked example, calculation, derivation or cause-and-effect chain, use one "board" scene: the narrator writes each line, draws boxes and arrows, and circles or crosses out things exactly as they talk about them (one beat per sentence; refer only to ids already drawn).
  - body: the written explanation with a concrete example. For procedures, work the example step by step with the reason for each step. Explain why, not just what.
  - check: one question the learner must answer before the next section. Make it require applying or explaining the idea just taught (predict an outcome, pick the right method for a new case, spot the error). Use kind "recall" (explain in your own words) for at least one section when the unit is conceptual. Choice distractors come from the misconceptions in the lesson plan.
- takeaways: 3-6 sentences the learner compares against their own recall at the end.
- quiz: 1-2 questions per objective, in situations the lesson didn't show, each with a short explanation.

Accuracy matters more than style: work every number and check every fact. If a lesson plan is given, use its worked example(s) in the bodies and its misconceptions for distractors and checks, and do NOT use its transfer problems anywhere (they are kept unseen for the tutor's mastery check). Use the learner's goal or field for examples where natural. Use objective ids exactly as given. Write for the learner's level: define a term the first time it appears.`;

export function lessonUser(request: CourseRequest, unit: Unit, planBrief: string | null): string {
  const objectives = unit.objectives.map((o) => `- [${o.id}] ${o.text}`).join("\n");
  return `Course: ${request.topic} (learner: ${request.currentLevel} → ${request.targetLevel}${request.goal ? `; goal: ${request.goal}` : ""}${request.background ? `; background: ${request.background}` : ""})
Unit ${unit.id}: ${unit.title}: ${unit.summary}${unit.domain ? `\nKind of material: ${unit.domain}` : ""}
Objectives:
${objectives}${planBrief ? `\n\n<lesson_plan note="the tutor's verified answer key; use the worked examples and misconceptions, never the transfer problems">\n${planBrief}\n</lesson_plan>` : ""}`;
}

/** A board scene speaks its beats; any other layout carries no beats. A board with nothing to draw falls back to bullets. */
export function repairScene(scene: Scene): Scene {
  if (scene.layout !== "board") return { ...scene, beats: [] };
  const beats = repairBeats(scene.beats ?? []);
  if (!beats.some((b) => b.action !== "none")) return { ...scene, layout: scene.items.length ? "bullets" : "title", beats: [] };
  return { ...scene, items: [], rightItems: [], labels: [], beats, narration: boardNarration(beats) };
}

/** Keep the lesson usable whatever the model returned: valid ids, sane scenes, one check per section. */
export function repairLesson(lesson: Lesson, unit: Unit): Lesson {
  const valid = new Set(unit.objectives.map((o) => o.id));
  const sections = lesson.sections
    .filter((s) => s.body.trim())
    .map((s, i) => {
      const check = { ...s.check };
      const choiceBroken = check.kind === "choice" && (check.options.length < 2 || check.correctIndex < 0 || check.correctIndex >= check.options.length);
      if (choiceBroken) Object.assign(check, { kind: "recall", options: [], correctIndex: 0, keyPoints: check.keyPoints.length ? check.keyPoints : [check.explanation] });
      if (check.kind === "recall" && !check.keyPoints.length) check.keyPoints = [check.explanation];
      return {
        ...s,
        id: `s${i + 1}`,
        objectiveIds: s.objectiveIds.filter((id) => valid.has(id)),
        explainer: s.explainer.filter((sc) => sc.heading.trim() || sc.narration.trim()).slice(0, 8).map(repairScene),
        check,
      };
    });
  const quiz = lesson.quiz.filter((q) => valid.has(q.objectiveId)).map((q, i) => ({ ...q, id: `q${i + 1}` }));
  return { ...lesson, sections, quiz };
}

// ---------- Learner-side state ----------

export type SelfRating = "got_it" | "partly" | "missed";

export type LessonProgress = {
  /** Answers to section checks, by section id. */
  checks: Record<string, { choice?: number; text?: string; correct?: boolean; selfRating?: SelfRating; at: string }>;
  /** The end-of-lesson free recall ("brain dump"). */
  recall?: { text: string; at: string };
  /** The end-of-lesson quiz. */
  quiz?: { score: number; missed: string[]; answers: { questionId: string; choice: number | null; correct: boolean }[]; at: string };
};

export const emptyLessonProgress = (): LessonProgress => ({ checks: {} });

/** The lesson as the learner's browser sees it before answering: no keys or feedback. */
export function publicLesson(lesson: Lesson) {
  return {
    title: lesson.title,
    hook: lesson.hook,
    sections: lesson.sections.map((s) => ({
      id: s.id,
      heading: s.heading,
      objectiveIds: s.objectiveIds,
      explainer: s.explainer,
      body: s.body,
      check: { kind: s.check.kind, prompt: s.check.prompt, options: s.check.options },
    })),
    takeawayCount: lesson.takeaways.length,
    quiz: lesson.quiz.map((q) => ({ id: q.id, prompt: q.prompt, options: q.options })),
  };
}
export type PublicLesson = ReturnType<typeof publicLesson>;

/** Feedback for a section check, shown once the learner has answered it. */
export function checkFeedback(section: LessonSection) {
  return { kind: section.check.kind, correctIndex: section.check.kind === "choice" ? section.check.correctIndex : null, explanation: section.check.explanation, keyPoints: section.check.keyPoints };
}

/** Grade the end-of-lesson quiz. "I don't know" (null) counts as wrong. */
export function gradeLessonQuiz(lesson: Lesson, answers: { questionId: string; choice: number | null }[]) {
  const byId = new Map(answers.map((a) => [a.questionId, a.choice]));
  const graded = lesson.quiz.map((q) => {
    const choice = byId.get(q.id) ?? null;
    return { questionId: q.id, objectiveId: q.objectiveId, choice, correct: choice === q.correctIndex };
  });
  const score = graded.length ? graded.filter((g) => g.correct).length / graded.length : 0;
  const missed = [...new Set(graded.filter((g) => !g.correct).map((g) => g.objectiveId))];
  const feedback = lesson.quiz.map((q) => ({ questionId: q.id, correctIndex: q.correctIndex, explanation: q.explanation }));
  return { score, missed, answers: graded.map(({ objectiveId: _o, ...g }) => g), feedback, objectives: [...new Set(lesson.quiz.map((q) => q.objectiveId))] };
}

/** What the tutor is told about the lesson the learner just did, so it doesn't re-lecture. */
export function lessonResultBrief(lesson: Lesson, progress: LessonProgress, unit: Unit): string | null {
  if (!progress.quiz && !Object.keys(progress.checks).length) return null;
  const text = (id: string) => unit.objectives.find((o) => o.id === id)?.text ?? id;
  const missedChecks = lesson.sections.filter((s) => {
    const a = progress.checks[s.id];
    return a && (a.correct === false || a.selfRating === "missed" || a.selfRating === "partly");
  });
  const lines = [`The learner has studied this unit's written lesson and narrated explainers ("${lesson.title}").`];
  if (missedChecks.length) lines.push(`Section checks they got wrong or only partly: ${missedChecks.map((s) => `"${s.heading}"`).join(", ")}.`);
  if (progress.quiz) {
    lines.push(`End-of-lesson quiz: ${Math.round(progress.quiz.score * 100)}%.`);
    if (progress.quiz.missed.length) lines.push(`Missed objectives: ${progress.quiz.missed.map((id) => `[${id}] ${text(id)}`).join("; ")}.`);
  }
  lines.push(
    "Do not re-teach the lesson from the start. Open with a quick retrieval question on the idea they found hardest, repair what they got wrong, then move to the unseen transfer problems in the lesson plan for the unaided mastery check. A quiz right after reading shows short-term recognition, not mastery.",
  );
  return lines.join("\n");
}
