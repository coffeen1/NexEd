import { z } from "zod";
import { CURRICULUM_SYSTEM, curriculumUser, describeRequest } from "./prompts";
import { CurriculumSchema, type Curriculum, type CourseRequest, type PlacementResult } from "./types";
import type { StudyGuide } from "../class/types";
import { evidenceSummary, evidenceText, type EvidenceBrief } from "./field-research";

/**
 * Curriculum design as a staged, deliberate pipeline instead of one call.
 *
 *   0. evidence  – gather real sources with live web search (job postings,
 *                  syllabi, exam outlines, practitioner experience) and check
 *                  them in code (field-research.ts).
 *   1. research  – analyse the field like an expert, grounded in and citing
 *                  that evidence: target performances,
 *                  the standards practitioners are held to, the judgement
 *                  calls experts leave out, common misconceptions.
 *   2. map       – build a knowledge graph: concepts, skills and judgements
 *                  with prerequisite edges, marking what the learner holds.
 *   3. draft     – write the course outline from the research and the map.
 *   4. critique  – an independent expert reviewer audits the draft against
 *                  the research, the graph and the design principles.
 *   5. refine    – rewrite the draft to fix every problem the review found.
 *
 * Each stage is its own model call at high reasoning effort, and the state
 * between stages is saved, so the browser can drive one stage per request
 * (each well inside serverless time limits) and show progress as it goes.
 */

export const PIPELINE_STAGES = ["evidence", "research", "map", "draft", "critique", "refine"] as const;
/** Class courses first read the class material and write a study guide ("Study for my class" mode). */
export type PipelineStage = (typeof PIPELINE_STAGES)[number] | "guide";

/**
 * Class courses ground themselves in the class material instead of the open
 * web, so they skip the evidence stage. Plans already past research when the
 * evidence stage was added carry on without it.
 */
export function stagesOf(state: Pick<PipelineState, "classMode"> & Partial<Pick<PipelineState, "done">>): readonly PipelineStage[] {
  const base = state.classMode || (state.done?.includes("research") && !state.done.includes("evidence")) ? PIPELINE_STAGES.filter((s) => s !== "evidence") : PIPELINE_STAGES;
  return state.classMode ? ["guide", ...base] : base;
}

export const STAGE_LABELS: Record<PipelineStage, { title: string; doing: string }> = {
  guide: { title: "Read your class material", doing: "Reading the syllabus, slides, pages and assignments, matching each quiz and exam to what it covers, and writing your study guide." },
  evidence: { title: "Gather real-world sources", doing: "Searching the web for job postings, university syllabi, exam outlines and practitioner experience at your target level, then checking every source: dead links, unsupported claims and pages the search never saw are thrown out." },
  research: { title: "Research the field", doing: "Working out from that evidence what an expert at your target level actually does, the standards they're held to, and where learners usually go wrong, citing a source for each." },
  map: { title: "Map the knowledge", doing: "Breaking the field into concepts, skills and judgement calls, and linking what has to come before what." },
  draft: { title: "Draft the course", doing: "Turning the map into modules, units and concrete objectives, cutting anything you already know or don't need." },
  critique: { title: "Expert review", doing: "An independent reviewer checks the draft against expert standards: gaps, ordering, rigour, wasted time." },
  refine: { title: "Refine", doing: "Fixing every problem the review found and finalising your plan." },
};

// ---------- Schemas ----------

