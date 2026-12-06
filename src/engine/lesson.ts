import { z } from "zod";
import type { CourseRequest, Curriculum, Unit } from "./types";
import { BeatSchema, boardNarration, repairBeats } from "./board";

/**
 * The readable, watchable lesson for one unit, built like a good textbook
 * chapter taught by a good lecturer: a big-picture overview (what this is, why
 * it matters, where it fits), then parts that each explain one idea properly
 * (a narrated animated explainer, a full written explanation, a worked example
 * with the reason for every step, an analogy, common mistakes, where it shows
 * up in practice), with a light check after some parts, an "ask about this"
 * box on every part, then an optional free-recall recap and a short quiz. The
 * tutor session that follows does the transfer check.
 *
 * Explanation comes first. Novices learn new material far better from direct,
 * complete explanation and worked examples than from being asked to discover it
 * (Kirschner, Sweller & Clark 2006; Sweller's worked-example effect), so the
 * lesson teaches before it tests and keeps questions light: a few well-placed
 * checks give the testing benefit without turning the lesson into a quiz.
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

export const WorkedExampleSchema = z.object({
  title: z.string().describe("Short name for the example, e.g. 'Pricing a 3-year bond'. Empty string if the part has no example."),
  problem: z.string().describe("The situation or problem, stated fully with every number needed (Markdown). Empty string if none."),
  steps: z
    .array(z.object({ work: z.string().describe("What is done in this step, with the numbers (Markdown, $...$ for math)"), why: z.string().describe("Why this step: the principle or reason, in one sentence") }))
    .describe("2-8 steps from problem to answer, each with its reason. For a conceptual part, walk through a concrete case step by step instead."),
  result: z.string().describe("The answer and what it means in plain words, plus a quick sanity check where useful"),
});
export type WorkedExample = z.infer<typeof WorkedExampleSchema>;

export const LessonSectionSchema = z.object({
  id: z.string().describe("Short id like s1"),
  heading: z.string(),
  objectiveIds: z.array(z.string()).describe("Ids of the objectives this section teaches"),
  keyIdea: z.string().describe("The one idea of this part in a single plain sentence (under 30 words), shown in a box at the top of the part. No jargon that the part has not defined yet."),
  explainer: z.array(SceneSchema).describe("3-6 scenes of a short narrated explainer (about 45-90 seconds) that gives the intuition for this part's idea"),
  body: z
    .string()
    .describe(
      "The main written explanation in Markdown, 250-550 words, organised like a clear textbook section: 2-4 short subsections, each starting with a '### ' subheading that says what it covers in plain words. Paragraphs of 1-3 sentences. Start from what the learner already knows, state the idea plainly, define each new term in the sentence where it first appears (bold it), explain WHY it is true or works, and show the key formula or structure on its own line with each symbol explained in a short list. Use a bulleted list, numbered steps or a small table whenever there are 3+ parallel items. Code goes in fenced blocks with a language. Do not put the worked example here.",
    ),
  workedExample: WorkedExampleSchema.describe("A fully worked example of this part's idea, every step with its reason"),
  analogy: z.string().describe("An everyday analogy or picture that makes the idea intuitive, and where the analogy stops working (2-4 sentences). Empty string if none fits well."),
  pitfalls: z.array(z.string()).describe("0-3 common mistakes or misconceptions about this idea, each with the correct thinking (one or two sentences each)"),
  inPractice: z.string().describe("Where this shows up in real work or life, ideally tied to the learner's goal, and why it matters (1-3 sentences). Empty string if nothing useful."),
  check: CheckSchema.nullable().describe(
    "A quick check after this part, or null. Use a check on about half the parts (never more than 3 in a lesson): after an idea that is easy to misapply. Leave it null on parts that are mainly context or set-up.",
  ),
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

export const KeyTermSchema = z.object({ term: z.string(), definition: z.string().describe("Plain-language definition, one sentence") });

export const LessonSchema = z.object({
  title: z.string(),
  hook: z.string().describe("A short real-world puzzle or question that makes the topic matter, which the lesson then answers (1-2 sentences). Not a quiz question."),
  overview: z
    .string()
    .describe(
      "The big picture, in Markdown, 60-140 words in 2 short paragraphs, read before any detail: what this unit is about in everyday words and why it matters to the learner. No jargon and no new terms (they are taught in the parts), no list of the parts (the page shows the outline), no headings.",
    ),
  keyTerms: z.array(KeyTermSchema).describe("3-8 key terms introduced in this lesson, in teaching order. Shown as a glossary the learner can open; each term is still defined in the text where it first appears."),
  sections: z.array(LessonSectionSchema).describe("2-5 parts, one main idea each, in teaching order"),
  connections: z.string().describe("Closing synthesis in Markdown, 80-200 words: how the parts fit together into one picture, how this unit connects to earlier and later ones, and the one idea to carry forward. No headings."),
  takeaways: z.array(z.string()).describe("3-6 one-sentence key takeaways"),
  quiz: z.array(QuizItemSchema).describe("End-of-lesson quiz: one application question per objective (two only for a central objective), new situations rather than repeats of the checks"),
});
export type Lesson = z.infer<typeof LessonSchema> & { createdAt?: string; format?: number };

/** Bumped when the lesson format changes, so lessons written in an older, thinner format are rewritten on next open. */
export const LESSON_FORMAT = 3;
/** Older lessons still in use as they are: format 2 is shown in the new layout and the learner can ask for a rewrite. */
export const LESSON_MIN_FORMAT = 2;

