import { z } from "zod";
import { describeRequest } from "./prompts";
import { CurriculumSchema, LEVELS, type Curriculum, type CourseRequest, type Level, type Unit } from "./types";
import type { DomainAnalysis } from "./curriculum-pipeline";

/**
 * Course orientation and prerequisite check.
 *
 * A curriculum says what to learn, but not why, and it silently assumes
 * things it never teaches (an "Applied AI" course that opens with Python
 * data wrangling assumes Python). Orientation fixes both:
 *
 *   1. Orientation: what this course is, the story of how its modules build to
 *      the goal, and one line per module and unit on what it is for.
 *   2. Prerequisites: what the course assumes but does not teach, where each
 *      is used, and two diagnostic questions for each.
 *   3. Check: the learner rates each prerequisite (know it / rusty / new) and
 *      answers the questions; each comes out ready, shaky or a gap.
 *   4. Catch-up: gaps can become bridge units inserted at the start of this
 *      course (and wired in as prerequisites of the units that use them), or a
 *      separate prerequisite course linked back to this one.
 *
 * Saved as orientation.json in the course's memory folder. Existing courses
 * get one the first time their dashboard is opened.
 */

export const ORIENTATION_DOC = "orientation";

export const OrientationSchema = z.object({
  whatThisIs: z
    .string()
    .describe("2-4 plain sentences for a newcomer: what this course is about, what the learner will be able to do at the end, and why that is useful for their goal. No jargon without a gloss."),
  bigPicture: z
    .string()
    .describe("One short paragraph (80-160 words) telling the story of the course: how the modules build on each other toward the goal, so the learner always knows where they are and why."),
  modules: z
    .array(
      z.object({
        moduleId: z.string(),
        why: z.string().describe("One or two sentences: what this module is for and what it unlocks later in the course or in real work"),
        units: z.array(
          z.object({
            unitId: z.string(),
            why: z.string().describe("One sentence: what this unit is for, in plain words, and where it gets used later"),
          }),
        ),
      }),
    )
    .describe("Every module and unit of the curriculum, in order"),
  prerequisites: z
    .array(
      z.object({
        id: z.string().describe("p1, p2, ..."),
        name: z.string().describe("Short name a learner recognises, e.g. 'Python basics: variables, lists, dicts, loops, functions'"),
        needed: z.string().describe("Exactly how much is needed, concretely: what the learner must already be able to do or read"),
        why: z.string().describe("Where and how the course relies on it, e.g. 'From the first unit you transform records with Python dicts and loops'"),
        usedIn: z.array(z.string()).describe("Ids of the units that rely on it, earliest first"),
        levelNeeded: z.enum(LEVELS).describe("Level of this prerequisite the course assumes (usually beginner or intermediate)"),
        hoursToLearn: z.number().describe("Rough hours a motivated adult starting from zero needs to reach the needed level"),
        questions: z
          .array(
            z.object({
              id: z.string().describe("Unique across all prerequisites, e.g. p1q1"),
              prompt: z.string(),
              options: z.array(z.string()).describe("3-5 answer options, no 'I don't know' option"),
              correctIndex: z.number().int(),
            }),
          )
          .describe("Two diagnostic questions that a learner who has this prerequisite at the needed level answers easily and one who lacks it cannot. Test use, not trivia."),
      }),
    )
    .describe("0-6 things the course assumes but does not itself teach, most important first"),
});
export type Orientation = z.infer<typeof OrientationSchema>;
export type Prerequisite = Orientation["prerequisites"][number];

export type PrereqRating = "know" | "rusty" | "new";
export type PrereqStatus = "ready" | "shaky" | "gap";

export type PrereqResult = { status: PrereqStatus; correct: number; asked: number; rating: PrereqRating };

export type CatchUp =
  | { kind: "bridge"; moduleId: string; prerequisiteIds: string[]; at: string }
  | { kind: "course"; courseId: string; prerequisiteIds: string[]; at: string }
  | { kind: "skip"; at: string };