export const DomainAnalysisSchema = z.object({
  targetPerformances: z
    .array(
      z.object({
        performance: z.string().describe("A realistic thing the learner must be able to do unaided at the target level"),
        conditions: z.string().describe("Under what conditions (tools, time, information available)"),
        criteria: z.string().describe("How an expert would judge it done well"),
      }),
    )
    .describe("1-4 target performances, the finish line for the whole course"),
  standards: z
    .array(
      z.object({
        name: z.string().describe("The specific standard, syllabus, certification, exam, body of knowledge or hiring expectation"),
        measures: z.string().describe("What it expects at this level, and how much weight it gives the main areas if known"),
        sources: z.array(z.string()).describe("Evidence source ids (S1, S2, ...) where it was found; empty if from your own knowledge"),
      }),
    )
    .describe("Recognised yardsticks this level is measured against"),
  coreSkills: z.array(z.string()).describe("The skills and ideas practitioners use most, in rough order of how much they matter"),
  demand: z
    .array(
      z.object({
        skill: z.string(),
        signal: z.string().describe("The evidence of how much it matters, e.g. '6 of 8 postings', 'every syllabus', '15% of the exam'"),
        sources: z.array(z.string()).describe("Evidence source ids"),
      }),
    )
    .describe("The most-demanded skills and topics with the evidence for each, strongest signal first (5-15 items)"),
  disagreements: z.array(z.string()).describe("Where sources conflict or the field is in flux, and which side the course should take and why"),
  confidence: z.string().describe("One or two sentences on how well-evidenced this analysis is and where it rests on judgement rather than sources"),
  expertBlindSpots: z.array(z.string()).describe("Decisions, cues, practical steps and judgement calls experts do automatically and textbooks leave out"),
  misconceptions: z.array(z.object({ belief: z.string(), why: z.string(), fix: z.string() })).describe("Common wrong beliefs learners at this level hold, why they arise, and how to repair them"),
  learnerStart: z.string().describe("What the learner probably already holds and where their edge is, from the placement results and self-report"),
  traps: z.array(z.string()).describe("Ways a course on this topic commonly wastes time or misleads (outdated material, overemphasised theory, missing practice)"),
});
export type DomainAnalysis = z.infer<typeof DomainAnalysisSchema> & {
  /** Set in code after the research stage (groundAnalysis), not by the model. */
  checks?: { unverifiedStandards: string[]; unknownIds: number };
};

export const KnowledgeGraphSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().describe("k1, k2, ..."),
      name: z.string(),
      kind: z.enum(["concept", "skill", "judgement"]),
      importance: z.enum(["essential", "supporting", "optional"]),
      learnerHolds: z.boolean().describe("True only if the placement results show the learner already holds it"),
      serves: z.array(z.number()).describe("Indexes (from 0) of the target performances this node serves"),
    }),
  ),
  edges: z.array(z.object({ from: z.string(), to: z.string() })).describe("from is a prerequisite of to"),
});
export type KnowledgeGraph = z.infer<typeof KnowledgeGraphSchema>;

export const CritiqueSchema = z.object({
  scores: z.object({
    coverage: z.number().describe("1-5: every essential node and target performance is taught and assessed"),
    sequencing: z.number().describe("1-5: prerequisites come first; difficulty climbs smoothly"),
    efficiency: z.number().describe("1-5: no padding, nothing the learner already holds, right-sized units"),
    rigor: z.number().describe("1-5: objectives are observable and reach the target level (apply, analyse, judge, create)"),
    application: z.number().describe("1-5: projects resemble real work and build toward the target performances"),
  }),
  issues: z.array(
    z.object({
      severity: z.enum(["major", "minor"]),
      where: z.string().describe("Module or unit id, or 'whole course'"),
      problem: z.string(),
      fix: z.string().describe("The concrete change to make"),
    }),
  ),
  missing: z.array(z.string()).describe("Essential knowledge-graph nodes, blind spots or standards the draft does not cover"),
  verdict: z.enum(["ready", "needs_changes"]),
});
export type Critique = z.infer<typeof CritiqueSchema>;

// ---------- Prompts ----------

export const RESEARCH_SYSTEM = `You are a senior subject-matter expert and instructional designer doing the research phase for a personalised course. Take your time and think deeply: the quality of the whole course depends on this analysis.

You are given an evidence brief gathered from real sources (job postings, syllabi, exam outlines, standards, practitioner experience), each source graded for quality and marked as verified by web search or not. Ground the analysis in it:
- Base each claim on the evidence where you can and cite source ids like [S3]. Prefer verified, higher-quality sources; give more weight to what several independent sources agree on.
- Rank skills by the demand the evidence shows (how many postings, syllabi and exam weightings include them), not by textbook order.
- Name a standard only if it is in the evidence or you are certain it exists; cite its sources, or leave sources empty if it comes from your own knowledge.
- Where sources conflict, or the field has changed recently, say so and choose a side with a reason.
- Where the evidence is thin, use expert judgement, and say so in the confidence note. Never invent a source id.
- If the brief says no live search was available, treat it as unverified recall and be correspondingly careful.

Do a cognitive task analysis of the field at the learner's target level:
- Decide the 1-4 realistic performances that define the target level for this learner's goal, with conditions and quality criteria. Be concrete ("Underwrite a 20-unit apartment acquisition and defend the bid to an investment committee"), not vague ("understand real estate").
- Name the specific standards this level is measured against: syllabi, certifications, professional bodies of knowledge, hiring expectations, exam specifications. Only name ones that really exist.
- List the skills and ideas practitioners use most, ranked by how much they matter in real work, not by textbook order.
- Surface expert blind spots: the decisions, cues, heuristics and practical steps experts do automatically and rarely teach.
- List common misconceptions at this level, why they arise and how to repair them.
- Judge where this learner starts from their placement results and self-report.
- Note how courses on this topic usually waste time or mislead.

Be specific to the field and to this learner. No filler.`;

