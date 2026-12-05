import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FakeLLM } from "../src/engine/fake-llm";
import {
  assembleEvidence,
  checkLinks,
  evidenceText,
  gatherEvidence,
  normalizeUrl,
  parseInvestigatorReply,
  sourceQuality,
  type LensResult,
} from "../src/engine/field-research";
import { groundAnalysis, nextStage, stagesOf, standardNames, type DomainAnalysis, type PipelineState } from "../src/engine/curriculum-pipeline";
import type { LLM } from "../src/engine/llm";
import { NexEd, PIPELINE_DOC } from "../src/engine/service";
import { MemoryStorage } from "../src/storage/memory-storage";
import { ChatGPTLLM, ChatGPTTokens } from "../src/providers/chatgpt-llm";
import { newHostId } from "../src/providers/chatgpt-auth";
import { SettingsStore } from "../src/providers/settings";

const request = { topic: "Real estate", currentLevel: "beginner", targetLevel: "advanced", hoursPerWeek: 3, goal: "Become an acquisitions analyst", background: "" } as const;
const NOW = new Date("2026-12-05T00:00:00Z");

const reply = (findings: { claim: string; urls: string[]; kind?: string; published?: string }[], gaps: string[] = []) =>
  parseInvestigatorReply(
    JSON.stringify({
      findings: findings.map((f) => ({ claim: f.claim, detail: "", sources: f.urls.map((url) => ({ url, title: url, kind: f.kind ?? "syllabus", published: f.published ?? "2025" })) })),
      gaps,
    }),
  );

test("investigator replies are parsed through fences and stray prose; empty or broken ones are rejected", () => {
  const ok = parseInvestigatorReply('Here you go:\n```json\n{"findings":[{"claim":"x","sources":[{"url":"https://a.edu/s","kind":"weird"}]}]}\n```');
  assert.equal(ok!.findings[0].sources[0].kind, "other", "unknown kinds fall back instead of failing");
  assert.equal(parseInvestigatorReply("no json here"), null);
  assert.equal(parseInvestigatorReply('{"findings":[]}'), null);
});

test("URLs compare without tracking parameters, fragments, www or trailing slashes", () => {
  assert.equal(normalizeUrl("https://www.Uni.edu/fin301/?utm_source=x#top"), normalizeUrl("https://uni.edu/fin301"));
  assert.notEqual(normalizeUrl("https://uni.edu/a?id=1"), normalizeUrl("https://uni.edu/a?id=2"));
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
});

test("source quality favours primary, official, recent, search-verified sources", () => {
  const base = { url: "https://uni.edu/syllabus", kind: "syllabus" as const, published: "2025", verification: "search" as const };
  const syllabus = sourceQuality(base, 1, NOW);
  assert.ok(syllabus > sourceQuality({ ...base, url: "https://reddit.com/r/x", kind: "practitioner" }, 1, NOW), "community hosts rank low whatever kind is claimed");
  assert.ok(syllabus > sourceQuality({ ...base, published: "2012" }, 1, NOW), "old pages lose weight");
  assert.ok(syllabus > sourceQuality({ ...base, verification: "cited" }, 1, NOW), "pages the search tool never saw lose weight");
  assert.ok(sourceQuality({ ...base, kind: "other" }, 1, NOW) >= 0.9 * 0.9, ".edu/.gov hosts count as official");
});

test("evidence is checked: unseen pages, junk hosts and dead links are dropped, duplicates merged, gaps named", () => {
  const results: LensResult[] = [
    {
      lens: "curricula",
      searched: true,
      toolSources: [{ url: "https://uni.edu/re-finance", title: "RE Finance syllabus" }, { url: "https://college.edu/re", title: "RE 300" }],
      reply: reply([
        { claim: "Syllabi teach NOI before cap rates", urls: ["https://uni.edu/re-finance?utm_source=g", "https://college.edu/re"] },
        { claim: "Invented course the tool never returned", urls: ["https://made-up.edu/course"] },
        { claim: "Homework dump", urls: ["https://www.coursehero.com/file/1"] },
        { claim: "Gone page", urls: ["https://college.edu/old"] },
      ]),
    },
    { lens: "standards", searched: true, toolSources: [], reply: null, error: "timeout" },
  ];
  const e = assembleEvidence(results, new Map([["https://college.edu/old", false]]), NOW);
  assert.equal(e.findings.length, 1);
  assert.equal(e.findings[0].claim, "Syllabi teach NOI before cap rates");
  assert.deepEqual(e.findings[0].sources, ["S1", "S2"]);
  assert.equal(e.sources.length, 2, "only sources still in use, the utm variant merged");
  assert.equal(e.sources[0].title, "RE Finance syllabus", "titles come from the search tool");
  assert.ok(e.sources.every((s) => s.verification === "search"));
  assert.equal(e.stats.deadLinks, 1);
  assert.equal(e.stats.dropped, 2, "the unsupported finding and the junk-only finding");
  assert.ok(e.gaps.some((g) => /Formal standards.*search failed \(timeout\)/.test(g)));
  assert.ok(e.gaps.some((g) => /How strong programmes teach it: fewer than two/.test(g)), "one strong finding is flagged as thin");
  assert.match(evidenceText(e), /S1 RE Finance syllabus .*verified by search/);
});