/** Saved as orientation.json. */
export type SavedOrientation = Orientation & {
  createdAt: string;
  check?: { results: Record<string, PrereqResult>; at: string };
  catchUp?: CatchUp;
};

export const ORIENTATION_SYSTEM = `You orient a learner in a personalised course they are about to take, so they never feel lost: they should always know what they are learning, why, and what it builds toward. You also find what the course silently assumes.

Write for the learner directly ("you"), in plain, friendly language. Avoid unexplained jargon.

1. whatThisIs and bigPicture: explain the course as a story with a destination. Name the end goal concretely (what they will be able to build, decide or do), then how the modules lead there step by step.
2. modules: for every module and every unit, in order, say in one line what it is for and where it pays off later. Be specific to the content, not generic ("so you can..." beats "this unit covers...").
3. prerequisites: list what the course ASSUMES the learner can already do but never teaches itself. Read the units and objectives carefully: the first units often use tools, notation or background they never introduce (a programming language, algebra, statistics, spreadsheets, a field's vocabulary). Rules:
   - Only things the curriculum does not teach. If a unit teaches it, it is not a prerequisite.
   - Be concrete and minimal: the specific subset needed (e.g. "Python: lists, dicts, loops, functions, reading a CSV"), not a whole field.
   - Include it even if the learner might know it; a quick check confirms. Leave out only what their stated background or placement clearly shows they hold, and general literacy or computer use.
   - usedIn lists the unit ids that rely on it.
   - Two diagnostic multiple-choice questions each: short, unambiguous, one clearly correct option, plausible wrong options drawn from common mistakes, no giveaways in option length or wording. For code, show a tiny snippet and ask what it does or outputs.
   - An empty list is fine for a course that truly starts from zero.`;

export function orientationUser(r: CourseRequest, curriculum: Curriculum, analysis?: DomainAnalysis | null): string {
  const outline = curriculum.modules
    .map(
      (m) =>
        `Module ${m.id}: ${m.title}: ${m.summary}\n` +
        m.units.map((u) => `  Unit ${u.id}: ${u.title}: ${u.summary}\n    Objectives: ${u.objectives.map((o) => o.text).join("; ")}${u.alreadyKnown ? "\n    (learner already knows this)" : ""}`).join("\n"),
    )
    .join("\n");
  const target = analysis?.targetPerformances?.length ? `\n\nTarget performances (the finish line):\n${analysis.targetPerformances.map((t) => `- ${t.performance}`).join("\n")}` : "";
  const start = analysis?.learnerStart ? `\nWhere the learner starts: ${analysis.learnerStart}` : "";
  return `${describeRequest(r)}${start}

Course: ${curriculum.title}
${curriculum.summary}${target}

<curriculum>
${outline}
</curriculum>

Write the orientation and find the prerequisites.`;
}

/** Make the model's orientation safe to use: known ids only, unique question ids, every module and unit present. */
export function repairOrientation(o: Orientation, curriculum: Curriculum): Orientation {
  const unitIds = new Set(curriculum.modules.flatMap((m) => m.units.map((u) => u.id)));
  const byModule = new Map(o.modules.map((m) => [m.moduleId, m]));
  const modules = curriculum.modules.map((m) => {
    const got = byModule.get(m.id);
    const whyOf = new Map(got?.units.map((u) => [u.unitId, u.why]) ?? []);
    return { moduleId: m.id, why: got?.why ?? m.summary, units: m.units.map((u) => ({ unitId: u.id, why: whyOf.get(u.id) ?? u.summary })) };
  });
  const seenQ = new Set<string>();
  const prerequisites = o.prerequisites.slice(0, 6).map((p, i) => {
    const id = `p${i + 1}`;
    return {
      ...p,
      id,
      usedIn: p.usedIn.filter((u) => unitIds.has(u)),
      hoursToLearn: Math.min(200, Math.max(0.5, Number.isFinite(p.hoursToLearn) ? p.hoursToLearn : 3)),
      questions: p.questions
        .filter((q) => q.options.length >= 2 && q.correctIndex >= 0 && q.correctIndex < q.options.length && q.prompt.trim())
        .slice(0, 3)
        .map((q, j) => {
          let qid = `${id}q${j + 1}`;
          while (seenQ.has(qid)) qid += "x";
          seenQ.add(qid);
          return { ...q, id: qid };
        }),
    };
  });
  return { ...o, modules, prerequisites };
}

