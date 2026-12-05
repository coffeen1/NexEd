import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { browserCanvas, browserLoginView, forgetBrowserLogin, startBrowserLogin } from "../src/class/browser-login";

/**
 * End to end: a fake school Canvas with a password page and a Duo-style code
 * step, signed in to in a real (headless) Chromium. Skipped when no Chromium
 * or Chrome is installed.
 */
const chrome = [process.env.CHROME_PATH, "/opt/pw-browsers/chromium", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && existsSync(p));

const body = (req: IncomingMessage) => new Promise<URLSearchParams>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(new URLSearchParams(b))); });

async function fakeSchool() {
  const seen = { passwordPosts: 0 };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const signedIn = /canvas_session=ok/.test(req.headers.cookie ?? "");
    const html = (s: string) => { res.writeHead(200, { "content-type": "text/html" }); res.end(`<!doctype html><body>${s}</body>`); };
    if (url.pathname === "/login" && req.method === "GET") return html(`<form method="post" action="/login"><input name="user"><input name="pass" type="password"><button id="go">Sign in</button></form>`);
    if (url.pathname === "/login") {
      const f = await body(req);
      seen.passwordPosts++;
      if (f.get("user") !== "luke" || f.get("pass") !== "hunter2") return html("wrong");
      return html(`<form method="post" action="/duo"><input name="code"><button id="verify">Verify</button></form>`);
    }
    if (url.pathname === "/duo") {
      const f = await body(req);
      if (f.get("code") !== "123456") return html("bad code");
      res.writeHead(302, { "set-cookie": "canvas_session=ok; HttpOnly; Path=/", location: "/courses/11" });
      return res.end();
    }
    if (url.pathname.startsWith("/api/v1/")) {
      if (!signedIn) { res.writeHead(401, { "content-type": "application/json" }); return res.end("{}"); }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(`while(1);${JSON.stringify(url.pathname === "/api/v1/users/self" ? { name: "Luke Student", short_name: "Luke" } : [])}`);
    }
    if (!signedIn) { res.writeHead(302, { location: "/login" }); return res.end(); }
    html("<h1>Corporate Finance</h1>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, seen };
}

test("school sign-in: the student signs in (password + Duo) in the window, then NexEd reads Canvas with that session", { skip: !chrome && "no Chromium installed" }, async () => {
  const school = await fakeSchool();
  const profileDir = mkdtempSync(path.join(tmpdir(), "nexed-canvas-"));
  try {
    const view = await startBrowserLogin(`${school.base}/courses/11/modules`, {
      executablePath: chrome,
      headless: true,
      profileDir,
      pollMs: 200,
      // What the student does in the window.
      onOpen: async (ctx) => {
        const page = ctx.pages()[0];
        await page.waitForURL(/\/login/);
        await page.fill("input[name=user]", "luke");
        await page.fill("input[name=pass]", "hunter2");
        await page.click("#go");
        await page.fill("input[name=code]", "123456");
        await page.click("#verify");
      },
    });
    assert.equal(view.status, "waiting");
    for (let i = 0; i < 100 && browserLoginView().status === "waiting"; i++) await new Promise((r) => setTimeout(r, 100));
    const done = browserLoginView();
    assert.equal(done.status, "connected", JSON.stringify(done));
    assert.ok(done.status === "connected" && done.userName === "Luke" && done.courseId === 11);
    assert.ok(!JSON.stringify(done).includes("canvas_session"), "the session never appears in the status");
    const client = browserCanvas();
    assert.ok(client);
    assert.equal((await client.whoAmI()).name, "Luke");
    assert.deepEqual(await client.listCourses(), []);
  } finally {
    await forgetBrowserLogin({ clearProfile: true, profileDir });
    school.server.close();
  }
  assert.equal(browserCanvas(), null, "signed out");
});

test("school sign-in: closing the window early is a clear failure", { skip: !chrome && "no Chromium installed" }, async () => {
  const school = await fakeSchool();
  const profileDir = mkdtempSync(path.join(tmpdir(), "nexed-canvas-"));
  try {
    await startBrowserLogin(school.base, { executablePath: chrome, headless: true, profileDir, pollMs: 200, onOpen: (ctx) => ctx.close() });
    for (let i = 0; i < 50 && browserLoginView().status === "waiting"; i++) await new Promise((r) => setTimeout(r, 100));
    const v = browserLoginView();
    assert.equal(v.status, "failed");
    assert.match(v.status === "failed" ? v.error : "", /closed/);
  } finally {
    await forgetBrowserLogin({ clearProfile: true, profileDir });
    school.server.close();
  }
});