test("when the model searched but the tool listed no pages, findings are kept and labelled unconfirmed", () => {
  const e = assembleEvidence([{ lens: "practice", searched: true, toolSources: [], reply: reply([{ claim: "Postings ask for Argus", urls: ["https://jobs.com/1"], kind: "job_posting" }]) }], new Map(), NOW);
  assert.equal(e.findings.length, 1);
  assert.equal(e.sources[0].verification, "cited");
});

test("without web search the investigators answer from memory, and the brief says it is unverified", async () => {
  const fake = new FakeLLM();
  // A provider with no searchText at all.
  const noSearch: LLM = { structured: (a) => fake.structured(a), text: (a) => fake.text(a), stream: (a) => fake.stream(a) };
  const e = await gatherEvidence(noSearch, request, { checkLinks: false, now: NOW });
  assert.equal(e.searched, false);
  assert.ok(e.sources.every((s) => s.verification === "memory"));
  assert.ok(e.findings.some((f) => /recalled course outline/i.test(f.claim)), "nothing to check against, so nothing is dropped");
  assert.match(evidenceText(e), /UNVERIFIED/);
});

test("all four angles fail → a clear error, so the stage can be retried", async () => {
  const broken: LLM = {
    structured: async () => { throw new Error("x"); },
    text: async () => { throw new Error("usage limit"); },
    stream: async function* () {},
  };
  await assert.rejects(gatherEvidence(broken, request, { checkLinks: false }), /Field research failed: usage limit/);
});

test("link checks: 404/410 count as gone, network failures stay unknown, reserved hosts are never fetched", async () => {
  const fetched: string[] = [];
  const f = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    fetched.push(`${init?.method} ${url}`);
    if (url.includes("gone")) return new Response("", { status: 404 });
    if (url.includes("nohead")) return new Response("", { status: init?.method === "HEAD" ? 405 : 200 });
    if (url.includes("down")) throw new Error("ECONNRESET");
    return new Response("", { status: 200 });
  }) as typeof fetch;
  const r = await checkLinks(["https://a.edu/gone", "https://a.edu/ok", "https://a.edu/nohead", "https://a.edu/down", "https://jobs.example/x"], f);
  assert.equal(r.get("https://a.edu/gone"), false);
  assert.equal(r.get("https://a.edu/ok"), true);
  assert.equal(r.get("https://a.edu/nohead"), true, "falls back to GET when HEAD isn't allowed");
  assert.equal(r.has("https://a.edu/down"), false);
  assert.ok(!fetched.some((x) => x.includes(".example")));
});

test("the analysis is grounded in code: unknown source ids removed, unbacked standards flagged", () => {
  const e = assembleEvidence(
    [{ lens: "standards", searched: true, toolSources: [{ url: "https://ccim.com/ci101", title: "CI 101" }], reply: reply([{ claim: "CI 101 outline", urls: ["https://ccim.com/ci101"], kind: "exam_outline" }]) }],
    new Map(),
    NOW,
  );
  const a = {
    standards: [
      { name: "CI 101", measures: "cash flow", sources: ["S1"] },
      { name: "Imaginary Board Exam", measures: "?", sources: ["S9"] },
    ],
    demand: [{ skill: "NOI", signal: "all", sources: ["S1", "S7"] }],
  } as unknown as DomainAnalysis;
  groundAnalysis(a, e);
  assert.deepEqual(a.standards[1].sources, []);
  assert.deepEqual(a.demand[0].sources, ["S1"]);
  assert.deepEqual(a.checks, { unverifiedStandards: ["Imaginary Board Exam"], unknownIds: 2 });
  assert.deepEqual(standardNames({ standards: ["Old string standard"] } as unknown as DomainAnalysis), ["Old string standard"], "older saved plans still read");
});