/** What the browser may see: no answer keys. */
export function publicOrientation(o: SavedOrientation | null) {
  if (!o) return null;
  return {
    whatThisIs: o.whatThisIs,
    bigPicture: o.bigPicture,
    modules: o.modules,
    prerequisites: o.prerequisites.map(({ questions, ...p }) => ({ ...p, questions: questions.map(({ correctIndex: _c, ...q }) => q) })),
    check: o.check ?? null,
    catchUp: o.catchUp ?? null,
  };
}
export type PublicOrientation = NonNullable<ReturnType<typeof publicOrientation>>;

/**
 * Grade the prerequisite check. "New to me" is a gap without questions.
 * Otherwise: every question right is ready, some right is shaky, none is a gap.
 * A prerequisite with no questions left falls back to the self-rating.
 */
export function gradePrereqCheck(
  o: Orientation,
  ratings: Record<string, PrereqRating>,
  answers: { questionId: string; choice: number | null }[],
): Record<string, PrereqResult> {
  const chosen = new Map(answers.map((a) => [a.questionId, a.choice]));
  const out: Record<string, PrereqResult> = {};
  for (const p of o.prerequisites) {
    const rating = ratings[p.id] ?? "rusty";
    if (rating === "new") {
      out[p.id] = { status: "gap", correct: 0, asked: 0, rating };
      continue;
    }
    if (!p.questions.length) {
      out[p.id] = { status: rating === "know" ? "ready" : "shaky", correct: 0, asked: 0, rating };
      continue;
    }
    const correct = p.questions.filter((q) => chosen.get(q.id) === q.correctIndex).length;
    const asked = p.questions.length;
    out[p.id] = { status: correct === asked ? "ready" : correct > 0 ? "shaky" : "gap", correct, asked, rating };
  }
  return out;
}

/** Prerequisites the learner should catch up on (gaps first). */
export function needsCatchUp(o: Orientation, results: Record<string, PrereqResult>): Prerequisite[] {
  const rank = { gap: 0, shaky: 1, ready: 2 } as const;
  return o.prerequisites.filter((p) => results[p.id] && results[p.id].status !== "ready").sort((a, b) => rank[results[a.id].status] - rank[results[b.id].status]);
}

/**
 * Bridge units for small gaps, a separate course for big ones: more than a
 * few hours of material would swamp the course it is meant to support.
 */
export function recommendCatchUp(o: Orientation, results: Record<string, PrereqResult>): "bridge" | "course" | null {
  const todo = needsCatchUp(o, results);
  if (!todo.length) return null;
  const hours = todo.reduce((s, p) => s + (results[p.id].status === "gap" ? p.hoursToLearn : p.hoursToLearn / 3), 0);
  return hours > 8 ? "course" : "bridge";
}

/** Plain-text summary of the check for the learner profile the tutor reads. */
export function prereqProfileNote(o: Orientation, results: Record<string, PrereqResult>): string {
  const line = (s: PrereqStatus) => o.prerequisites.filter((p) => results[p.id]?.status === s).map((p) => p.name);
  const parts = [
    line("gap").length ? `new to ${line("gap").join("; ")}` : "",
    line("shaky").length ? `shaky on ${line("shaky").join("; ")}` : "",
    line("ready").length ? `has ${line("ready").join("; ")}` : "",
  ].filter(Boolean);
  return parts.length ? `- Prerequisite check: ${parts.join(". ")}. Explain anything that leans on the weak ones from first principles.` : "";
}