export function researchUser(r: CourseRequest, placement: PlacementResult[] | undefined, evidence?: EvidenceBrief): string {
  const brief = evidence ? `\n\n<evidence>\n${evidenceText(evidence)}\n</evidence>` : "";
  return `Research the field for this learner before the course is designed.\n\n${describeRequest(r)}\n\n${placementText(placement)}${brief}`;
}

/**
 * Check the analysis against the evidence in code: drop source ids that don't
 * exist, and flag standards no search-verified source backs, so later stages
 * (and the learner) don't treat a recalled or invented standard as checked.
 */
export function groundAnalysis(a: DomainAnalysis, e: EvidenceBrief | undefined): DomainAnalysis {
  if (!e) return a;
  const byId = new Map(e.sources.map((s) => [s.id, s]));
  let unknownIds = 0;
  const clean = (ids: string[]) =>
    ids.filter((id) => {
      const ok = byId.has(id.trim());
      if (!ok) unknownIds++;
      return ok;
    });
  for (const s of a.standards) s.sources = clean(s.sources);
  for (const d of a.demand) d.sources = clean(d.sources);
  const unverifiedStandards = a.standards.filter((s) => !s.sources.some((id) => byId.get(id)!.verification === "search")).map((s) => s.name);
  a.checks = { unverifiedStandards, unknownIds };
  return a;
}

export const MAP_SYSTEM = `You are building the knowledge graph for a personalised course: the concepts, skills and judgement calls a learner must hold to reach the target performances, linked by prerequisites. Think carefully about what genuinely depends on what.

Rules:
- 15-80 nodes, scaled to the size of the gap between the learner's start and target. Each node is one learnable idea, skill or judgement, small enough to be taught and checked in part of a sitting.
- Include the expert blind spots and practical judgement calls from the research as nodes, not only textbook concepts.
- An edge from A to B means B cannot be learned well without A. Only add edges for real dependencies. No cycles.
- importance: essential (needed for a target performance), supporting (makes essential nodes easier or more robust), optional (nice to know).
- learnerHolds: true only where the placement evidence shows the learner holds it already.
- serves: which target performances (by index from 0) the node contributes to. Drop nodes that serve none and support nothing essential.
- Ids k1, k2, ... unique.`;

export function mapUser(r: CourseRequest, placement: PlacementResult[] | undefined, analysis: DomainAnalysis): string {
  return `${describeRequest(r)}\n\n${placementText(placement)}\n\n<research>\n${analysisText(analysis)}\n</research>\n\nBuild the knowledge graph.`;
}

/** The draft reuses the curriculum architect prompt, with the research and graph as input. */
export function draftUser(r: CourseRequest, placement: PlacementResult[] | undefined, analysis: DomainAnalysis, graph: KnowledgeGraph, evidence?: EvidenceBrief): string {
  return `${curriculumUser(r, placement)}

<research note="expert analysis of the field for this learner; open the strategy with its target performances">
${analysisText(analysis)}
</research>
${evidenceBlock(evidence, "real-world sources behind the research; model projects on the tasks in the postings and the assessments in the syllabi and exam outlines")}
<knowledge_graph note="what must be learned and in what order; skip nodes the learner holds; every essential node must be taught and assessed by some objective">
${graphText(graph)}
</knowledge_graph>

Design the curriculum from this research and map. Group connected nodes into units, units into modules, and respect the prerequisite edges. Spend the most time on what the evidence shows is most in demand. Teach the expert blind spots explicitly, and plan objectives that expose the listed misconceptions.`;
}

