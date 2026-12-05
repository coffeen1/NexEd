import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { CanvasClient, CanvasError, normalizeCanvasUrl, parseCanvasLink } from "../src/class/canvas";
import { extractText, htmlToText } from "../src/class/extract";
import { chunkMaterials, classDigest, mergedAssessments, retrieve, upcoming } from "../src/class/grounding";
import { sampleAssessments, sampleGuide, sampleMaterials, SAMPLE_CLASS_NAME } from "../src/class/sample";
import { FakeLLM } from "../src/engine/fake-llm";
import type { LLM } from "../src/engine/llm";
import { ConflictError, NexEd, NotFoundError } from "../src/engine/service";
import { FileStorage } from "../src/storage/file-storage";

// ---------- Extraction ----------

test("Canvas HTML becomes readable text with structure", () => {
  const text = htmlToText("<h2>Bond pricing</h2><p>Price&nbsp;=&nbsp;PV of coupons &amp; face</p><ul><li>C = rate &times; F / 2</li><li>N = 2 &times; years</li></ul><script>x()</script>");
  assert.match(text, /## Bond pricing/);
  assert.match(text, /Price = PV of coupons & face/);
  assert.match(text, /- C = rate × F \/ 2\n- N = 2 × years/);
  assert.ok(!text.includes("x()"));
});

test("PowerPoint and Word files are read, including speaker notes", async () => {
  const pptx = zipSync({
    "ppt/slides/slide2.xml": strToU8("<p:sld><a:p><a:r><a:t>Yield up</a:t></a:r></a:p><a:p><a:r><a:t>price down</a:t></a:r></a:p></p:sld>"),
    "ppt/slides/slide1.xml": strToU8("<p:sld><a:p><a:r><a:t>Bond prices &amp; yields</a:t></a:r></a:p></p:sld>"),
    "ppt/notesSlides/notesSlide1.xml": strToU8("<p:notes><a:p><a:r><a:t>This is on the quiz</a:t></a:r></a:p></p:notes>"),
  });
  const p = await extractText(pptx, "Lecture 9.pptx");
  assert.equal(p.warning, undefined);
  assert.ok(p.text.indexOf("Slide 1") < p.text.indexOf("Slide 2"), "slides in order");
  assert.match(p.text, /Bond prices & yields\nSpeaker notes: This is on the quiz/);
  assert.match(p.text, /Yield up\nprice down/);

  const docx = zipSync({ "word/document.xml": strToU8('<w:document><w:body><w:p><w:r><w:t xml:space="preserve">Review sheet: </w:t></w:r><w:r><w:t>Midterm covers modules 3-5 and the dividend discount model.</w:t></w:r></w:p></w:body></w:document>') });
  assert.match((await extractText(docx, "review.docx")).text, /Review sheet: Midterm covers modules 3-5/);
});

test("PDFs are read page by page; unreadable files come back with a warning, not an error", async () => {
  const pdf = makePdf("Bond prices move opposite to yields on Quiz 4 and the midterm exam");
  const r = await extractText(pdf, "slides.pdf");
  assert.equal(r.warning, undefined, r.warning);
  assert.match(r.text, /## Page 1/);
  assert.match(r.text, /opposite to yields/);
  assert.match((await extractText(new Uint8Array([1, 2, 3]), "deck.key")).warning ?? "", /PDF/);
  assert.ok((await extractText(new Uint8Array([1, 2, 3]), "broken.pdf")).warning);
});

// ---------- Canvas ----------

test("Canvas addresses are normalised and must be https", () => {
  assert.equal(normalizeCanvasUrl("school.instructure.com"), "https://school.instructure.com");
  assert.equal(normalizeCanvasUrl("https://canvas.uni.edu/courses/123/modules"), "https://canvas.uni.edu");
  assert.throws(() => normalizeCanvasUrl("http://canvas.uni.edu"), CanvasError);
  assert.throws(() => normalizeCanvasUrl("canvas"), CanvasError);
});

const BASE = "https://canvas.test";
const TOKEN = "secret-token-1234567890";
const SESSION = "canvas_session=abc123; _csrf_token=xyz";

/** A small fake Canvas: one course with a syllabus, a module, a page, a file on another host, assignments, a quiz, a calendar exam. */
function fakeCanvas(opts: { hideFiles?: boolean; session?: boolean } = {}) {
  const calls: { url: string; auth: string | null; cookie: string | null }[] = [];
  // Cookie-signed-in requests get Canvas's "while(1);" JSON guard.
  const json = (body: unknown, headers: Record<string, string> = {}) => new Response(`${opts.session ? "while(1);" : ""}${JSON.stringify(body)}`, { status: 200, headers: { "content-type": "application/json", ...headers } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get("authorization");
    const cookie = new Headers(init?.headers).get("cookie");
    calls.push({ url, auth, cookie });
    if (url.startsWith("https://files.example")) return new Response(Buffer.from(makePdf("Lecture slides on bond duration and convexity")), { status: 200 });
    if (opts.session ? cookie !== SESSION : auth !== `Bearer ${TOKEN}`) return opts.session ? new Response(null, { status: 302, headers: { location: `${BASE}/login` } }) : new Response("{}", { status: 401 });
    const u = new URL(url);
    const p = u.pathname.replace("/api/v1", "");
    if (p === "/users/self") return json({ name: "Luke Student", short_name: "Luke" });
    if (p === "/courses" && !u.searchParams.get("page")) return json([{ id: "11", name: "Corporate Finance", course_code: "FIN 3010", term: { name: "Fall" } }], { link: `<${BASE}/api/v1/courses?page=2&per_page=100>; rel="next"` });
    if (p === "/courses") return json([{ id: "12", name: "Statistics", course_code: "STA 2023" }]);
    if (p === "/courses/11") return json({ id: "11", name: "Corporate Finance", course_code: "FIN 3010", syllabus_body: "<p>Midterm 2 is on Nov 20 and covers bonds.</p>" });
    if (p === "/courses/11/modules") return json([{ name: "Module 4: Bonds", items: [{ type: "Page", title: "Bond notes", page_url: "bond-notes" }, { type: "File", title: "Lecture 9", content_id: "77" }, { type: "ExternalUrl", title: "Khan video", external_url: "https://khan.example/bonds" }] }]);
    if (p === "/courses/11/pages") return json([{ url: "bond-notes" }]);
    if (p === "/courses/11/pages/bond-notes") return json({ title: "Bond notes", body: "<p>P = C × annuity factor + F/(1+y/2)^N. Semiannual by default.</p>", html_url: `${BASE}/courses/11/pages/bond-notes` });
    if (p === "/courses/11/assignments") return json([{ id: "5", name: "Quiz 4: Bonds", due_at: "2099-01-10T23:59:00Z", is_quiz_assignment: true, quiz_id: "9", points_possible: 20, description: "<p>Covers module 4.</p>" }, { id: "6", name: "Problem set 5", due_at: "2099-01-12T23:59:00Z", description: "" }]);
    if (p === "/courses/11/quizzes") return json([{ id: "9", title: "Quiz 4: Bonds" }]);
    if (p === "/calendar_events") return json([{ id: "1", title: "Midterm 2", start_at: "2099-01-20T14:00:00Z" }]);
    if (p === "/announcements") return json([{ title: "Quiz 4 next week", posted_at: "2099-01-03", message: "<p>No formula sheet on the quiz.</p>" }]);
    if (p === "/courses/11/files") return opts.hideFiles ? new Response("{}", { status: 403 }) : json([{ id: "77" }]);
    if (p === "/courses/11/files/77") return json({ id: "77", display_name: "Lecture 9.pdf", "content-type": "application/pdf", size: 2000, url: `${BASE}/files/77/download?verifier=abc` });
    if (p === "/files/77/download") return new Response(null, { status: 302, headers: { location: "https://files.example/s3/lecture9.pdf" } });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test("Canvas: lists courses across pages and imports everything a student can see", async () => {
  const { fetchImpl, calls } = fakeCanvas();
  const canvas = new CanvasClient("canvas.test", TOKEN, fetchImpl);
  assert.equal((await canvas.whoAmI()).name, "Luke");
  assert.deepEqual((await canvas.listCourses()).map((c) => c.id), [11, 12]);
  const imp = await canvas.importCourse(11);
  assert.equal(imp.name, "Corporate Finance");
  const titles = imp.materials.map((m) => m.title);
  for (const t of ["Syllabus", "Course modules (outline)", "Bond notes", "Lecture 9.pdf", "Announcements", "Assignment and quiz instructions", "Khan video"]) assert.ok(titles.includes(t), `missing ${t}: ${titles}`);
  assert.match(imp.materials.find((m) => m.title === "Lecture 9.pdf")!.text, /duration and convexity/);
  assert.equal(imp.materials.find((m) => m.title === "Bond notes")!.module, "Module 4: Bonds");
  const quiz = imp.assessments.find((a) => a.title === "Quiz 4: Bonds")!;
  assert.equal(quiz.kind, "quiz");
  assert.equal(imp.assessments.filter((a) => a.title === "Quiz 4: Bonds").length, 1, "quiz not duplicated from /quizzes");
  assert.equal(imp.assessments.find((a) => a.title === "Midterm 2")?.kind, "exam", "exam found in the calendar");
  // The token goes only to the school's Canvas, never to the file host.
  for (const c of calls) assert.equal(c.auth !== null, c.url.startsWith(BASE), c.url);
});

test("Canvas: hidden parts become warnings; a bad token is a clear error without the token in it", async () => {
  const { fetchImpl } = fakeCanvas({ hideFiles: true });
  const imp = await new CanvasClient(BASE, TOKEN, fetchImpl).importCourse(11);
  assert.ok(imp.warnings.some((w) => /Files list/.test(w)));
  assert.ok(imp.materials.some((m) => m.title === "Lecture 9.pdf"), "module files still read");
  await assert.rejects(
    () => new CanvasClient(BASE, "wrong-token-000000", fetchImpl).whoAmI(),
    (e: Error) => e instanceof CanvasError && /didn't accept/.test(e.message) && !e.message.includes("wrong-token"),
  );
});

test("Canvas class links give the school address and the course", () => {
  assert.deepEqual(parseCanvasLink("https://uni.instructure.com/courses/4567/modules"), { baseUrl: "https://uni.instructure.com", courseId: 4567 });
  assert.deepEqual(parseCanvasLink("canvas.uni.edu"), { baseUrl: "https://canvas.uni.edu", courseId: null });
});

test("Canvas with a school sign-in: imports through the session cookie, which never leaves the school's Canvas", async () => {
  const { fetchImpl, calls } = fakeCanvas({ session: true });
  const canvas = new CanvasClient(BASE, { kind: "session", cookie: SESSION }, fetchImpl);
  assert.equal((await canvas.whoAmI()).name, "Luke");
  assert.deepEqual((await canvas.listCourses()).map((c) => c.id), [11, 12]);
  const imp = await canvas.importCourse(11);
  assert.ok(imp.materials.some((m) => m.title === "Lecture 9.pdf"));
  for (const c of calls) {
    assert.equal(c.auth, null, "no token header in session mode");
    assert.equal(c.cookie !== null, c.url.startsWith(BASE), c.url);
  }
  // Signed out: Canvas bounces to its login page; that reads as "sign in again", not a crash.
  await assert.rejects(
    () => new CanvasClient(BASE, { kind: "session", cookie: "canvas_session=old" }, fetchImpl).whoAmI(),
    (e: Error) => e instanceof CanvasError && e.status === 401 && /sign-in has expired/.test(e.message) && !e.message.includes("old"),
  );
});

// ---------- Grounding ----------

test("retrieval finds the class passages on a unit's topic", () => {
  const chunks = chunkMaterials(sampleMaterials());
  const hits = retrieve(chunks, "Price a semiannual coupon bond from its coupon rate, maturity and YTM", 4000);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].title, "Bond pricing notes");
  assert.ok(!hits.some((h) => h.title === "Dividend discount model"));
  const digest = classDigest(sampleMaterials(), 5000);
  assert.ok(digest.includes('title="Syllabus"') && digest.includes('title="Dividend discount model"'), "every document gets a share");
});

test("upcoming assessments: tests first, syllabus-only exams merged from the study guide", () => {
  const now = new Date();
  const merged = mergedAssessments(sampleAssessments(now), sampleGuide(now));
  assert.ok(merged.some((a) => a.id === "g1" && a.title === "Midterm 2" && a.origin === "guide"));
  const next = upcoming(merged, now);
  assert.equal(next[0].title, "Quiz 4: Bond valuation");
  assert.ok(!next.some((a) => a.kind === "assignment"), "assignments drop out when tests are dated");
  assert.ok(!next.some((a) => a.id === "a100"), "past quiz left out");
});

// ---------- The whole flow ----------

/** Records every prompt so tests can see what the model was given. */
class SpyLLM implements LLM {
  users: { system: string; user: string }[] = [];
  firstMessages: string[] = [];
  constructor(private readonly inner = new FakeLLM()) {}
  structured: LLM["structured"] = (args) => {
    this.users.push({ system: args.system, user: args.user });
    return this.inner.structured(args);
  };
  text: LLM["text"] = (args) => this.inner.text(args);
  stream: LLM["stream"] = (args) => {
    this.firstMessages.push(args.messages[0]?.content ?? "");
    return this.inner.stream(args);
  };
}

test("study for my class: material → study guide → plan aimed at the soonest test → grounded lessons and tutoring", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-class-"));
  try {
    const llm = new SpyLLM();
    const nexed = new NexEd(new FileStorage(dir), llm);
    const course = await nexed.createClassCourse("local", { info: { name: SAMPLE_CLASS_NAME, source: "sample" }, materials: sampleMaterials(), assessments: sampleAssessments(), hoursPerWeek: 5 });
    assert.equal(course.class?.ready, false);

    // Planning waits until the learner says the material is in.
    await assert.rejects(() => nexed.buildCurriculumStep("local", course.id), ConflictError);
    await nexed.addClassMaterials("local", course.id, [{ id: "n1", kind: "note", title: "My notes", text: "Prof said: know premium vs discount cold.", addedAt: new Date().toISOString() }]);
    await nexed.setClassReady("local", course.id);
    const first = await nexed.buildCurriculumStep("local", course.id);
    assert.equal(first.pipeline.stages[0].stage, "guide");
    assert.equal(first.pipeline.stages[0].status, "done");
    const guideCall = llm.users.find((u) => u.user.includes("<class_materials>"))!;
    assert.match(guideCall.user, /Bond pricing notes/);
    assert.match(guideCall.user, /know premium vs discount cold/, "the learner's own notes are read");
    await nexed.buildCurriculum("local", course.id);

    // Every planning stage saw the class brief and the study guide.
    const planning = llm.users.filter((u) => u.user.includes("<class_material note"));
    assert.ok(planning.length >= 4, `planning stages with class brief: ${planning.length}`);
    assert.match(planning[0].user, /Quiz 4: Bond valuation/);

    const view = await nexed.overview("local", course.id);
    assert.equal(view.plan?.next, "m1u1", "units for the soonest quiz come first");
    const prep = view.studyGuide!;
    assert.equal(prep.assessments[0].title, "Quiz 4: Bond valuation");
    assert.deepEqual(prep.assessments[0].units.map((u) => u.id), ["m1u1", "m1u2"]);
    assert.ok(prep.assessments.some((a) => a.title === "Midterm 2"), "exam from the syllabus shows up");
    assert.equal(prep.assessments[0].practiceAvailable, false);

    // Lessons are grounded in the class material.
    const lesson = await nexed.lesson("local", course.id, "m1u1");
    assert.match(lesson.lesson.title, /semiannual/i);
    const lessonPrompt = llm.users.filter((u) => u.user.includes("Unit m1u1:")).pop()!;
    assert.match(lessonPrompt.user, /<class_material note=/);
    assert.match(lessonPrompt.user, /Bond pricing notes/);
    assert.match(lessonPrompt.user, /This prepares for: Quiz 4: Bond valuation/);

    // So is the tutor.
    const session = await nexed.startSession("local", course.id, "m1u1", "learn");
    let reply = "";
    for await (const c of nexed.tutorReply("local", course.id, session.id, null)) reply += c;
    assert.match(reply, /semiannual/);
    assert.match(llm.firstMessages.at(-1)!, /<excerpt from="Bond pricing notes/);

    // Exam prep needs something studied first, then practises only that test's material.
    await assert.rejects(() => nexed.startSession("local", course.id, "practice", "practice", { assessmentId: "g2" }), NotFoundError);
    for await (const _ of nexed.tutorReply("local", course.id, session.id, "C = $30 and N = 20")) void _;
    await nexed.endSession("local", course.id, session.id);
    const practice = await nexed.startSession("local", course.id, "practice", "practice", { assessmentId: "a101" });
    assert.ok(practice.objectiveIds.length > 0 && practice.objectiveIds.every((id) => id.startsWith("m1u1") || id.startsWith("m1u2")), `${practice.objectiveIds}`);

    // Class page: no full text sent, rewrite guide works.
    const cv = await nexed.classView("local", course.id);
    assert.ok(cv.materials.every((m) => !("text" in m)));
    assert.equal((await nexed.rewriteStudyGuide("local", course.id)).topics.length, sampleGuide().topics.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ordinary courses get no class material in their prompts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-class-"));
  try {
    const llm = new SpyLLM();
    const nexed = new NexEd(new FileStorage(dir), llm);
    const course = await nexed.createCourse("local", { topic: "Real estate finance", currentLevel: "beginner", targetLevel: "expert", hoursPerWeek: 5, goal: "", background: "" }, false);
    const r = await nexed.buildCurriculumStep("local", course.id);
    assert.equal(r.pipeline.stages[0].stage, "research");
    await nexed.buildCurriculum("local", course.id);
    await nexed.lesson("local", course.id, "m1u1");
    assert.ok(llm.users.every((u) => !u.user.includes("<class_material")));
    assert.equal((await nexed.overview("local", course.id)).studyGuide, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** A minimal one-page PDF with a line of text, with correct xref offsets. */
function makePdf(line: string): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
