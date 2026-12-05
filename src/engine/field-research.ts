import { z } from "zod";
import { searchOrRecall, type LLM, type UsageSink, type WebSource } from "./llm";
import { describeRequest } from "./prompts";
import type { CourseRequest } from "./types";

/**
 * Field research grounded in real sources, before the expert analysis.
 *
 * Four investigators look at the target level from different angles, each
 * with the provider's live web search where it has one (ChatGPT plan sign-in
 * and Claude API both do):
 *
 *   practice   – what people at the target level are actually asked to do
 *                (job postings, role descriptions, hiring rubrics; for
 *                non-career goals, competition rules, grading rubrics).
 *   curricula  – how strong programmes teach it (university syllabi, course
 *                catalogues, textbook contents, respected online courses).
 *   standards  – formal yardsticks (certification exam outlines with weights,
 *                bodies of knowledge, licensing, national frameworks).
 *   pitfalls   – practitioner and educator experience: common mistakes,
 *                misconceptions, what has changed recently.
 *
 * Their findings are then checked in code, not taken on trust: every finding
 * must cite a source; a source counts as verified only if the search tool
 * itself returned or cited that page (a URL the model typed from memory does
 * not count); dead links are dropped; sources are graded by kind and recency;
 * and coverage gaps are named, so the synthesis knows where evidence is thin.
 */

export const LENSES = ["practice", "curricula", "standards", "pitfalls"] as const;
export type Lens = (typeof LENSES)[number];

export const SOURCE_KINDS = [
  "job_posting",
  "syllabus",
  "exam_outline",
  "standard",
  "official_docs",
  "textbook",
  "course",
  "research",
  "practitioner",
  "community",
  "other",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const LENS_BRIEF: Record<Lens, { title: string; ask: string }> = {
  practice: {
    title: "What the target level really demands",
    ask: `Find what people at the learner's target level are actually expected to do. For a career goal, read several real, recent job postings and role descriptions for the matching role and seniority (different employers), plus hiring rubrics or interview guides if they exist. Note the tasks, tools and skills that recur and roughly how often. For a non-career goal (a hobby, an exam, personal projects), find the equivalent: grading rubrics, competition or performance criteria, what accomplished people at that level can do.`,
  },
  curricula: {
    title: "How strong programmes teach it",
    ask: `Find how respected programmes teach this subject up to the target level: university course syllabi and catalogue entries (name the institution and course code), the tables of contents of widely used textbooks, and well-regarded online courses or bootcamps. Note the topics they agree on, the order they teach them in, the projects and assessments they use, and where they differ.`,
  },
  standards: {
    title: "Formal standards and exams",
    ask: `Find the formal yardsticks for this level, if any exist: certification or licensing exam content outlines (with their section weights), professional bodies of knowledge, competency frameworks (e.g. O*NET, SFIA, national curricula or qualification frameworks), and official style or practice standards. Only report ones you actually find. If none exist for this goal, say so plainly rather than inventing one.`,
  },
  pitfalls: {
    title: "Where learners go wrong and what has changed",
    ask: `Find what practitioners and educators say about learning this: the most common mistakes and misconceptions (education research where it exists), what experienced people wish they had learned earlier, what courses usually get wrong or over-teach, and what has changed in the last few years (tools, rules, versions, methods) that older material gets wrong.`,
  },
};

export const LENS_TITLES: Record<Lens, string> = Object.fromEntries(LENSES.map((l) => [l, LENS_BRIEF[l].title])) as Record<Lens, string>;

export const INVESTIGATOR_SYSTEM = `You are a meticulous research librarian and subject-matter expert gathering evidence for the design of a personalised course. You investigate one angle of the field and report findings, each tied to the specific source it came from.

Rules:
- Search the web. Prefer primary, authoritative and recent sources: official exam outlines, university syllabi, real job postings, standards bodies, official documentation, peer-reviewed research. Use community posts only for practitioner experience, and say so.
- Look at several independent sources, not one. Note when sources agree (that's strong evidence) and when they conflict.
- Every finding must name the exact page it came from (URL and title). Never invent a source, a URL, a course code, a standard or an exam. If you could not find something, say so in "gaps".
- Findings are specific and useful for designing the course ("7 of 9 postings for junior data analysts ask for SQL window functions"), not generic ("SQL is important").
- Record the publication or last-updated date when the page shows one.`;

export function investigatorUser(lens: Lens, r: CourseRequest, today = new Date()): string {
  const b = LENS_BRIEF[lens];
  return `Today is ${today.toISOString().slice(0, 10)}. Research this angle of the field for the learner below.

<angle name="${lens}">${b.title}
${b.ask}
</angle>

<learner>
${describeRequest(r)}
</learner>

Search as much as you need (aim for 6-12 distinct, high-quality sources). Then reply with only a JSON object (no code fences, no prose) of this shape:
{"findings":[{"claim":"one specific finding","detail":"supporting specifics: numbers, names, quotes, how many sources agree","sources":[{"url":"https://...","title":"page title","kind":"one of ${SOURCE_KINDS.join(" | ")}","published":"YYYY or YYYY-MM if shown, else empty"}]}],"gaps":["what you looked for and could not find"]}`;
}

// ---------- Parsing what an investigator returns ----------

const ReplySourceSchema = z.object({
  url: z.string(),
  title: z.string().catch(""),
  kind: z.enum(SOURCE_KINDS).catch("other"),
  published: z.string().catch(""),
});
const ReplySchema = z.object({
  findings: z
    .array(z.object({ claim: z.string(), detail: z.string().catch(""), sources: z.array(ReplySourceSchema).catch([]) }))
    .catch([]),
  gaps: z.array(z.string()).catch([]),
});
type Reply = z.infer<typeof ReplySchema>;

/** Pull the JSON out of an investigator's reply, tolerating code fences, citations markup or stray prose. */
export function parseInvestigatorReply(raw: string): Reply | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const text = (fenced ? fenced[1] : raw).trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = ReplySchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return parsed.success && parsed.data.findings.length ? parsed.data : null;
  } catch {
    return null;
  }
}