test("planning starts with evidence; the brief feeds research and is shown with its sources", async () => {
  const storage = new MemoryStorage();
  const users: { system: string; user: string }[] = [];
  class Spy extends FakeLLM {
    override structured: FakeLLM["structured"] = (args) => {
      users.push(args);
      return super.structured(args);
    };
  }
  const app = new NexEd(storage, new Spy());
  const course = await app.createCourse("l", request, false);
  const first = await app.buildCurriculumStep("l", course.id);
  assert.equal(first.pipeline.stages[0].stage, "evidence");
  assert.match(first.pipeline.stages[0].summary!, /Checked \d+ sources on the live web/);
  assert.match(first.pipeline.stages[0].summary!, /Dropped 1 unsupported/, "the demo's unconfirmed page is thrown out");
  assert.ok(first.pipeline.sources!.top.length > 0 && first.pipeline.sources!.top.every((s) => s.verified));
  await app.buildCurriculum("l", course.id);
  const research = users.find((u) => u.user.includes("<evidence>"));
  assert.ok(research, "the research stage sees the evidence");
  assert.match(research!.user, /Junior acquisitions analysts underwrite/);
  assert.ok(users.some((u) => u.user.includes('<evidence note="the real-world sources; check the draft')), "the expert review checks against the sources");
  const state = await storage.getDoc<PipelineState>("l", course.id, PIPELINE_DOC);
  assert.deepEqual(state!.analysis!.checks!.unverifiedStandards, []);
  const status = await app.planningStatus("l", course.id);
  assert.ok(status.findings!.demand.length > 0);
  assert.match((await app.memory("l", course.id)).planning, /## Evidence from real-world sources[\s\S]*### Sources/);
});

test("a plan already past research when this shipped carries on without an evidence stage", () => {
  const legacy: PipelineState = { done: ["research"], log: [] };
  assert.equal(nextStage(legacy), "map");
  assert.ok(!stagesOf(legacy).includes("evidence"));
  assert.ok(!stagesOf({ classMode: true, done: [] }).includes("evidence"), "class courses ground in the class material instead");
  assert.equal(nextStage({ done: [], log: [] }), "evidence");
});

// ---------- ChatGPT web search ----------

const sse = (events: object[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

async function chatgpt(dir: string, handler: (body: Record<string, unknown>) => Response) {
  const store = SettingsStore.forDataDir(dir);
  await store.update((s) => {
    s.provider = "chatgpt";
    s.chatgpt = { hostId: newHostId(), clientId: "c", accessToken: "at", refreshToken: "rt", expiresAt: Date.now() + 3_600_000, email: null, model: "gpt-x", connectedAt: null };
  });
  const bodies: Record<string, unknown>[] = [];
  const f = (async (_u: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    return handler(body);
  }) as typeof fetch;
  return { llm: new ChatGPTLLM(new ChatGPTTokens(store, f), f), bodies };
}

test("ChatGPT research turns on the hosted web_search tool and collects the pages it consulted and cited", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-fr-"));
  try {
    const { llm, bodies } = await chatgpt(dir, () =>
      sse([
        { type: "response.output_item.done", item: { type: "web_search_call", action: { sources: [{ type: "url", url: "https://uni.edu/a" }] } } },
        { type: "response.output_text.delta", delta: "{}" },
        { type: "response.output_text.annotation.added", annotation: { type: "url_citation", url: "https://jobs.com/1", title: "Analyst" } },
        { type: "response.completed", response: { output: [{ type: "message", content: [{ type: "output_text", annotations: [{ type: "url_citation", url: "https://uni.edu/a", title: "Syllabus A" }] }] }], usage: {} } },
      ]),
    );
    const r = await llm.searchText({ system: "s", user: "u" });
    assert.deepEqual(bodies[0].tools, [{ type: "web_search" }]);
    assert.deepEqual(bodies[0].include, ["web_search_call.action.sources"]);
    assert.equal(r.searched, true);
    assert.deepEqual(r.sources.map((s) => [s.url, s.title]).sort(), [["https://jobs.com/1", "Analyst"], ["https://uni.edu/a", "Syllabus A"]]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("if the ChatGPT model refuses web search, research retries without it and says it didn't search", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-fr-"));
  try {
    const { llm, bodies } = await chatgpt(dir, (body) =>
      body.tools
        ? new Response(JSON.stringify({ error: { message: "Tool 'web_search' is not supported with this model", param: "tools" } }), { status: 400 })
        : sse([{ type: "response.output_text.delta", delta: "hi" }, { type: "response.completed", response: { usage: {} } }]),
    );
    const r = await llm.searchText({ system: "s", user: "u" });
    assert.equal(r.searched, false);
    assert.equal(r.text, "hi");
    assert.equal(bodies.length, 2);
    await llm.searchText({ system: "s", user: "u" });
    assert.equal(bodies.length, 3, "remembers the refusal and doesn't ask again");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
