import { rm } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext } from "playwright-core";
import { isHosted } from "../platform/hosting";
import { CanvasClient, CanvasError, parseCanvasJson, parseCanvasLink } from "./canvas";

/**
 * "Sign in with my school login": for students whose school doesn't let them
 * make a Canvas access token.
 *
 * NexEd opens a real browser window (the Edge or Chrome already on this
 * computer) at the class link. The student signs in on their school's own
 * page, including Duo or any other second step, exactly as they normally do.
 * NexEd never sees or stores the password. Once Canvas says they're signed in,
 * NexEd copies that Canvas session (its cookies) into memory, closes the
 * window, and reads the class through the Canvas API as the student.
 *
 * The session lives only in this running NexEd process: restart NexEd and the
 * student signs in again. The window keeps its own browser profile in the data
 * folder so "remember this device" in Duo can work next time; "Sign out"
 * deletes it.
 *
 * Only on the learner's own computer: a hosted NexEd can't open a window on
 * anyone's screen and must not hold students' school sessions.
 */

export type BrowserLoginView =
  | { status: "idle" }
  | { status: "waiting"; baseUrl: string; courseId: number | null; startedAt: string }
  | { status: "connected"; baseUrl: string; courseId: number | null; userName: string; connectedAt: string }
  | { status: "failed"; baseUrl: string; courseId: number | null; error: string };

type Session = { baseUrl: string; cookie: string; userAgent?: string };

type State = { view: BrowserLoginView; session: Session | null; context: BrowserContext | null; attempt: number };

const g = globalThis as unknown as { __nexedCanvasLogin?: State };
const state = (): State => (g.__nexedCanvasLogin ??= { view: { status: "idle" }, session: null, context: null, attempt: 0 });

export type BrowserLoginOptions = {
  /** Folder for the window's browser profile. */
  profileDir?: string;
  /** For tests: a specific browser and headless mode. */
  executablePath?: string;
  headless?: boolean;
  /** Give up after this long without a sign-in. */
  timeoutMs?: number;
  pollMs?: number;
  /** For tests: what to do in the window once it has opened. */
  onOpen?: (ctx: BrowserContext) => Promise<void>;
};

export const defaultProfileDir = () => path.resolve(process.env.NEXED_DATA_DIR || "./data", "canvas-browser");

/** Why the sign-in window can't be used here, or null when it can. */
export function browserLoginBlockedReason(): string | null {
  if (isHosted()) return "Signing in with your school login opens a browser window on your computer, so it only works in NexEd running on your own computer.";
  return null;
}

export function browserLoginView(): BrowserLoginView {
  return state().view;
}

/** A Canvas client on the signed-in session, or null when nobody has signed in through the window. */
export function browserCanvas(fetchImpl?: typeof fetch): CanvasClient | null {
  const s = state().session;
  return s ? new CanvasClient(s.baseUrl, { kind: "session", cookie: s.cookie, userAgent: s.userAgent }, fetchImpl) : null;
}

/** Forget the session; with clearProfile, also delete the window's saved browser profile (remembered devices, cookies). */
export async function forgetBrowserLogin(opts: { clearProfile?: boolean; profileDir?: string } = {}) {
  const s = state();
  s.attempt++;
  s.session = null;
  s.view = { status: "idle" };
  await closeContext(s);
  if (opts.clearProfile) await rm(opts.profileDir ?? defaultProfileDir(), { recursive: true, force: true }).catch(() => {});
}

async function closeContext(s: State) {
  const ctx = s.context;
  s.context = null;
  if (ctx) await ctx.close().catch(() => {});
}