// ---------- Evidence brief (saved between stages) ----------

export type Verification = "search" | "cited" | "memory";

export type EvidenceSource = {
  id: string;
  url: string;
  title: string;
  kind: SourceKind;
  published: string;
  /** search: the search tool returned or cited this page. cited: the model named it during a searched answer but the tool never returned it. memory: no search was possible. */
  verification: Verification;
  /** True if a link check reached the page; false if it was gone (404/410); absent if not checked. */
  live?: boolean;
  /** 0-1, from kind, verification, recency and corroboration. */
  quality: number;
};

export type EvidenceFinding = { lens: Lens; claim: string; detail: string; sources: string[] };

export type EvidenceBrief = {
  searched: boolean;
  sources: EvidenceSource[];
  findings: EvidenceFinding[];
  gaps: string[];
  /** Counts for the progress view. */
  stats: { lensesSearched: number; verified: number; dropped: number; deadLinks: number };
};

const KIND_WEIGHT: Record<SourceKind, number> = {
  exam_outline: 1,
  standard: 1,
  syllabus: 0.95,
  official_docs: 0.9,
  research: 0.9,
  job_posting: 0.85,
  textbook: 0.8,
  course: 0.7,
  practitioner: 0.6,
  community: 0.4,
  other: 0.4,
};

const COMMUNITY_HOSTS = /(^|\.)(reddit\.com|quora\.com|stackexchange\.com|stackoverflow\.com|medium\.com|substack\.com|youtube\.com|facebook\.com|x\.com|twitter\.com|tiktok\.com|pinterest\.com)$/i;
const SPAM_HOSTS = /(^|\.)(coursehero\.com|chegg\.com|studocu\.com|scribd\.com|brainly\.com|bartleby\.com)$/i;
const OFFICIAL_HOST = /(\.gov|\.edu|\.mil|\.ac\.[a-z]{2}|\.edu\.[a-z]{2}|\.gov\.[a-z]{2})$/i;