export const LESSON_SYSTEM = `You write the lesson for one unit of a course: the chapter a learner reads and watches before practising with their tutor. Write it the way the best modern textbooks teach: clear, well organised, plainly worded, easy to skim and easy to follow. Explain the big ideas fully first, with reasons, worked examples and analogies, so a learner who has never seen the topic genuinely understands it by the end. Questions are light and come after the teaching.

How it must read (this matters as much as the content):
- Plain words. Write like a friendly expert talking to a smart beginner. Prefer short common words; one idea per sentence; sentences under about 25 words. No academic throat-clearing ("This unit examines...", "It is important to note..."), no filler, no hype.
- Introduce one new term at a time. Define it in the sentence where it first appears and bold it there. Never use a term before it is defined. Never front-load a pile of terms.
- Short paragraphs: 1-3 sentences. Break up anything longer.
- Structure you can see: in each part's body use 2-4 '### ' subheadings that say what the reader will learn in plain words (e.g. "### Why the mean needs a non-empty list", not "### Overview"). Use bulleted lists, numbered steps and small tables whenever there are 3 or more parallel items.
- Math: inline as $...$ and important formulas on their own line as $$...$$, then a short bullet list saying what each symbol means. Never put math inside backticks. Write money as "\\$5" or "5 dollars" so it is not read as math.
- Code: in fenced code blocks with the language; inline names in backticks. Keep examples tiny.

Structure:
- hook: one short real-world situation or question that makes the topic matter; the lesson answers it. Plain language, no jargon.
- overview: 2 short paragraphs (60-140 words): what this is about in everyday words and why it matters for the learner. No new terms, no roadmap (the page shows the outline).
- keyTerms: the important terms with one-sentence plain definitions (a glossary; terms are also defined in the text).
- sections: 2-5 parts, one main idea each, in the order they build. Cover every objective. Each part has:
  - keyIdea: the part's one idea in one plain sentence.
  - explainer: a 3-6 scene narrated animated explainer giving the intuition. The screen shows structure (keywords, steps, a comparison, a flow, one big formula); the narration explains it in speech. Never put narration sentences on screen and never just read the screen aloud. For a calculation, derivation or cause-and-effect chain, make one scene a "board": the narrator writes each line, draws boxes and arrows, and circles or crosses out things exactly as they talk about them (one beat per sentence; refer only to ids already drawn).
  - body: the explanation, 250-550 words, with 2-4 ### subsections. Teach, don't summarise: start from what the learner knows, state the idea, define terms, explain why it is true or how it works, show the formula or structure with every symbol explained, and connect it to earlier ideas.
  - workedExample: a complete worked example, every step with a one-sentence reason, ending with the answer and what it means. Keep each step's work short (one calculation or one small code change).
  - analogy: an everyday picture that makes it click, and where the analogy breaks down (2-3 sentences).
  - pitfalls: the mistakes people actually make here and the correct thinking (one or two short sentences each).
  - inPractice: where it is used in real work or life, tied to the learner's goal where possible (1-2 sentences).
  - check: on about half the parts (at most 3 per lesson), one quick question that asks the learner to apply what was just taught (predict, choose the method for a new case, spot the error). null on the rest. Use kind "recall" for at most one of them. Choice distractors come from real misconceptions.
- connections: 2 short paragraphs tying the parts together into one picture and to the rest of the course.
- takeaways: 3-6 short sentences summarising the key ideas.
- quiz: one question per objective (two for a central one), in situations the lesson didn't show, each with a short explanation.

Accuracy matters more than style: work every number and check every fact. If a lesson plan is given, use its worked example(s) and misconceptions (for the worked examples, pitfalls and distractors), and do NOT use its transfer problems anywhere (they are kept unseen for the tutor's mastery check). Use the learner's goal or field for examples where natural. Use objective ids exactly as given. Write for the learner's level.`;

