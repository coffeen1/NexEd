import type { Curriculum, Unit } from "../engine/types";
import type { ClassAssessment, ClassInfo, ClassMaterial, StudyGuide } from "./types";

/**
 * How the class material reaches the AI:
 *  - the study guide reads a digest of everything (classDigest),
 *  - curriculum planning reads the study guide and the dates (classBrief),
 *  - lessons, answer keys, checks and the tutor read the passages most
 *    relevant to the unit at hand (groundingFor), found by keyword retrieval.
 */

// ---------- Retrieval ----------

export type Chunk = { title: string; module?: string; text: string };

const STOP = new Set(
  "the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who boy did its let put say she too use that with have this will your from they know want been good much some time very when come here just like long make many over such take than them well were what which their there these then into more also only would could about other after first never those where while being shall should under each most must both does done because between through during before again further once same few nor own off yet able using used use per may might".split(" "),
);

export function terms(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9][a-z0-9'-]*[a-z0-9]|[a-z0-9]/g) ?? [])
    .map((w) => w.replace(/'s$/, "").replace(/(ies)$/, "y").replace(/([^s])s$/, "$1"))
    .filter((w) => (w.length > 2 || /\d/.test(w)) && !STOP.has(w));
}

/** Split materials into ~1,500 character passages on paragraph boundaries. */
export function chunkMaterials(materials: ClassMaterial[], size = 1500): Chunk[] {
  const out: Chunk[] = [];
  for (const m of materials) {
    if (!m.text.trim()) continue;
    let buf = "";
    for (const para of m.text.split(/\n(?=\n|## )/)) {
      if (buf && buf.length + para.length > size) {
        out.push({ title: m.title, module: m.module, text: buf.trim() });
        buf = "";
      }
      if (para.length > size * 2) {
        for (let i = 0; i < para.length; i += size) out.push({ title: m.title, module: m.module, text: para.slice(i, i + size).trim() });
      } else buf += `${para}\n`;
    }
    if (buf.trim()) out.push({ title: m.title, module: m.module, text: buf.trim() });
  }
  return out;
}

/** BM25 over passages. Good enough to find the slides and pages on a topic without an embedding service. */
export function retrieve(chunks: Chunk[], query: string, budgetChars = 12_000, maxChunks = 10): Chunk[] {
  const q = [...new Set(terms(query))];
  if (!q.length || !chunks.length) return [];
  const docs = chunks.map((c) => terms(`${c.title} ${c.module ?? ""} ${c.text}`));
  const avg = docs.reduce((s, d) => s + d.length, 0) / docs.length || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length;
  const scored = docs.map((d, i) => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.length / avg)));
    }
    return { i, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const out: Chunk[] = [];
  let used = 0;
  // Drop weak matches: a passage sharing one common word with the query is noise.
  const floor = (scored[0]?.score ?? 0) * 0.25;
  for (const s of scored) {
    if (s.score <= 0 || s.score < floor || out.length >= maxChunks) break;
    const c = chunks[s.i];
    if (used + c.text.length > budgetChars && out.length) continue;
    out.push(c);
    used += c.text.length;
  }
  return out;
}

// ---------- Dates ----------

export function dayDiff(iso: string, now = new Date()): number {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a - b) / 86_400_000);
}

export function whenLabel(iso: string | null, now = new Date()): string {
  if (!iso) return "date unknown";
  const n = dayDiff(iso, now);
  const date = iso.slice(0, 10);
  if (n < 0) return `${date}, ${-n} day${n === -1 ? "" : "s"} ago`;
  if (n === 0) return `${date}, today`;
  if (n === 1) return `${date}, tomorrow`;
  return `${date}, in ${n} days`;
}

/** Quizzes and exams that haven't happened yet, soonest first. Assignments only if nothing else is dated. */
export function upcoming(assessments: ClassAssessment[], now = new Date()): ClassAssessment[] {
  const future = assessments.filter((a) => a.dueAt && dayDiff(a.dueAt, now) >= 0).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));
  const tests = future.filter((a) => a.kind === "exam" || a.kind === "quiz");
  return tests.length ? tests : future;
}