export const CRITIQUE_SYSTEM = `You are an exacting external reviewer of course designs: a practitioner at the target level and an experienced instructional designer. You did not write this draft. Your job is to find what is wrong with it before a learner spends weeks on it. Think hard and check carefully.

Audit the draft against the research, the knowledge graph and these standards:
- Coverage: every target performance is built toward and every essential graph node is taught and assessed by some objective. Expert blind spots and the named standards are covered.
- Evidence: time is spent in proportion to the demand the evidence shows (job postings, syllabi, exam weightings); nothing heavily demanded is missing; projects resemble the real tasks in the sources; no claim leans on a source marked unverified as if it were checked.
- Sequencing: every prerequisite edge is respected; nothing is used before it is taught; difficulty rises steadily; ideas are revisited later in new contexts.
- Efficiency: nothing the learner already holds is re-taught as new; no padding or coverage for its own sake; units are 20-60 minutes; optional material is marked optional.
- Rigor: objectives are observable, and later ones reach apply / analyse / evaluate / create. Nothing is vague ("understand", "be familiar with"). Time-sensitive units are flagged.
- Application: each module's project resembles real work in the field and builds toward the target performances.
- Accuracy: no outdated or wrong claims in titles, summaries or objectives.

Score each dimension 1-5. List concrete issues with the exact fix, most important first. Mark an issue "major" if it would leave the learner unable to reach the target, teach something wrong, or waste substantial time. Verdict "ready" only if there are no major issues.`;

export function critiqueUser(r: CourseRequest, analysis: DomainAnalysis, graph: KnowledgeGraph, draft: Curriculum, evidence?: EvidenceBrief): string {
  return `${describeRequest(r)}

<research>
${analysisText(analysis)}
</research>
${evidenceBlock(evidence, "the real-world sources; check the draft against them")}
<knowledge_graph>
${graphText(graph)}
</knowledge_graph>

<draft_curriculum>
${JSON.stringify(draft)}
</draft_curriculum>

Review the draft.`;
}

export const REFINE_SYSTEM = `${CURRICULUM_SYSTEM}

You are now REFINING a draft curriculum after an independent expert review. Fix every issue the review raised (major ones are mandatory) and cover everything it lists as missing, while keeping what works. Keep ids stable for content that stays the same. Keep the strategy section short: it opens with the target performances, then says how the course gets there.`;

export function refineUser(r: CourseRequest, placement: PlacementResult[] | undefined, analysis: DomainAnalysis, graph: KnowledgeGraph, draft: Curriculum, critique: Critique, evidence?: EvidenceBrief): string {
  return `${curriculumUser(r, placement)}

<research>
${analysisText(analysis)}
</research>
${evidenceBlock(evidence, "the real-world sources behind the research")}
<knowledge_graph>
${graphText(graph)}
</knowledge_graph>

<draft_curriculum>
${JSON.stringify(draft)}
</draft_curriculum>

<expert_review>
${critiqueText(critique)}
</expert_review>

Write the final curriculum.`;
}

// ---------- State ----------

export type StageLog = { stage: PipelineStage; startedAt: string; finishedAt: string; summary: string };

/** Saved between stages in the course's memory folder as plan-pipeline.json. */
export type PipelineState = {
  done: PipelineStage[];
  log: StageLog[];
  evidence?: EvidenceBrief;
  analysis?: DomainAnalysis;
  graph?: KnowledgeGraph;
  draft?: Curriculum;
  critique?: Critique;
  final?: Curriculum;
  /** Class courses: the planning runs against the class material. */
  classMode?: boolean;
  guide?: StudyGuide;
  /** Set when a stage failed; the next request retries that stage. */
  error?: string;
};

export const emptyPipeline = (classMode = false): PipelineState => ({ done: [], log: [], ...(classMode ? { classMode: true } : {}) });

export function nextStage(state: PipelineState): PipelineStage | null {
  return stagesOf(state).find((s) => !state.done.includes(s)) ?? null;
}

/** Refining is skipped when the reviewer found nothing to fix. */
export function needsRefine(c: Critique | undefined): boolean {
  return !!c && (c.verdict === "needs_changes" || c.issues.length > 0 || c.missing.length > 0);
}

/**
 * Clean a model-written knowledge graph: unique ids, edges only between
 * existing nodes, no self-loops, and cycles broken (an edge that would close a
 * cycle is dropped). Mutates and returns the graph.
 */