// ---------- Catch-up: bridge units ----------

const UnitSchema = CurriculumSchema.shape.modules.element.shape.units.element;

export const BridgeSchema = z.object({
  title: z.string().describe("Module title, e.g. 'Catch-up: Python essentials for this course'"),
  summary: z.string().describe("1-2 sentences: what this catch-up covers and why it comes first"),
  units: z.array(
    UnitSchema.extend({
      covers: z.array(z.string()).describe("Ids of the prerequisites (p1, p2...) this unit teaches"),
    }),
  ),
});
export type Bridge = z.infer<typeof BridgeSchema>;

export const BRIDGE_SYSTEM = `You write a short catch-up module that gets a learner ready for a course they are about to take. They lack some of what the course assumes.

Rules:
- Teach exactly the listed prerequisites, only to the level the course needs. Nothing extra: this is a bridge, not a course of its own.
- For a "gap", teach from zero. For "shaky", write a brisk refresher that fixes the basics fast.
- Use the course's own context in examples and objectives (if the course is about AI support tickets, practise Python on ticket data), so the learner sees why it matters.
- 1-2 units per prerequisite, each 20-45 minutes, ordered so foundations come first. Units within this module may list earlier units of this module as prerequisites; nothing else.
- Concrete, checkable objectives (2-4 per unit): things the learner can do or explain.
- covers lists the prerequisite ids each unit teaches. priority "core", alreadyKnown false. Set domain on every unit.
- Ids: units {prefix}u1, {prefix}u2...; objectives {prefix}u1o1... using the prefix you are given.`;

export function bridgeUser(r: CourseRequest, curriculum: Curriculum, todo: { p: Prerequisite; status: PrereqStatus }[], prefix: string): string {
  const firstUnits = curriculum.modules.flatMap((m) => m.units).slice(0, 4).map((u) => `- ${u.title}: ${u.objectives.map((o) => o.text).join("; ")}`).join("\n");
  return `${describeRequest(r)}

The course: ${curriculum.title}. ${curriculum.summary}
Its first units:
${firstUnits}

Prerequisites to bridge:
${todo.map(({ p, status }) => `- [${p.id}] ${p.name} (${status}). Needed: ${p.needed}. Used for: ${p.why}`).join("\n")}

Id prefix: ${prefix}

Write the catch-up module.`;
}

/** Next free bridge module id: b1, b2, ... */
export function nextBridgeId(curriculum: Curriculum): string {
  let n = 1;
  const ids = new Set(curriculum.modules.map((m) => m.id));
  while (ids.has(`b${n}`)) n++;
  return `b${n}`;
}

/**
 * Put the catch-up module at the front of the course and make the course's
 * units that use each prerequisite depend on the bridge units that teach it,
 * so the dashboard sends the learner through the bridge first. Returns a new
 * curriculum; the caller repairs and saves it.
 */