/** Canonical form for comparing URLs: no tracking parameters, fragment, "www." or trailing slash. */
export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$|ref_src|source$)/i.test(k)) u.searchParams.delete(k);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    const q = u.searchParams.toString();
    return `${host}${path}${q ? `?${q}` : ""}`;
  } catch {
    return null;
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** Grade a source 0-1. Exported for tests. */
export function sourceQuality(s: Pick<EvidenceSource, "url" | "kind" | "published" | "verification">, corroboration: number, now = new Date()): number {
  const host = hostOf(s.url);
  let kind = s.kind;
  if (COMMUNITY_HOSTS.test(host) && kind !== "community") kind = "community";
  let q = KIND_WEIGHT[kind];
  if (OFFICIAL_HOST.test(host)) q = Math.max(q, 0.9);
  const year = Number(s.published.match(/\b(19|20)\d{2}\b/)?.[0]);
  if (year) {
    const age = now.getUTCFullYear() - year;
    if (age <= 2) q += 0.05;
    else if (age >= 8) q -= 0.15;
    else if (age >= 5) q -= 0.05;
  }
  q *= s.verification === "search" ? 1 : s.verification === "cited" ? 0.6 : 0.45;
  q += Math.min(0.1, 0.05 * Math.max(0, corroboration - 1));
  return Math.round(Math.max(0, Math.min(1, q)) * 100) / 100;
}

/** Check links in parallel; a page counts as gone only on 404 or 410. Network failures leave it unchecked. */
export async function checkLinks(urls: string[], fetchImpl: typeof fetch = fetch, timeoutMs = 6000): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  // Reserved names (RFC 2606/6761) never resolve; the offline demo uses them.
  const reserved = (u: string) => /(^|\.)(example|test|invalid|localhost)$|^example\.(com|org|net|edu)$/.test(hostOf(u));
  await Promise.all(
    urls.filter((u) => !reserved(u)).map(async (url) => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        let res = await fetchImpl(url, { method: "HEAD", redirect: "follow", signal: ctl.signal });
        if (res.status === 405 || res.status === 403 || res.status === 501) res = await fetchImpl(url, { method: "GET", redirect: "follow", signal: ctl.signal });
        if (res.status === 404 || res.status === 410) out.set(url, false);
        else if (res.ok) out.set(url, true);
      } catch {
        // Unreachable from here (offline, blocked, slow): not evidence that the page is gone.
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return out;
}

export type LensResult = { lens: Lens; reply: Reply | null; searched: boolean; toolSources: WebSource[]; error?: string };

/**
 * Turn the investigators' raw replies into a checked evidence brief:
 * dedupe sources, mark which ones the search tool really saw, drop junk and
 * dead links, grade quality, keep the strongest findings and name the gaps.
 */
export function assembleEvidence(results: LensResult[], linkStatus: Map<string, boolean> = new Map(), now = new Date()): EvidenceBrief {
  const searched = results.some((r) => r.searched);
  const seenByTool = new Set<string>();
  const toolTitle = new Map<string, string>();
  for (const r of results)
    for (const s of r.toolSources) {
      const n = normalizeUrl(s.url);
      if (n) {
        seenByTool.add(n);
        if (s.title && s.title !== s.url) toolTitle.set(n, s.title);
      }
    }

  type Draft = Omit<EvidenceSource, "id" | "quality"> & { key: string; uses: number };
  const byKey = new Map<string, Draft>();
  const findings: (EvidenceFinding & { keys: string[] })[] = [];
  let dropped = 0;
  let deadLinks = 0;
  const gaps: string[] = [];

  for (const r of results) {
    if (!r.reply) {
      gaps.push(`${LENS_TITLES[r.lens]}: ${r.error ? `the search failed (${r.error})` : "no usable findings came back"}.`);
      continue;
    }
    for (const g of r.reply.gaps) if (g.trim()) gaps.push(`${LENS_TITLES[r.lens]}: ${g.trim()}`);
    for (const f of r.reply.findings) {
      const keys: string[] = [];
      let hadDead = false;
      for (const s of f.sources) {
        const key = normalizeUrl(s.url);
        if (!key || SPAM_HOSTS.test(hostOf(s.url))) continue;
        if (linkStatus.get(s.url) === false) {
          deadLinks++;
          hadDead = true;
          continue;
        }
        const verification: Verification = !r.searched ? "memory" : seenByTool.has(key) ? "search" : "cited";
        const prev = byKey.get(key);
        if (prev) {
          prev.uses++;
          if (verification === "search") prev.verification = "search";
          if (!prev.published && s.published) prev.published = s.published;
        } else {
          byKey.set(key, {
            key,
            url: s.url.trim(),
            title: toolTitle.get(key) || s.title || hostOf(s.url),
            kind: s.kind,
            published: s.published,
            verification,
            ...(linkStatus.has(s.url) ? { live: linkStatus.get(s.url) } : {}),
            uses: 1,
          });
        }
        if (!keys.includes(key)) keys.push(key);
      }
      // A finding with no usable source isn't evidence.
      if (!keys.length || !f.claim.trim()) {
        if (!hadDead) dropped++;
        continue;
      }
      findings.push({ lens: r.lens, claim: f.claim.trim(), detail: f.detail.trim(), sources: [], keys });
    }
  }

  // Grade, and when search ran, drop findings resting only on pages the tool never saw.
  const graded = [...byKey.values()].map((d) => ({ ...d, quality: sourceQuality(d, d.uses, now) }));
  const quality = new Map(graded.map((g) => [g.key, g]));
  // Only where the tool reported its pages for that angle; some models search without listing them.
  const reported = new Set(results.filter((r) => r.searched && r.toolSources.length).map((r) => r.lens));
  const kept = findings.filter((f) => {
    if (!reported.has(f.lens)) return true;
    const ok = f.keys.some((k) => quality.get(k)!.verification === "search");
    if (!ok) dropped++;
    return ok;
  });
  // Strongest first within each lens, capped so the brief stays readable.
  const score = (f: (typeof kept)[number]) => Math.max(...f.keys.map((k) => quality.get(k)!.quality)) + 0.03 * f.keys.length;
  const capped = LENSES.flatMap((lens) =>
    kept
      .filter((f) => f.lens === lens)
      .sort((a, b) => score(b) - score(a))
      .slice(0, 14),
  );

  // Number only the sources still in use, best first.
  const used = new Set(capped.flatMap((f) => f.keys));
  const ordered = graded.filter((g) => used.has(g.key)).sort((a, b) => b.quality - a.quality);
  const idOf = new Map(ordered.map((g, i) => [g.key, `S${i + 1}`]));
  const sources: EvidenceSource[] = ordered.map(({ key, uses: _uses, ...g }) => ({ ...g, id: idOf.get(key)! }));

  for (const lens of LENSES) {
    const strong = capped.filter((f) => f.lens === lens && f.keys.some((k) => quality.get(k)!.verification === "search" && quality.get(k)!.quality >= 0.6));
    if (results.some((r) => r.lens === lens && r.reply) && strong.length < 2)
      gaps.push(`${LENS_TITLES[lens]}: fewer than two findings backed by strong, verified sources; treat this angle as weakly evidenced.`);
  }

  return {
    searched,
    sources,
    findings: capped.map(({ keys, ...f }) => ({ ...f, sources: keys.map((k) => idOf.get(k)!) })),
    gaps,
    stats: {
      lensesSearched: results.filter((r) => r.searched && r.reply).length,
      verified: sources.filter((s) => s.verification === "search").length,
      dropped,
      deadLinks,
    },
  };
}

/** Run the four investigators in parallel and check what they bring back. */
export async function gatherEvidence(
  llm: LLM,
  r: CourseRequest,
  opts: { onUsage?: UsageSink; fetchImpl?: typeof fetch; checkLinks?: boolean; now?: Date; lensTimeoutMs?: number } = {},
): Promise<EvidenceBrief> {
  const now = opts.now ?? new Date();
  // One slow angle shouldn't sink the whole stage (serverless limit is 300 s); it becomes a named gap.
  const budget = opts.lensTimeoutMs ?? 210_000;
  const results = await Promise.all(
    LENSES.map(async (lens): Promise<LensResult> => {
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const res = await Promise.race([
          searchOrRecall(llm, { system: INVESTIGATOR_SYSTEM, user: investigatorUser(lens, r, now), effort: "medium", maxSearches: 10, onUsage: opts.onUsage }),
          new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), budget))),
        ]).finally(() => clearTimeout(timer));
        return { lens, reply: parseInvestigatorReply(res.text), searched: res.searched, toolSources: res.sources };
      } catch (e) {
        return { lens, reply: null, searched: false, toolSources: [], error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  if (results.every((x) => !x.reply)) {
    const firstError = results.find((x) => x.error)?.error;
    throw new Error(firstError ? `Field research failed: ${firstError}` : "Field research came back empty. Please try again.");
  }
  const urls = [...new Set(results.flatMap((x) => x.reply?.findings.flatMap((f) => f.sources.map((s) => s.url.trim())) ?? []))].filter((u) => normalizeUrl(u)).slice(0, 60);
  const links = opts.checkLinks === false ? new Map<string, boolean>() : await checkLinks(urls, opts.fetchImpl);
  return assembleEvidence(results, links, now);
}

// ---------- Text for prompts and the memory folder ----------

const VERIFY_LABEL: Record<Verification, string> = { search: "verified by search", cited: "cited, not confirmed by search", memory: "from model memory, unverified" };

export function evidenceText(e: EvidenceBrief): string {
  const lines: string[] = [];
  lines.push(
    e.searched
      ? `Live web research: ${e.sources.length} sources (${e.stats.verified} confirmed by the search tool).`
      : "No live web search was available. These findings come from the model's own knowledge and are UNVERIFIED: weigh them accordingly and do not present them as checked facts.",
  );
  for (const lens of LENSES) {
    const fs = e.findings.filter((f) => f.lens === lens);
    if (!fs.length) continue;
    lines.push("", `## ${LENS_TITLES[lens]}`);
    for (const f of fs) lines.push(`- ${f.claim}${f.detail ? ` (${f.detail})` : ""} [${f.sources.join(", ")}]`);
  }
  if (e.gaps.length) lines.push("", "## Gaps in the evidence", ...e.gaps.map((g) => `- ${g}`));
  lines.push("", "## Sources (best first)");
  for (const s of e.sources) lines.push(`- ${s.id} ${s.title} (${s.kind.replace("_", " ")}${s.published ? `, ${s.published}` : ""}; quality ${s.quality}; ${VERIFY_LABEL[s.verification]}) ${s.url}`);
  return lines.join("\n");
}

export function evidenceSummary(e: EvidenceBrief): string {
  const count = (k: SourceKind[]) => e.sources.filter((s) => k.includes(s.kind)).length;
  const kinds: [number, string, string][] = [
    [count(["job_posting"]), "job posting", "job postings"],
    [count(["syllabus", "course"]), "syllabus or course", "syllabi and courses"],
    [count(["exam_outline", "standard"]), "exam outline or standard", "exam outlines and standards"],
    [count(["research"]), "research paper", "research papers"],
  ];
  const parts = kinds.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  const head = e.searched
    ? `Checked ${e.sources.length} sources on the live web (${e.stats.verified} confirmed by search)`
    : `No live web search available, so ${e.sources.length} sources from the model's knowledge, unverified`;
  const dropped = e.stats.dropped + e.stats.deadLinks;
  return `${head}${parts.length ? `: ${parts.join(", ")}` : ""}.${dropped ? ` Dropped ${dropped} unsupported or dead-link finding${dropped === 1 ? "" : "s"}.` : ""}`;
}