/** Where the unit sits in the course, so the overview and connections can link it to its neighbours. */
export type CoursePlace = { before: string[]; after: string[]; /** What the unit is for in the course story (orientation.ts). */ why?: string };

/** The units just before and after this one in course order (up to three each way). */
export function coursePlace(curriculum: Curriculum, unitId: string): CoursePlace {
  const all = curriculum.modules.flatMap((m) => m.units);
  const i = all.findIndex((u) => u.id === unitId);
  if (i < 0) return { before: [], after: [] };
  return { before: all.slice(Math.max(0, i - 3), i).map((u) => u.title), after: all.slice(i + 1, i + 4).map((u) => u.title) };
}

export function lessonUser(request: CourseRequest, unit: Unit, planBrief: string | null, place?: CoursePlace): string {
  const objectives = unit.objectives.map((o) => `- [${o.id}] ${o.text}`).join("\n");
  const placeText = place && (place.before.length || place.after.length)
    ? `\nWhere it sits in the course:${place.before.length ? `\n- Comes after: ${place.before.join("; ")}` : ""}${place.after.length ? `\n- Leads into: ${place.after.join("; ")}` : ""}`
    : "";
  const whyText = place?.why ? `\nWhat this unit is for in the course: ${place.why} (open the big-picture overview by making this purpose clear)` : "";
  return `Course: ${request.topic} (learner: ${request.currentLevel} → ${request.targetLevel}${request.goal ? `; goal: ${request.goal}` : ""}${request.background ? `; background: ${request.background}` : ""})
Unit ${unit.id}: ${unit.title}: ${unit.summary}${unit.domain ? `\nKind of material: ${unit.domain}` : ""}
Objectives:
${objectives}${placeText}${whyText}${planBrief ? `\n\n<lesson_plan note="the tutor's verified answer key; use the worked examples and misconceptions, never the transfer problems">\n${planBrief}\n</lesson_plan>` : ""}`;
}

/** A board scene speaks its beats; any other layout carries no beats. A board with nothing to draw falls back to bullets. */
export function repairScene(scene: Scene): Scene {
  if (scene.layout !== "board") return { ...scene, beats: [] };
  const beats = repairBeats(scene.beats ?? []);
  if (!beats.some((b) => b.action !== "none")) return { ...scene, layout: scene.items.length ? "bullets" : "title", beats: [] };
  return { ...scene, items: [], rightItems: [], labels: [], beats, narration: boardNarration(beats) };
}

const MAX_CHECKS = 3;

function repairCheck(check: Check | null | undefined): Check | null {
  if (!check || !check.prompt?.trim()) return null;
  const c = { ...check };
  const choiceBroken = c.kind === "choice" && (c.options.length < 2 || c.correctIndex < 0 || c.correctIndex >= c.options.length);
  if (choiceBroken) Object.assign(c, { kind: "recall", options: [], correctIndex: 0, keyPoints: c.keyPoints.length ? c.keyPoints : [c.explanation] });
  if (c.kind === "recall" && !c.keyPoints.length) c.keyPoints = [c.explanation];
  return c;
}