async function launch(opts: BrowserLoginOptions): Promise<BrowserContext> {
  const { chromium } = await import("playwright-core");
  const profileDir = opts.profileDir ?? defaultProfileDir();
  const base = { headless: opts.headless ?? false, viewport: null, args: ["--window-size=1000,820", "--no-first-run", "--no-default-browser-check"] };
  if (opts.executablePath) return chromium.launchPersistentContext(profileDir, { ...base, executablePath: opts.executablePath });
  let lastError: unknown;
  // Edge ships with Windows; Chrome is common everywhere else.
  for (const channel of ["msedge", "chrome", "chromium"]) {
    try {
      return await chromium.launchPersistentContext(profileDir, { ...base, channel });
    } catch (e) {
      lastError = e;
      if (/ProcessSingleton|profile.*in use|user data directory is already in use/i.test(String(e)))
        throw new CanvasError("The Canvas sign-in window from last time is still open. Close it and try again.", 409);
    }
  }
  console.warn("[canvas] couldn't open a browser:", String(lastError).split("\n")[0]);
  throw new CanvasError("NexEd couldn't open a browser window. Install Microsoft Edge or Google Chrome, then try again.", 500);
}

/**
 * Open the sign-in window at the class link and wait in the background for the
 * student to finish signing in. Returns as soon as the window is open; poll
 * browserLoginView() for the outcome.
 */
export async function startBrowserLogin(link: string, opts: BrowserLoginOptions = {}): Promise<BrowserLoginView> {
  const blocked = browserLoginBlockedReason();
  if (blocked) throw new CanvasError(blocked, 403);
  const { baseUrl, courseId } = parseCanvasLink(link);
  const s = state();
  const attempt = ++s.attempt;
  s.session = null;
  await closeContext(s);
  s.view = { status: "waiting", baseUrl, courseId, startedAt: new Date().toISOString() };
  let ctx: BrowserContext;
  try {
    ctx = await launch(opts);
  } catch (e) {
    if (s.attempt === attempt) s.view = { status: "failed", baseUrl, courseId, error: e instanceof CanvasError ? e.message : "NexEd couldn't open a browser window." };
    throw e;
  }
  if (s.attempt !== attempt) {
    await ctx.close().catch(() => {});
    return s.view;
  }
  s.context = ctx;
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const start = courseId ? `${baseUrl}/courses/${courseId}` : baseUrl;
  // The school's login page may redirect several times; a slow or odd first load is fine.
  page.goto(start).catch(() => {});
  void watch(ctx, attempt, baseUrl, courseId, opts);
  return s.view;
}

async function watch(ctx: BrowserContext, attempt: number, baseUrl: string, courseId: number | null, opts: BrowserLoginOptions) {
  const s = state();
  const { timeoutMs = 10 * 60_000, pollMs = 1500 } = opts;
  const deadline = Date.now() + timeoutMs;
  let closed = false;
  ctx.on("close", () => {
    closed = true;
  });
  const fail = async (error: string) => {
    if (s.attempt !== attempt) return;
    s.view = { status: "failed", baseUrl, courseId, error };
    await closeContext(s);
  };
  if (opts.onOpen) await opts.onOpen(ctx).catch(() => {});
  while (s.attempt === attempt) {
    if (closed) return fail("The sign-in window was closed before Canvas finished signing you in. Try again.");
    if (Date.now() > deadline) return fail("Sign-in timed out after 10 minutes. Try again.");
    try {
      const res = await ctx.request.get(`${baseUrl}/api/v1/users/self`, { headers: { Accept: "application/json" }, maxRedirects: 0, failOnStatusCode: false, timeout: 15_000 });
      if (res.ok()) {
        const me = parseCanvasJson(await res.text()) as { name?: string; short_name?: string };
        const cookies = await ctx.cookies(baseUrl);
        const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
        const userAgent = await ctx.pages()[0]?.evaluate(() => navigator.userAgent).catch(() => undefined);
        const session: Session = { baseUrl, cookie, userAgent };
        // Make sure the copied session works outside the window before closing it.
        const client = new CanvasClient(baseUrl, { kind: "session", cookie, userAgent });
        const who = await client.whoAmI().catch(() => null);
        if (s.attempt !== attempt) return;
        if (!who) return fail("You signed in, but your school's Canvas wouldn't let NexEd use that sign-in outside the window. Use an access token or upload your files instead.");
        s.session = session;
        s.view = { status: "connected", baseUrl, courseId, userName: who.name || me.short_name || me.name || "Canvas user", connectedAt: new Date().toISOString() };
        await closeContext(s);
        return;
      }
    } catch {
      // Window closing or network blip: the next loop decides.
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
