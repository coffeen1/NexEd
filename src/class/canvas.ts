import { randomUUID } from "node:crypto";
import { cap, extractText, htmlToText } from "./extract";
import type { AssessmentKind, ClassAssessment, ClassMaterial, ClassMaterials } from "./types";

/**
 * Read a student's own Canvas course through the Canvas REST API, as the
 * student. Two ways in:
 * - a personal access token (Account → Settings → New access token), where the
 *   school allows students to make one;
 * - the student's own signed-in browser session (see browser-login.ts): they
 *   sign in to their school in a real browser window, Duo and all, and NexEd
 *   borrows that session's cookies. NexEd never sees the password.
 * Either credential is only ever sent to the school's own Canvas URL, and is
 * never logged or put in an error message.
 */

export type CanvasAuth = { kind: "token"; token: string } | { kind: "session"; cookie: string; userAgent?: string };

export class CanvasError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** "school.instructure.com", "https://canvas.school.edu/courses/123" → "https://canvas.school.edu". */
export function normalizeCanvasUrl(input: string): string {
  let s = input.trim();
  if (!s) throw new CanvasError("Enter your school's Canvas address.");
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new CanvasError("That doesn't look like a web address. Copy it from your browser while you're on Canvas, e.g. https://yourschool.instructure.com");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !local) throw new CanvasError("Canvas addresses start with https://");
  if (!local && !u.hostname.includes(".")) throw new CanvasError("Enter the full Canvas address, e.g. yourschool.instructure.com");
  return u.origin;
}

/** "https://canvas.school.edu/courses/123/modules" → { baseUrl, courseId: 123 }. courseId is null for a plain Canvas address. */
export function parseCanvasLink(input: string): { baseUrl: string; courseId: number | null } {
  const baseUrl = normalizeCanvasUrl(input);
  const m = input.match(/\/courses\/(\d+)/);
  return { baseUrl, courseId: m ? Number(m[1]) : null };
}

/** Canvas puts "while(1);" in front of JSON for cookie-signed-in requests. */
export function parseCanvasJson(text: string): unknown {
  return JSON.parse(text.replace(/^\s*while\(1\);/, ""));
}

export type CanvasCourse = { id: number; name: string; courseCode: string; term: string | null; endAt: string | null };

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

export type ImportOptions = {
  /** Most files to download and read. */
  maxFiles?: number;
  /** Skip files bigger than this. */
  maxFileBytes?: number;
  /** Called with a short status line as the import goes. */
  onProgress?: (line: string) => void;
};

export type CanvasImport = ClassMaterials & { name: string; courseCode: string; warnings: string[] };

const now = () => new Date().toISOString();
const mid = () => randomUUID().replace(/-/g, "").slice(0, 10);

export class CanvasClient {
  readonly baseUrl: string;
  private readonly auth: CanvasAuth;
  constructor(
    baseUrl: string,
    auth: string | CanvasAuth,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    this.baseUrl = normalizeCanvasUrl(baseUrl);
    this.auth = typeof auth === "string" ? { kind: "token", token: auth } : auth;
    if (this.auth.kind === "token" && !this.auth.token.trim()) throw new CanvasError("Paste your Canvas access token.");
    if (this.auth.kind === "session" && !this.auth.cookie.trim()) throw new CanvasError("Sign in to Canvas first.");
  }

  get authKind(): CanvasAuth["kind"] {
    return this.auth.kind;
  }

  private headers(): Record<string, string> {
    const accept = "application/json+canvas-string-ids, application/json";
    return this.auth.kind === "token"
      ? { Authorization: `Bearer ${this.auth.token}`, Accept: accept }
      : { Cookie: this.auth.cookie, Accept: accept, "X-Requested-With": "XMLHttpRequest", ...(this.auth.userAgent ? { "User-Agent": this.auth.userAgent } : {}) };
  }