/** The study guide's view of assessments (with dates found in the syllabus) merged over the imported list. */
export function mergedAssessments(assessments: ClassAssessment[], guide: StudyGuide | null): ClassAssessment[] {
  if (!guide) return assessments;
  const out = assessments.map((a) => ({ ...a }));
  for (const g of guide.assessments) {
    const hit = out.find((a) => a.id === g.id) ?? out.find((a) => a.title.toLowerCase() === g.title.toLowerCase());
    const date = /^\d{4}-\d{2}-\d{2}/.test(g.date) ? g.date : null;
    if (hit) {
      if (!hit.dueAt && date) hit.dueAt = date;
    } else if (g.kind === "exam" || g.kind === "quiz") {
      out.push({ id: g.id, title: g.title, kind: g.kind, dueAt: date, description: g.format, origin: "guide" });
    }
  }
  return out.sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
}

// ---------- Text for prompts ----------

const PRIORITY_KINDS = new Set(["syllabus", "module", "announcement", "assignment", "note"]);

/**
 * Everything the study guide reads, inside a character budget: the syllabus,
 * outline, instructions, announcements and the learner's notes in full (they
 * say what is tested), then every other document trimmed to a fair share.
 */
export function classDigest(materials: ClassMaterial[], budget = 320_000): string {
  const block = (m: ClassMaterial, text: string) =>
    `<material title="${m.title.replace(/"/g, "'")}" kind="${m.kind}"${m.module ? ` module="${m.module.replace(/"/g, "'")}"` : ""}>\n${text}\n</material>`;
  const first = materials.filter((m) => PRIORITY_KINDS.has(m.kind) && m.text.trim());
  const rest = materials.filter((m) => !PRIORITY_KINDS.has(m.kind) && m.text.trim());
  const parts: string[] = [];
  let left = budget;
  for (const m of first) {
    const t = m.text.slice(0, Math.max(4000, Math.floor(budget / 6)));
    parts.push(block(m, t));
    left -= t.length;
  }
  // Water-filling: small documents keep everything, big ones share what is left.
  const sorted = [...rest].sort((a, b) => a.text.length - b.text.length);
  let remaining = sorted.length;
  for (const m of sorted) {
    const share = Math.max(1500, Math.floor(Math.max(0, left) / Math.max(1, remaining)));
    const t = m.text.length > share ? `${m.text.slice(0, share)}\n[…shortened]` : m.text;
    parts.push(block(m, t));
    left -= t.length;
    remaining--;
  }
  return parts.join("\n\n");
}

export function assessmentLines(assessments: ClassAssessment[], now = new Date()): string {
  if (!assessments.length) return "No graded work found yet.";
  return assessments
    .map((a) => `- [${a.id}] ${a.title} (${a.kind}; ${whenLabel(a.dueAt, now)}${a.points ? `; ${a.points} pts` : ""})${a.description ? `: ${a.description.slice(0, 400).replace(/\s+/g, " ")}` : ""}`)
    .join("\n");
}

export function guideText(g: StudyGuide): string {
  return [
    g.overview,
    "",
    "Assessments:",
    ...g.assessments.map((a) => `- [${a.id}] ${a.title} (${a.kind}${a.date ? `, ${a.date}` : ""}${a.weight ? `, ${a.weight}` : ""}) covers ${a.covers.join(", ") || "unknown"}${a.format ? `. Format: ${a.format}` : ""}`),
    "",
    "Topics:",
    ...g.topics.map(
      (t) =>
        `- ${t.id} ${t.name} [${t.importance}]: ${t.summary}\n  Must know: ${t.keyPoints.join("; ")}${t.formulas.length ? `\n  Formulas/rules: ${t.formulas.join("; ")}` : ""}${t.pitfalls.length ? `\n  Pitfalls: ${t.pitfalls.join("; ")}` : ""}${t.sources.length ? `\n  From: ${t.sources.join("; ")}` : ""}`,
    ),
    g.gaps.length ? `\nGaps in the material: ${g.gaps.join("; ")}` : "",
  ].join("\n");
}