export function repairGraph(g: KnowledgeGraph): KnowledgeGraph {
  const seen = new Set<string>();
  g.nodes = g.nodes.filter((n) => n.id && !seen.has(n.id) && (seen.add(n.id), true));
  const ids = new Set(g.nodes.map((n) => n.id));
  const adj = new Map<string, Set<string>>();
  const reaches = (from: string, to: string): boolean => {
    const stack = [from];
    const visited = new Set<string>();
    while (stack.length) {
      const x = stack.pop()!;
      if (x === to) return true;
      if (visited.has(x)) continue;
      visited.add(x);
      for (const y of adj.get(x) ?? []) stack.push(y);
    }
    return false;
  };
  const kept: KnowledgeGraph["edges"] = [];
  const dup = new Set<string>();
  for (const e of g.edges) {
    const key = `${e.from}>${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to || dup.has(key)) continue;
    if (reaches(e.to, e.from)) continue; // would close a cycle
    dup.add(key);
    kept.push(e);
    if (!adj.has(e.from)) adj.set(e.from, new Set());
    adj.get(e.from)!.add(e.to);
  }
  g.edges = kept;
  return g;
}

/** One-line findings for the progress view. */
export function stageSummary(stage: PipelineStage, state: PipelineState): string {
  switch (stage) {
    case "guide": {
      const g = state.guide!;
      const high = g.topics.filter((t) => t.importance === "high").length;
      return `${g.topics.length} topics (${high} heavily tested), ${g.assessments.length} quiz${g.assessments.length === 1 ? "" : "zes"} and exams matched to what they cover.`;
    }
    case "evidence":
      return evidenceSummary(state.evidence!);
    case "research": {
      const a = state.analysis!;
      const unverified = a.checks?.unverifiedStandards.length ?? 0;
      return `${a.targetPerformances.length} target performance${a.targetPerformances.length === 1 ? "" : "s"}, ${a.standards.length} standard${a.standards.length === 1 ? "" : "s"} to measure against${unverified && state.evidence?.searched ? ` (${unverified} not confirmed by a source)` : ""}, ${a.misconceptions.length} common misconception${a.misconceptions.length === 1 ? "" : "s"} to watch for.`;
    }
    case "map": {
      const g = state.graph!;
      const essential = g.nodes.filter((n) => n.importance === "essential").length;
      const held = g.nodes.filter((n) => n.learnerHolds).length;
      return `${g.nodes.length} concepts and skills (${essential} essential), ${g.edges.length} prerequisite links${held ? `, ${held} you already hold` : ""}.`;
    }
    case "draft": {
      const d = state.draft!;
      const units = d.modules.reduce((s, m) => s + m.units.length, 0);
      return `${d.modules.length} modules, ${units} units.`;
    }
    case "critique": {
      const c = state.critique!;
      const major = c.issues.filter((i) => i.severity === "major").length;
      const avg = (Object.values(c.scores).reduce((s, x) => s + x, 0) / 5).toFixed(1);
      return c.issues.length || c.missing.length
        ? `Scored ${avg}/5. Found ${major} major and ${c.issues.length - major} minor issue${c.issues.length - major === 1 ? "" : "s"}${c.missing.length ? `, ${c.missing.length} gap${c.missing.length === 1 ? "" : "s"} in coverage` : ""}.`
        : `Scored ${avg}/5. No problems found.`;
    }
    case "refine": {
      const f = state.final!;
      const units = f.modules.reduce((s, m) => s + m.units.length, 0);
      return needsRefine(state.critique) ? `Fixed the review's findings: ${f.modules.length} modules, ${units} units.` : "The draft passed review unchanged.";
    }
  }
}

/** What the browser may see while planning (no full drafts). */
export function publicPipeline(state: PipelineState | null, classMode = false) {
  const s = state ?? emptyPipeline(classMode);
  const next = nextStage(s);
  return {
    stages: stagesOf(s).map((stage) => ({
      stage,
      ...STAGE_LABELS[stage],
      status: s.done.includes(stage) ? ("done" as const) : stage === next ? (s.error ? ("failed" as const) : ("next" as const)) : ("waiting" as const),
      summary: s.log.find((l) => l.stage === stage)?.summary ?? null,
      seconds: (() => {
        const l = s.log.find((x) => x.stage === stage);
        return l ? Math.round((Date.parse(l.finishedAt) - Date.parse(l.startedAt)) / 1000) : null;
      })(),
    })),
    next,
    error: s.error ?? null,
    findings: s.analysis
      ? {
          targetPerformances: s.analysis.targetPerformances.map((t) => t.performance),
          standards: standardNames(s.analysis),
          blindSpots: s.analysis.expertBlindSpots.slice(0, 6),
          demand: (s.analysis.demand ?? []).slice(0, 8).map((d) => `${d.skill} (${d.signal})`),
        }
      : null,
    sources: s.evidence
      ? {
          searched: s.evidence.searched,
          top: s.evidence.sources.slice(0, 10).map((x) => ({ title: x.title, url: x.url, kind: x.kind.replace("_", " "), verified: x.verification === "search" })),
          total: s.evidence.sources.length,
        }
      : null,
    review: s.critique ? { scores: s.critique.scores, fixes: s.critique.issues.slice(0, 8).map((i) => `${i.problem} → ${i.fix}`) } : null,
  };
}
export type PublicPipeline = ReturnType<typeof publicPipeline>;