const emptyExample = (): WorkedExample => ({ title: "", problem: "", steps: [], result: "" });

/** Keep the lesson usable whatever the model returned: valid ids, sane scenes, at most a few checks. */
export function repairLesson(lesson: Lesson, unit: Unit): Lesson {
  const valid = new Set(unit.objectives.map((o) => o.id));
  let checks = 0;
  const sections = lesson.sections
    .filter((s) => s.body.trim())
    .map((s, i) => {
      let check = repairCheck(s.check);
      if (check && ++checks > MAX_CHECKS) check = null;
      const ex = s.workedExample ?? emptyExample();
      const steps = (ex.steps ?? []).filter((st) => st.work?.trim());
      return {
        ...s,
        id: `s${i + 1}`,
        objectiveIds: s.objectiveIds.filter((id) => valid.has(id)),
        keyIdea: s.keyIdea?.trim() ?? "",
        explainer: s.explainer.filter((sc) => sc.heading.trim() || sc.narration.trim()).slice(0, 8).map(repairScene),
        workedExample: steps.length ? { ...ex, steps } : emptyExample(),
        analogy: s.analogy?.trim() ?? "",
        pitfalls: (s.pitfalls ?? []).filter((p) => p.trim()).slice(0, 4),
        inPractice: s.inPractice?.trim() ?? "",
        check,
      };
    });
  const quiz = lesson.quiz.filter((q) => valid.has(q.objectiveId)).map((q, i) => ({ ...q, id: `q${i + 1}` }));
  return { ...lesson, overview: lesson.overview ?? "", keyTerms: lesson.keyTerms ?? [], connections: lesson.connections ?? "", sections, quiz, format: LESSON_FORMAT };
}

export const LESSON_QA_SYSTEM = `You are the learner's tutor, answering a question they asked while reading one part of their lesson. Answer it directly and completely, like a great teacher answering a question in class: no counter-questions, no "what do you think?". Explain the reasoning, and use a fresh angle (a different example, an analogy, a small table or step list) rather than repeating the lesson's wording. If they ask for another example, give a new fully worked one with the reason for each step. If they ask for a simpler explanation, start from the basics and build up. Keep it focused and easy to read: usually 80-300 words of Markdown in short paragraphs (1-3 sentences), with a list or numbered steps where it helps; $...$ for inline math and $$...$$ for a formula on its own line; code in fenced blocks. Be accurate: work every number. If the question is off-topic for the course, answer briefly and steer back. If you are unsure of a fact, say so.`;

export function lessonQaUser(request: CourseRequest, unit: Unit, lesson: Lesson, sectionId: string | null, question: string, earlier: LessonQuestion[]): string {
  const section = sectionId ? lesson.sections.find((s) => s.id === sectionId) : null;
  const part = section
    ? `<lesson_part heading="${section.heading}">\n${section.body}${section.workedExample.steps.length ? `\n\nWorked example: ${section.workedExample.problem}\n${section.workedExample.steps.map((st, i) => `${i + 1}. ${st.work} (${st.why})`).join("\n")}\n${section.workedExample.result}` : ""}\n</lesson_part>`
    : `<lesson_overview>\n${lesson.overview}\n</lesson_overview>`;
  const prior = earlier.filter((q) => q.sectionId === sectionId).slice(-3);
  const priorText = prior.length ? `\n<earlier_questions>\n${prior.map((q) => `Q: ${q.question}\nA: ${q.answer}`).join("\n\n")}\n</earlier_questions>` : "";
  return `Course: ${request.topic} (learner: ${request.currentLevel} → ${request.targetLevel}${request.goal ? `; goal: ${request.goal}` : ""})
Unit: ${unit.title}: ${unit.summary}
${part}${priorText}

The learner asks: """${question}"""`;
}

// ---------- Learner-side state ----------

export type SelfRating = "got_it" | "partly" | "missed";

export type LessonQuestion = { sectionId: string | null; question: string; answer: string; at: string };