export function insertBridge(curriculum: Curriculum, bridge: Bridge, moduleId: string, o: Orientation): Curriculum {
  const used = new Set(curriculum.modules.flatMap((m) => m.units.flatMap((u) => [u.id, ...u.objectives.map((x) => x.id)])));
  const fresh = (id: string, fallback: string) => {
    let out = id && id.startsWith(moduleId) && !used.has(id) ? id : fallback;
    while (used.has(out)) out += "x";
    used.add(out);
    return out;
  };
  const rename = new Map<string, string>();
  const units: Unit[] = bridge.units.map((u, i) => {
    const id = fresh(u.id, `${moduleId}u${i + 1}`);
    rename.set(u.id, id);
    return { ...u, id, objectives: u.objectives.map((ob, j) => ({ ...ob, id: fresh(ob.id, `${id}o${j + 1}`) })) } as Unit & { covers?: string[] };
  });
  const teaches = new Map<string, string[]>();
  bridge.units.forEach((u, i) => {
    for (const pid of u.covers) teaches.set(pid, [...(teaches.get(pid) ?? []), units[i].id]);
  });
  const bridgeIds = units.map((u) => u.id);
  const cleanUnits: Unit[] = units.map((u) => {
    const { covers: _c, ...rest } = u as Unit & { covers?: string[] };
    return {
      ...rest,
      priority: "core",
      alreadyKnown: false,
      prerequisites: rest.prerequisites.map((p) => rename.get(p) ?? p).filter((p) => bridgeIds.indexOf(p) > -1 && bridgeIds.indexOf(p) < bridgeIds.indexOf(rest.id)),
    };
  });
  const lastOf = (pid: string) => {
    const ids = teaches.get(pid);
    return ids?.length ? [ids[ids.length - 1]] : bridgeIds.length ? [bridgeIds[bridgeIds.length - 1]] : [];
  };
  const extraFor = new Map<string, string[]>();
  for (const p of o.prerequisites) {
    if (!bridge.units.some((u) => u.covers.includes(p.id)) && !teaches.has(p.id)) continue;
    for (const uid of p.usedIn) extraFor.set(uid, [...new Set([...(extraFor.get(uid) ?? []), ...lastOf(p.id)])]);
  }
  // Prerequisites the model forgot to map still gate the course's first unit.
  const first = curriculum.modules[0]?.units[0]?.id;
  if (first && bridgeIds.length && !extraFor.has(first)) extraFor.set(first, [bridgeIds[bridgeIds.length - 1]]);
  const modules = curriculum.modules.map((m) => ({
    ...m,
    units: m.units.map((u) => (extraFor.has(u.id) ? { ...u, prerequisites: [...new Set([...extraFor.get(u.id)!, ...u.prerequisites])] } : u)),
  }));
  return { ...curriculum, modules: [{ id: moduleId, title: bridge.title, summary: bridge.summary, units: cleanUnits }, ...modules] };
}

/** One-line "why" for each new bridge unit, so orientation covers them too. */
export function orientBridge(o: SavedOrientation, moduleId: string, bridge: Bridge, curriculum: Curriculum): SavedOrientation {
  const mod = curriculum.modules.find((m) => m.id === moduleId);
  if (!mod) return o;
  const names = new Map(o.prerequisites.map((p) => [p.id, p.name]));
  return {
    ...o,
    modules: [
      {
        moduleId,
        why: `Catch-up before the main course: it fills in what the course assumes, so the later units make sense. ${bridge.summary}`,
        units: mod.units.map((u, i) => ({ unitId: u.id, why: `${u.summary}${bridge.units[i]?.covers.length ? ` (covers: ${bridge.units[i].covers.map((c) => names.get(c) ?? c).join("; ")})` : ""}` })),
      },
      ...o.modules.filter((m) => m.moduleId !== moduleId),
    ],
  };
}

// ---------- Catch-up: separate prerequisite course ----------

const LEVEL_RANK: Record<Level, number> = { none: 0, beginner: 1, intermediate: 2, advanced: 3, expert: 4 };

/** The request for a linked prerequisite course covering the learner's gaps. */
export function prepCourseRequest(parent: CourseRequest, courseTitle: string, todo: { p: Prerequisite; status: PrereqStatus }[]): CourseRequest {
  const target = todo.reduce<Level>((best, { p }) => (LEVEL_RANK[p.levelNeeded] > LEVEL_RANK[best] ? p.levelNeeded : best), "beginner");
  const anyGap = todo.some((t) => t.status === "gap");
  const current: Level = anyGap || target === "beginner" ? "none" : "beginner";
  const names = todo.map((t) => t.p.name);
  const topic = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return {
    topic: topic.slice(0, 200),
    currentLevel: current,
    targetLevel: target,
    hoursPerWeek: parent.hoursPerWeek,
    goal: `Get ready for my course "${courseTitle}". Only what it needs: ${todo.map(({ p }) => `${p.name}: ${p.needed} (used for: ${p.why})`).join(" ")}`.slice(0, 1000),
    background: parent.background,
  };
}