  private async request(pathOrUrl: string): Promise<Response> {
    const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${this.baseUrl}/api/v1${pathOrUrl}`;
    // Only ever send the token or session to this Canvas.
    if (new URL(url).origin !== this.baseUrl) throw new CanvasError("Refusing to send your Canvas sign-in to another site.");
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers: this.headers(), redirect: "manual" });
    } catch {
      throw new CanvasError(`Couldn't reach ${this.baseUrl}. Check the address and your internet connection.`, 502);
    }
    if (res.status === 401)
      throw new CanvasError(
        this.auth.kind === "token"
          ? "Canvas didn't accept that token. Make a new one under Account → Settings → New access token, and paste it again."
          : "Your Canvas sign-in has expired. Sign in to Canvas again.",
        401,
      );
    // A signed-out session gets bounced to the school's login page instead of a 401.
    if (this.auth.kind === "session" && res.status >= 300 && res.status < 400 && isLoginRedirect(res.headers.get("location"), url))
      throw new CanvasError("Your Canvas sign-in has expired. Sign in to Canvas again.", 401);
    return res;
  }

  private async json<T = Json>(path: string): Promise<T> {
    const res = await this.request(path);
    if (res.status >= 300 && res.status < 400) throw new CanvasError("Canvas redirected the request. Use your school's Canvas address exactly as it appears in your browser.", 502);
    if (!res.ok) throw new CanvasError(`Canvas returned an error (${res.status}) for ${path.split("?")[0]}.`, res.status === 404 ? 404 : 502);
    return parseCanvasJson(await res.text()) as T;
  }

  /** Follow Canvas's Link-header pagination. */
  private async all<T = Json>(path: string, limit = 1000): Promise<T[]> {
    const out: T[] = [];
    let next: string | null = `${path}${path.includes("?") ? "&" : "?"}per_page=100`;
    while (next && out.length < limit) {
      const res = await this.request(next);
      if (!res.ok) throw new CanvasError(`Canvas returned an error (${res.status}) for ${path.split("?")[0]}.`, res.status === 404 ? 404 : res.status === 403 ? 403 : 502);
      out.push(...(parseCanvasJson(await res.text()) as T[]));
      next = res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    }
    return out;
  }

  /** Check the sign-in and return who it belongs to. */
  async whoAmI(): Promise<{ name: string }> {
    const me = await this.json<{ name?: string; short_name?: string }>("/users/self");
    return { name: me.short_name || me.name || "Canvas user" };
  }

  /** The student's current courses (and recent past ones, for finals season). */
  async listCourses(): Promise<CanvasCourse[]> {
    const rows = await this.all<Json>("/courses?enrollment_state=active&include[]=term&state[]=available&state[]=completed");
    return rows
      .filter((c) => c.name && !c.access_restricted_by_date)
      .map((c) => ({
        id: Number(c.id),
        name: String(c.name),
        courseCode: String(c.course_code ?? ""),
        term: ((c.term as Json | undefined)?.name as string | undefined) ?? null,
        endAt: (c.end_at as string | null) ?? null,
      }));
  }

  /**
   * Pull everything a student can see that helps them study: syllabus, module
   * pages, files (read as text), assignment and quiz descriptions with due
   * dates, exam dates from the calendar, and announcements. Parts the
   * instructor has hidden are skipped with a warning, never a failure.
   */
  async importCourse(courseId: number, opts: ImportOptions = {}): Promise<CanvasImport> {
    const { maxFiles = 80, maxFileBytes = 40 * 1024 * 1024, onProgress } = opts;
    const warnings: string[] = [];
    const materials: ClassMaterial[] = [];
    const assessments: ClassAssessment[] = [];
    const tryPart = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await fn();
      } catch (e) {
        if (e instanceof CanvasError && e.status === 401) throw e;
        warnings.push(`${label}: not available to students in this course${e instanceof CanvasError && e.status !== 403 && e.status !== 404 ? ` (${e.message})` : ""}.`);
        return fallback;
      }
    };
    const c = `/courses/${courseId}`;

    onProgress?.("Reading the course and syllabus");
    const course = await this.json<Json>(`${c}?include[]=syllabus_body&include[]=term`);
    const name = String(course.name ?? `Course ${courseId}`);
    const syllabus = htmlToText(course.syllabus_body as string | undefined);
    if (syllabus) materials.push({ id: mid(), kind: "syllabus", title: "Syllabus", text: cap(syllabus), source: "Canvas syllabus", url: `${this.baseUrl}${c}/assignments/syllabus`, addedAt: now() });

    onProgress?.("Reading modules");
    const modules = await tryPart("Modules", () => this.all<Json>(`${c}/modules?include[]=items`), []);
    const pageModule = new Map<string, string>();
    const fileModule = new Map<string, string>();
    const outline: string[] = [];
    for (const m of modules) {
      const items = (m.items as Json[] | undefined) ?? [];
      outline.push(`## ${m.name}`, ...items.map((i) => `- ${i.title} (${i.type})`));
      for (const i of items) {
        if (i.type === "Page" && i.page_url) pageModule.set(String(i.page_url), String(m.name));
        if (i.type === "File" && i.content_id != null) fileModule.set(String(i.content_id), String(m.name));
        if (i.type === "ExternalUrl" && i.external_url)
          materials.push({ id: mid(), kind: "link", title: String(i.title), text: `Link in module "${m.name}": ${i.external_url}`, module: String(m.name), url: String(i.external_url), source: "Canvas module link", addedAt: now() });
      }
    }
    if (outline.length) materials.push({ id: mid(), kind: "module", title: "Course modules (outline)", text: cap(outline.join("\n")), source: "Canvas modules", addedAt: now() });

    onProgress?.("Reading pages");
    const pageUrls = new Set(pageModule.keys());
    for (const p of await tryPart("Pages list", () => this.all<Json>(`${c}/pages?published=true`, 300), [])) if (p.url) pageUrls.add(String(p.url));
    await pool([...pageUrls].slice(0, 200), 4, async (url) => {
      const page = await tryPart(`Page ${url}`, () => this.json<Json>(`${c}/pages/${encodeURIComponent(url)}`), null);
      const text = htmlToText(page?.body as string | undefined);
      if (page && text) materials.push({ id: mid(), kind: "page", title: String(page.title ?? url), text: cap(text), module: pageModule.get(url), source: "Canvas page", url: String(page.html_url ?? ""), addedAt: now() });
    });

    onProgress?.("Reading assignments and quizzes");
    const assignments = await tryPart("Assignments", () => this.all<Json>(`${c}/assignments?order_by=due_at`), []);
    const quizzes = await tryPart("Quizzes", () => this.all<Json>(`${c}/quizzes`), []);
    const descriptions: string[] = [];
    const quizIdsFromAssignments = new Set(assignments.map((a) => a.quiz_id).filter((x) => x != null).map(String));
    for (const a of assignments) {
      const kind = assessmentKind(String(a.name), !!a.is_quiz_assignment || a.quiz_id != null || (a.submission_types as string[] | undefined)?.includes("online_quiz") === true);
      const description = htmlToText(a.description as string | undefined);
      assessments.push({ id: `a${a.id}`, title: String(a.name), kind, dueAt: (a.due_at as string | null) ?? null, points: (a.points_possible as number | null) ?? null, description: description.slice(0, 4000), origin: "canvas" });
      if (description) descriptions.push(`## ${a.name}${a.due_at ? ` (due ${String(a.due_at).slice(0, 10)})` : ""}\n${description}`);
    }
    for (const q of quizzes) {
      if (quizIdsFromAssignments.has(String(q.id))) continue;
      const description = htmlToText(q.description as string | undefined);
      assessments.push({ id: `q${q.id}`, title: String(q.title), kind: assessmentKind(String(q.title), true), dueAt: (q.due_at as string | null) ?? null, points: (q.points_possible as number | null) ?? null, description: description.slice(0, 4000), origin: "canvas" });
      if (description) descriptions.push(`## ${q.title}\n${description}`);
    }
    if (descriptions.length) materials.push({ id: mid(), kind: "assignment", title: "Assignment and quiz instructions", text: cap(descriptions.join("\n\n")), source: "Canvas assignments", addedAt: now() });

    onProgress?.("Reading the calendar and announcements");
    const events = await tryPart("Calendar", () => this.all<Json>(`/calendar_events?context_codes[]=course_${courseId}&type=event&all_events=true`, 300), []);
    for (const e of events) {
      const title = String(e.title ?? "");
      if (/\b(exam|midterm|mid-term|final|test|quiz)\b/i.test(title) && !assessments.some((a) => a.title === title))
        assessments.push({ id: `e${e.id}`, title, kind: assessmentKind(title, false), dueAt: (e.start_at as string | null) ?? null, description: htmlToText(e.description as string | undefined).slice(0, 2000), origin: "canvas" });
    }
    const announcements = await tryPart("Announcements", () => this.all<Json>(`/announcements?context_codes[]=course_${courseId}&start_date=2000-01-01&end_date=2100-01-01`, 60), []);
    const ann = announcements.map((a) => `## ${a.title} (${String(a.posted_at ?? "").slice(0, 10)})\n${htmlToText(a.message as string | undefined)}`).filter((t) => t.length > 20);
    if (ann.length) materials.push({ id: mid(), kind: "announcement", title: "Announcements", text: cap(ann.join("\n\n")), source: "Canvas announcements", addedAt: now() });

    onProgress?.("Downloading and reading files");
    const fileIds = new Set(fileModule.keys());
    for (const f of await tryPart("Files list", () => this.all<Json>(`${c}/files`, 500), [])) fileIds.add(String(f.id));
    let skippedBig = 0;
    let skippedCount = 0;
    const ids = [...fileIds];
    if (ids.length > maxFiles) skippedCount = ids.length - maxFiles;
    await pool(ids.slice(0, maxFiles), 3, async (id) => {
      const meta = await tryPart(`File ${id}`, () => this.json<Json>(`${c}/files/${id}`), null);
      if (!meta?.url) return;
      const title = String(meta.display_name ?? meta.filename ?? `File ${id}`);
      if (Number(meta.size ?? 0) > maxFileBytes) {
        skippedBig++;
        return;
      }
      const mime = String(meta["content-type"] ?? "");
      if (/^(image|video|audio)\//.test(mime)) return;
      try {
        const bytes = await this.download(String(meta.url));
        const { text, warning } = await extractText(bytes, title, mime);
        materials.push({ id: mid(), kind: "file", title, text, module: fileModule.get(id), source: "Canvas file", ...(warning ? { warning } : {}), addedAt: now() });
      } catch {
        warnings.push(`Couldn't download "${title}".`);
      }
    });
    if (skippedBig) warnings.push(`${skippedBig} file${skippedBig > 1 ? "s were" : " was"} over ${Math.round(maxFileBytes / 1024 / 1024)} MB and skipped.`);
    if (skippedCount) warnings.push(`Only the first ${maxFiles} files were read; ${skippedCount} more were skipped. Upload any important ones yourself.`);

    // Modules first, in course order; then everything else.
    const order: Record<string, number> = { syllabus: 0, module: 1, announcement: 2, assignment: 3, page: 4, file: 5, link: 6 };
    materials.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
    assessments.sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
    return { name, courseCode: String(course.course_code ?? ""), materials, assessments, warnings };
  }

  /** File URLs redirect to storage on another host: follow it without the token or cookies. */
  private async download(url: string): Promise<Uint8Array> {
    let res = await this.request(url);
    for (let hops = 0; res.status >= 300 && res.status < 400 && hops < 5; hops++) {
      const loc = res.headers.get("location");
      if (!loc) break;
      const next = new URL(loc, url).toString();
      res = new URL(next).origin === this.baseUrl ? await this.request(next) : await this.fetchImpl(next, { redirect: "follow" });
    }
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

function isLoginRedirect(location: string | null, from: string): boolean {
  if (!location) return false;
  const to = new URL(location, from);
  return to.origin === new URL(from).origin && /^\/login\b/.test(to.pathname);
}

export function assessmentKind(title: string, isQuiz: boolean): AssessmentKind {
  if (/\b(exam|midterm|mid-term|final|test|prelim)\b/i.test(title)) return "exam";
  if (isQuiz || /\bquiz\b/i.test(title)) return "quiz";
  return "assignment";
}

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}