export type LessonProgress = {
  /** Parts the learner has finished reading (parts without a check), by section id. */
  read?: Record<string, string>;
  /** Questions the learner asked about the lesson, with the answers they got. */
  questions?: LessonQuestion[];
  /** Answers to section checks, by section id. */
  checks: Record<string, { choice?: number; text?: string; correct?: boolean; selfRating?: SelfRating; at: string }>;
  /** The end-of-lesson free recall ("brain dump"). */
  recall?: { text: string; at: string };
  /** The end-of-lesson quiz. */
  quiz?: { score: number; missed: string[]; answers: { questionId: string; choice: number | null; correct: boolean }[]; at: string };
};

export const emptyLessonProgress = (): LessonProgress => ({ checks: {} });

/** A part is finished once its check is answered (own-words answers also need a self-rating), or, with no check, once it is marked read. */
export function sectionFinished(section: { id: string; check: { kind: Check["kind"] } | null }, progress: LessonProgress): boolean {
  if (!section.check) return !!progress.read?.[section.id];
  const a = progress.checks[section.id];
  if (!a) return false;
  return section.check.kind === "choice" || !!a.selfRating;
}

/** The lesson as the learner's browser sees it before answering: no keys or feedback. */
export function publicLesson(lesson: Lesson) {
  return {
    title: lesson.title,
    format: lesson.format ?? 1,
    hook: lesson.hook,
    overview: lesson.overview ?? "",
    keyTerms: lesson.keyTerms ?? [],
    connections: lesson.connections ?? "",
    sections: lesson.sections.map((s) => ({
      id: s.id,
      heading: s.heading,
      objectiveIds: s.objectiveIds,
      keyIdea: s.keyIdea ?? "",
      explainer: s.explainer,
      body: s.body,
      workedExample: s.workedExample ?? emptyExample(),
      analogy: s.analogy ?? "",
      pitfalls: s.pitfalls ?? [],
      inPractice: s.inPractice ?? "",
      check: s.check ? { kind: s.check.kind, prompt: s.check.prompt, options: s.check.options } : null,
    })),
    takeawayCount: lesson.takeaways.length,
    quiz: lesson.quiz.map((q) => ({ id: q.id, prompt: q.prompt, options: q.options })),
  };
}
export type PublicLesson = ReturnType<typeof publicLesson>;

/** Feedback for a section check, shown once the learner has answered it. */
export function checkFeedback(section: LessonSection) {
  if (!section.check) return null;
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
  const asked = progress.questions ?? [];
  if (!progress.quiz && !Object.keys(progress.checks).length && !asked.length && !Object.keys(progress.read ?? {}).length) return null;
  const text = (id: string) => unit.objectives.find((o) => o.id === id)?.text ?? id;
  const missedChecks = lesson.sections.filter((s) => {
    const a = progress.checks[s.id];
    return a && (a.correct === false || a.selfRating === "missed" || a.selfRating === "partly");
  });
  const lines = [`The learner has studied this unit's written lesson and narrated explainers ("${lesson.title}"), which covered: ${lesson.sections.map((s) => `"${s.heading}"`).join(", ")}.`];
  if (missedChecks.length) lines.push(`Section checks they got wrong or only partly: ${missedChecks.map((s) => `"${s.heading}"`).join(", ")}.`);
  if (progress.quiz) {
    lines.push(`End-of-lesson quiz: ${Math.round(progress.quiz.score * 100)}%.`);
    if (progress.quiz.missed.length) lines.push(`Missed objectives: ${progress.quiz.missed.map((id) => `[${id}] ${text(id)}`).join("; ")}.`);
  }
  if (asked.length) lines.push(`Questions they asked while reading: ${asked.slice(-5).map((q) => `"${q.question.slice(0, 160)}"`).join("; ")}.`);
  lines.push(
    "Don't repeat the lesson wholesale, but do teach: open by re-explaining the idea they found hardest from a fresh angle (a new example or analogy, not the lesson's wording), then check it with one question. Explain anything they still get wrong properly before moving on. Then use the unseen transfer problems in the lesson plan for the unaided mastery check. A quiz right after reading shows short-term recognition, not mastery.",
  );
  return lines.join("\n");
}
