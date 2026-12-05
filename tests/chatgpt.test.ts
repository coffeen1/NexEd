import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { buildAuthorizeUrl, completeSignIn, isValidHostId, loopbackRedirectUri, newHostId, refreshConnection, TOKEN_URL } from "../src/providers/chatgpt-auth";
import { ChatGPTLLM, ChatGPTTokens, ChatGPTUsageLimitError, extractJson, toInput } from "../src/providers/chatgpt-llm";
import { ProviderRouter } from "../src/providers/router";
import { type ChatGPTConnection, SettingsStore } from "../src/providers/settings";
import { FakeLLM } from "../src/engine/fake-llm";
import type { Usage } from "../src/engine/usage";

const conn = (over: Partial<ChatGPTConnection> = {}): ChatGPTConnection => ({
  hostId: newHostId(), clientId: null, accessToken: null, refreshToken: null, expiresAt: 0, email: null, model: null, connectedAt: null, ...over,
});

type Call = { url: string; init?: RequestInit };
function fakeFetch(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { f, calls };
}

const sse = (events: object[]) =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

test("host id is a UUID URN, the only form OpenAI accepts", () => {
  const id = newHostId();
  assert.match(id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.ok(isValidHostId(id));
  assert.ok(!isValidHostId("nexed-0b6f3c4e-8a1d-4f2b-9c3e-5d6a7b8c9d0e"));
  assert.ok(!isValidHostId(""));
});

test("authorize URL registers on first sign-in with PKCE and a 127.0.0.1 callback", () => {
  const c = conn();
  const { url, pending } = buildAuthorizeUrl(c, loopbackRedirectUri(3000));
  const q = new URL(url).searchParams;
  assert.equal(q.get("client_id"), "dynamic_agent_client");
  assert.equal(q.get("ext_agent_host_id"), c.hostId);
  assert.equal(q.get("agent_name_hint"), "NexEd");
  assert.equal(q.get("redirect_uri"), "http://127.0.0.1:3000/api/auth/chatgpt/callback");
  assert.equal(q.get("code_challenge_method"), "S256");
  assert.ok(q.get("scope")!.includes("chatgpt.tokens.use.direct"));
  assert.equal(q.get("state"), pending.state);
  // Later sign-ins reuse the issued client id and drop the name hint.
  const again = new URL(buildAuthorizeUrl(conn({ clientId: "oaiapp_1" }), loopbackRedirectUri(3000)).url).searchParams;
  assert.equal(again.get("client_id"), "oaiapp_1");
  assert.equal(again.get("agent_name_hint"), null);
});

test("callback exchanges the code, keeps the issued client id and reads the email", async () => {
  const c = conn();
  const { pending } = buildAuthorizeUrl(c, loopbackRedirectUri(3000));
  const idToken = `x.${Buffer.from(JSON.stringify({ email: "a@b.c" })).toString("base64url")}.y`;
  const { f, calls } = fakeFetch(() => Response.json({ access_token: "at", refresh_token: "rt", id_token: idToken, expires_in: 3600, scope: "openid chatgpt.tokens.use.direct" }));
  const q = new URLSearchParams({ state: pending.state, code: "code1", client_id: "oaiapp_9", scope: "openid chatgpt.tokens.use.direct" });
  const next = await completeSignIn(c, pending, q, f);
  assert.equal(next.clientId, "oaiapp_9");
  assert.equal(next.accessToken, "at");
  assert.equal(next.email, "a@b.c");
  assert.equal(calls[0].url, TOKEN_URL);
  const body = new URLSearchParams(String(calls[0].init?.body));
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code_verifier"), pending.verifier);
  assert.equal(body.get("client_id"), "oaiapp_9");
});

test("callback rejects a wrong state, a cancel, and missing plan consent", async () => {
  const c = conn();
  const { pending } = buildAuthorizeUrl(c, loopbackRedirectUri(3000));
  const { f, calls } = fakeFetch(() => Response.json({ access_token: "at" }));
  await assert.rejects(completeSignIn(c, pending, new URLSearchParams({ state: "nope", code: "x", client_id: "o" }), f), /expired/);
  await assert.rejects(completeSignIn(c, pending, new URLSearchParams({ error: "access_denied" }), f), /cancelled/);
  await assert.rejects(completeSignIn(c, pending, new URLSearchParams({ state: pending.state, code: "x", client_id: "o", scope: "openid" }), f), /plan usage/);
  assert.equal(calls.length, 0);
});

test("refresh saves the rotated refresh token, once even under parallel calls", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = SettingsStore.forDataDir(dir);
    await store.update((s) => void (s.chatgpt = conn({ clientId: "oaiapp_1", accessToken: "old", refreshToken: "r1", expiresAt: Date.now() - 1 })));
    let n = 0;
    const { f } = fakeFetch(() => Response.json({ access_token: `new${++n}`, refresh_token: `r${n + 1}`, expires_in: 3600 }));
    const tokens = new ChatGPTTokens(store, f);
    const [a, b] = await Promise.all([tokens.connection(), tokens.connection()]);
    assert.equal(n, 1);
    assert.equal(a.accessToken, "new1");
    assert.equal(b.accessToken, "new1");
    const saved = await SettingsStore.forDataDir(dir).get();
    assert.equal(saved.chatgpt?.refreshToken, "r2");
    assert.equal((await stat(path.join(dir, "settings", "provider.json"))).mode & 0o777, 0o600);
    await assert.rejects(refreshConnection(conn(), f), /Reconnect/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function connectedTokens(dir: string) {
  const store = SettingsStore.forDataDir(dir);
  await store.update((s) => {
    s.provider = "chatgpt";
    s.chatgpt = conn({ clientId: "oaiapp_1", accessToken: "at", refreshToken: "rt", expiresAt: Date.now() + 3600_000, model: "gpt-x" });
  });
  return store;
}

test("streams a Responses reply with store:false and no system role, and records $0 usage", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = await connectedTokens(dir);
    const { f, calls } = fakeFetch(() =>
      sse([
        { type: "response.created" },
        { type: "response.output_text.delta", delta: "Hel" },
        { type: "response.output_text.delta", delta: "lo" },
        { type: "response.completed", response: { model: "gpt-x", usage: { input_tokens: 120, output_tokens: 7, input_tokens_details: { cached_tokens: 20 } } } },
      ]),
    );
    const llm = new ChatGPTLLM(new ChatGPTTokens(store, f), f);
    const usage: Usage[] = [];
    let out = "";
    for await (const chunk of llm.stream({ system: "Be a tutor", messages: [{ role: "user", content: "hi" }], onUsage: (u) => void usage.push(u) })) out += chunk;
    assert.equal(out, "Hello");
    const body = JSON.parse(String(calls[0].init?.body));
    assert.equal(body.store, false);
    assert.equal(body.stream, true);
    assert.equal(body.model, "gpt-x");
    assert.ok(body.input.every((m: { role: string }) => m.role !== "system"));
    assert.match(body.input[0].content, /Be a tutor[\s\S]*hi/);
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Bearer at");
    assert.deepEqual(usage, [{ model: "chatgpt:gpt-x", inputTokens: 100, outputTokens: 7, cacheReadTokens: 20, cacheWriteTokens: 0 }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("plan usage limits and unfinished streams become clear errors", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = await connectedTokens(dir);
    let events: object[] = [{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }];
    const { f } = fakeFetch(() => sse(events));
    const llm = new ChatGPTLLM(new ChatGPTTokens(store, f), f);
    await assert.rejects(llm.text({ system: "s", user: "u" }), (e) => e instanceof ChatGPTUsageLimitError && /usage limit/.test(e.message));
    events = [{ type: "response.output_text.delta", delta: "partial" }];
    await assert.rejects(llm.text({ system: "s", user: "u" }), /stopped before finishing/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("structured output is parsed from JSON and retried once when it doesn't match", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = await connectedTokens(dir);
    const replies = ['{"n": "one"}', '```json\n{"n": 1}\n```'];
    const { f, calls } = fakeFetch(() => sse([{ type: "response.output_text.delta", delta: replies.shift() }, { type: "response.completed", response: {} }]));
    const llm = new ChatGPTLLM(new ChatGPTTokens(store, f), f);
    const out = await llm.structured({ system: "s", user: "u", schema: z.object({ n: z.number() }) });
    assert.deepEqual(out, { n: 1 });
    assert.equal(calls.length, 2);
    assert.match(JSON.parse(String(calls[0].init?.body)).input[0].content, /JSON Schema/);
    assert.deepEqual(extractJson('Sure! {"a": 2} hope that helps'), { a: 2 });
    assert.deepEqual(extractJson('```json\n{"a": 3}\n```'), { a: 3 });
    // Code blocks inside a JSON string (a programming lesson) must not be taken for a wrapping fence.
    const lesson = { body: "Try this:\n\n```python\nprint('hi')\n```\n\nThen:\n\n```python\nx = 1\n```" };
    assert.deepEqual(extractJson(JSON.stringify(lesson, null, 2)), lesson);
    assert.deepEqual(extractJson("```json\n" + JSON.stringify(lesson) + "\n```"), lesson);
    assert.equal(toInput("s", [{ role: "assistant", content: "hi" }])[0].role, "user");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("structured output asks for strict JSON schema, and falls back to the prompt when refused", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = await connectedTokens(dir);
    let refuse = true;
    const { f, calls } = fakeFetch((url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (refuse && body.text) return Response.json({ error: { param: "text.format", message: "Unsupported parameter: text.format" } }, { status: 400 });
      return sse([{ type: "response.output_text.delta", delta: '{"n": 2}' }, { type: "response.completed", response: {} }]);
    });
    const llm = new ChatGPTLLM(new ChatGPTTokens(store, f), f);
    assert.deepEqual(await llm.structured({ system: "s", user: "u", schema: z.object({ n: z.number() }) }), { n: 2 });
    const first = JSON.parse(String(calls[0].init?.body));
    assert.equal(first.text.format.type, "json_schema");
    assert.equal(first.text.format.strict, true);
    assert.equal(JSON.parse(String(calls[1].init?.body)).text, undefined);
    // Once refused, later calls skip straight to the prompt-only request.
    const before = calls.length;
    await llm.structured({ system: "s", user: "u", schema: z.object({ n: z.number() }) });
    assert.equal(calls.length, before + 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the router follows the saved provider on every call", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = SettingsStore.forDataDir(dir);
    const anthropic = new FakeLLM();
    const chatgpt = { structured: async () => ({}), text: async () => "from chatgpt", stream: async function* () {} } as unknown as FakeLLM;
    const router = new ProviderRouter(store, { anthropic, chatgpt });
    assert.notEqual(await router.text({ system: "s", user: "u" }), "from chatgpt");
    await store.update((s) => void (s.provider = "chatgpt"));
    assert.equal(await router.text({ system: "s", user: "u" }), "from chatgpt");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("asks for deep reasoning on high-effort calls and steps down when the model rejects a level", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexed-cg-"));
  try {
    const store = await connectedTokens(dir);
    const { f, calls } = fakeFetch((_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.reasoning?.effort === "xhigh")
        return new Response(JSON.stringify({ error: { message: "Unsupported value: 'xhigh' for reasoning.effort", param: "reasoning.effort" } }), { status: 400 });
      return sse([{ type: "response.output_text.delta", delta: '{"a":1}' }, { type: "response.completed", response: { usage: {} } }]);
    });
    const llm = new ChatGPTLLM(new ChatGPTTokens(store, f), f);
    const out = await llm.structured({ system: "s", user: "u", schema: z.object({ a: z.number() }), effort: "max" });
    assert.deepEqual(out, { a: 1 });
    assert.deepEqual(calls.map((c) => JSON.parse(String(c.init?.body)).reasoning?.effort), ["xhigh", "high"]);
    // The rejected level is remembered for this model.
    await llm.structured({ system: "s", user: "u", schema: z.object({ a: z.number() }), effort: "max" });
    assert.equal(JSON.parse(String(calls[2].init?.body)).reasoning?.effort, "high");
    // No effort: no reasoning setting at all.
    await llm.text({ system: "s", user: "u" });
    assert.equal(JSON.parse(String(calls[3].init?.body)).reasoning, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