/** Markdown record of how the plan was built, for the memory folder. */
export function pipelineMarkdown(state: PipelineState): string {
  const lines = ["# How your curriculum was built", ""];
  for (const l of state.log) lines.push(`- **${STAGE_LABELS[l.stage].title}** (${Math.round((Date.parse(l.finishedAt) - Date.parse(l.startedAt)) / 1000)} s): ${l.summary}`);
  if (state.evidence) lines.push("", "## Evidence from real-world sources", "", evidenceText(state.evidence).replace(/^## /gm, "### "));
  if (state.analysis) lines.push("", "## Research", "", analysisText(state.analysis));
  if (state.graph) lines.push("", "## Knowledge map", "", graphText(state.graph));
  if (state.critique) lines.push("", "## Expert review of the draft", "", critiqueText(state.critique));
  return lines.join("\n");
}

// ---------- Text renderings for prompts ----------

function placementText(placement: PlacementResult[] | undefined) {
  return placement?.length
    ? `Placement results (concept: outcome):\n${placement.map((p) => `- [${p.level}] ${p.concept}: ${p.outcome}`).join("\n")}`
    : "No placement quiz was taken; rely on the self-reported level.";
}

function evidenceBlock(e: EvidenceBrief | undefined, note: string): string {
  return e ? `\n<evidence note="${note}">\n${evidenceText(e)}\n</evidence>\n` : "";
}

/** Standards were plain strings before the evidence stage existed; older saved plans still have them. */
type LegacyStandard = string | DomainAnalysis["standards"][number];
export function standardNames(a: DomainAnalysis): string[] {
  return (a.standards as LegacyStandard[]).map((s) => (typeof s === "string" ? s : s.name));
}

export function analysisText(a: DomainAnalysis): string {
  const unverified = new Set(a.checks?.unverifiedStandards ?? []);
  const cite = (ids: string[] | undefined) => (ids?.length ? ` [${ids.join(", ")}]` : "");
  const standards = (a.standards as LegacyStandard[]).map((s) =>
    typeof s === "string" ? s : `${s.name}: ${s.measures}${cite(s.sources)}${unverified.has(s.name) ? " (unverified: no checked source found it)" : ""}`,
  );
  return [
    "Target performances:",
    ...a.targetPerformances.map((t, i) => `${i}. ${t.performance} (conditions: ${t.conditions}; done well when: ${t.criteria})`),
    `Standards: ${standards.join("; ") || "none named"}`,
    `Core skills, most important first: ${a.coreSkills.join("; ")}`,
    ...(a.demand?.length ? ["What the evidence shows is most in demand:", ...a.demand.map((d) => `- ${d.skill}: ${d.signal}${cite(d.sources)}`)] : []),
    ...(a.disagreements?.length ? [`Where sources disagree or the field is changing: ${a.disagreements.join("; ")}`] : []),
    `Expert blind spots: ${a.expertBlindSpots.join("; ")}`,
    "Misconceptions:",
    ...a.misconceptions.map((m) => `- ${m.belief} (why: ${m.why}; fix: ${m.fix})`),
    `Learner start: ${a.learnerStart}`,
    `Traps to avoid: ${a.traps.join("; ")}`,
    ...(a.confidence ? [`How well-evidenced: ${a.confidence}`] : []),
  ].join("\n");
}

export function graphText(g: KnowledgeGraph): string {
  const pre = new Map<string, string[]>();
  for (const e of g.edges) pre.set(e.to, [...(pre.get(e.to) ?? []), e.from]);
  return g.nodes
    .map((n) => `- ${n.id} ${n.name} [${n.kind}, ${n.importance}${n.learnerHolds ? ", learner holds" : ""}]${pre.get(n.id)?.length ? ` needs: ${pre.get(n.id)!.join(", ")}` : ""}`)
    .join("\n");
}

function critiqueText(c: Critique): string {
  return [
    `Verdict: ${c.verdict}. Scores: coverage ${c.scores.coverage}, sequencing ${c.scores.sequencing}, efficiency ${c.scores.efficiency}, rigor ${c.scores.rigor}, application ${c.scores.application}.`,
    ...c.issues.map((i) => `- [${i.severity}] ${i.where}: ${i.problem} Fix: ${i.fix}`),
    c.missing.length ? `Missing: ${c.missing.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export { CurriculumSchema };