export const CLASS_PLANNING_NOTE = `This course prepares the learner for a specific class they are taking right now. The finish line is doing well on that class's upcoming quizzes and exams, not general expertise in the field:
- The target performances are answering the kinds of questions the upcoming assessments will ask, under their conditions (time, formula sheet, calculator, open or closed book).
- The standard is this class: its syllabus, the instructor's material and notation. Teach in the instructor's terms, formulas and conventions; where the class does something differently from common practice, follow the class.
- Cover every high-importance topic in the study guide. Leave out material the class doesn't test, unless it is a prerequisite the learner lacks.
- Order the units so material for the soonest assessment comes first. Past assessments matter only as prerequisites or for a cumulative final.
- Set each unit's "assessments" to the ids of the assessments it prepares for.
- Size the plan to the time left before the assessments. Projects are optional; prefer exam-style practice problems.`;

/** The class context added to every curriculum planning stage. */
export function classBrief(info: ClassInfo, assessments: ClassAssessment[], guide: StudyGuide | null, now = new Date()): string {
  return `<class_material note="the learner's own class: plan from this">
Class: ${info.name}
Today: ${now.toISOString().slice(0, 10)}

${CLASS_PLANNING_NOTE}

Graded work (soonest first):
${assessmentLines(assessments, now)}
${guide ? `\nStudy guide written from the class material:\n${guideText(guide)}` : ""}
</class_material>`;
}

export function unitQuery(unit: Pick<Unit, "title" | "summary" | "objectives">): string {
  return `${unit.title} ${unit.title} ${unit.summary} ${unit.objectives.map((o) => o.text).join(" ")}`;
}

/** Which assessments a unit prepares for (from the plan), as text. */
export function unitAssessments(unit: Unit & { assessments?: string[] }, assessments: ClassAssessment[], now = new Date()): string {
  const ids = unit.assessments ?? [];
  const hits = assessments.filter((a) => ids.includes(a.id));
  return hits.map((a) => `${a.title} (${whenLabel(a.dueAt, now)})`).join("; ");
}

/**
 * The passages of class material most relevant to some objectives, plus the
 * assessment they're for: appended to lesson, answer-key, check and tutor
 * prompts so teaching follows the class.
 */
export function groundingFor(opts: {
  info: ClassInfo;
  query: string;
  chunks: Chunk[];
  guide: StudyGuide | null;
  assessments: ClassAssessment[];
  forAssessments?: string;
  budgetChars?: number;
  now?: Date;
}): string {
  const { info, query, chunks, guide, assessments, forAssessments, budgetChars = 12_000, now = new Date() } = opts;
  const hits = retrieve(chunks, query, budgetChars);
  const qTerms = new Set(terms(query));
  const topics = (guide?.topics ?? [])
    .map((t) => ({ t, score: terms(`${t.name} ${t.summary} ${t.keyPoints.join(" ")}`).filter((w) => qTerms.has(w)).length }))
    .filter((x) => x.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ t }) => `- ${t.name}: ${t.keyPoints.join("; ")}${t.formulas.length ? ` | Formulas: ${t.formulas.join("; ")}` : ""}${t.pitfalls.length ? ` | Pitfalls: ${t.pitfalls.join("; ")}` : ""}`);
  const next = upcoming(assessments, now).slice(0, 3);
  return `

<class_material note="the learner's own class (${info.name.replace(/"/g, "'")}): ground the teaching in it">
Use the instructor's terms, notation, formulas and worked-example style from these passages. Where they conflict with general practice, teach the class's version and mention the difference briefly. Pitch practice at the level and question style of the class's assessments. You may name the source ("as your slides on ... put it"). Don't claim the material says something it doesn't; if it is silent, teach from your own knowledge.
${forAssessments ? `This prepares for: ${forAssessments}\n` : ""}${next.length ? `Coming up: ${next.map((a) => `${a.title} (${whenLabel(a.dueAt, now)})`).join("; ")}\n` : ""}${topics.length ? `\nStudy guide notes:\n${topics.join("\n")}\n` : ""}${hits.length ? `\nRelevant passages:\n${hits.map((c) => `<excerpt from="${c.title.replace(/"/g, "'")}${c.module ? ` · ${c.module.replace(/"/g, "'")}` : ""}">\n${c.text}\n</excerpt>`).join("\n")}` : "\n(No closely matching passages in the class material.)"}
</class_material>`;
}

/** Units in a plan that prepare for one assessment. */
export function unitsFor(curriculum: Curriculum, assessmentId: string): Unit[] {
  return curriculum.modules.flatMap((m) => m.units).filter((u) => (u as Unit & { assessments?: string[] }).assessments?.includes(assessmentId));
}
