"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useAIStatus } from "@/lib/ai-status";
import { api } from "@/lib/api";
import type { CanvasCourse } from "@/src/class/canvas";
import type { Course } from "@/src/engine/types";

type CanvasStatus = { connected: boolean; via: "school" | "token" | null; baseUrl: string | null; userName: string | null; courseId: number | null; blocked: string | null; demo: boolean };
type SchoolLogin = { status: "idle" | "waiting" | "connected" | "failed"; error?: string; blocked?: string | null };

/** "Study for my class": import a Canvas course (or start from your own files) and get a study plan aimed at its quizzes and exams. */
export default function NewClass() {
  const router = useRouter();
  const status = useAIStatus();
  const [canvas, setCanvas] = useState<CanvasStatus | null>(null);
  const [courses, setCourses] = useState<CanvasCourse[] | null>(null);
  const [form, setForm] = useState({ baseUrl: "", token: "" });
  const [link, setLink] = useState("");
  const [login, setLogin] = useState<SchoolLogin | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [hours, setHours] = useState(5);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api<CanvasStatus>("/api/canvas").then(setCanvas, (e) => setError(e.message));
    // Pick up a sign-in window that is still open from before a reload.
    api<SchoolLogin>("/api/canvas/browser").then((l) => l.status === "waiting" && setLogin(l), () => {});
  }, []);
  useEffect(() => {
    if (!canvas?.connected || canvas.blocked) return;
    if (canvas.courseId) setPicked(canvas.courseId);
    api<{ courses: CanvasCourse[] }>("/api/canvas/courses").then((d) => setCourses(d.courses), (e) => setError(e.message));
  }, [canvas]);

  // While the sign-in window is open, check every couple of seconds whether the student has finished.
  useEffect(() => {
    if (login?.status !== "waiting") return;
    const t = setInterval(async () => {
      try {
        const now = await api<SchoolLogin>("/api/canvas/browser");
        if (now.status === "waiting") return;
        setLogin(now);
        if (now.status === "connected") setCanvas(await api<CanvasStatus>("/api/canvas"));
      } catch {
        // Try again on the next tick.
      }
    }, 2000);
    return () => clearInterval(t);
  }, [login?.status]);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLogin({ status: "waiting" });
    try {
      setLogin(await api<SchoolLogin>("/api/canvas/browser", { link }));
    } catch (err) {
      setLogin({ status: "failed", error: (err as Error).message });
    }
  }

  async function disconnect() {
    await api(canvas?.via === "school" ? "/api/canvas/browser" : "/api/canvas", {}, "DELETE");
    setCanvas(await api<CanvasStatus>("/api/canvas"));
    setCourses(null);
    setLogin(null);
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy("connect");
    setError("");
    try {
      setCanvas({ ...(await api<CanvasStatus>("/api/canvas", form)), blocked: null, demo: !!canvas?.demo });
      setPicked(null);
      setForm({ baseUrl: "", token: "" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function create(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setError("");
    try {
      const { course } = await api<{ course: Course; warnings: string[] }>("/api/classes", { ...body, hoursPerWeek: hours });
      router.push(`/courses/${course.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
    }
  }

  if (status && !status.ready)
    return (
      <div className="card">
        <h1>Connect an AI account first</h1>
        <p>NexEd needs an AI to read your class material, write your study guide and teach you.</p>
        <p className="small muted">{status.problem}</p>
        <p><Link href="/settings" className="btn">Set up AI account</Link></p>
      </div>
    );

  const sample = (
    <button className="btn btn-ghost" disabled={!!busy || !status} onClick={() => create({ source: "sample" }, "sample")}>
      {busy === "sample" ? "Setting up…" : "Try the sample finance class"}
    </button>
  );

  return (
    <>
      <h1>Study for a class</h1>
      <p className="muted">
        NexEd pulls your class material from Canvas (syllabus, modules, pages, slides and files, assignments, quiz and exam dates), plus anything else you add. It writes a study guide
        for what&apos;s on your upcoming quizzes and exams, then teaches and drills you on it in your instructor&apos;s terms, soonest test first.
      </p>
      {status?.demo && <p className="notice">Demo mode: you&apos;ll get the sample corporate finance class with canned study content. Run NexEd on your computer with ChatGPT connected to use your own Canvas.</p>}

      <div className="card">
        <h3>1. Connect Canvas</h3>
        {!canvas && <p className="muted small"><span className="spinner" />Checking…</p>}
        {canvas?.blocked && (
          <>
            <p className="small muted">{canvas.blocked}</p>
            <p>{sample}</p>
          </>
        )}
        {canvas && !canvas.blocked && !canvas.connected && (
          <>
            {login?.status === "waiting" ? (
              <div>
                <p><span className="spinner" />A browser window has opened on your school&apos;s sign-in page. Sign in there as you normally do, including Duo or any code sent to your phone.</p>
                <p className="small muted">This page carries on by itself once you&apos;re in, and NexEd closes that window for you. Can&apos;t see it? Check behind this window or in your taskbar.</p>
                <button className="btn btn-ghost btn-small" onClick={async () => { await api("/api/canvas/browser", {}, "DELETE").catch(() => {}); setLogin(null); }}>Cancel</button>
              </div>
            ) : (
              <form onSubmit={signIn}>
                <label htmlFor="link">Link to your class in Canvas</label>
                <input id="link" required placeholder="e.g. https://yourschool.instructure.com/courses/12345" value={link} onChange={(e) => setLink(e.target.value)} />
                <p className="small muted" style={{ marginTop: 4 }}>Open the class in Canvas and copy the address from the top of your browser.</p>
                <button className="btn btn-small" disabled={!!busy}>Sign in with my school login</button>
                <p className="small muted">
                  A browser window opens on your school&apos;s own sign-in page. Type your username and password there and approve Duo as usual. NexEd never sees or saves your
                  password. It only borrows the signed-in Canvas session to read your class, never changes anything in Canvas, and forgets the session when NexEd is closed.
                </p>
                {login?.status === "failed" && <p className="error">{login.error}</p>}
              </form>
            )}
            <details className="small" style={{ marginTop: 12 }}>
              <summary>Have a Canvas access token instead?</summary>
              <form onSubmit={connect}>
                <label htmlFor="url">Your school&apos;s Canvas address</label>
              <input id="url" required placeholder="e.g. yourschool.instructure.com" value={form.baseUrl} onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))} />
              <label htmlFor="token">Canvas access token</label>
              <input id="token" required type="password" autoComplete="off" placeholder="Paste the token here" value={form.token} onChange={(e) => setForm((f) => ({ ...f, token: e.target.value }))} />
              <details className="small" style={{ margin: "8px 0" }}>
                <summary>How to get a token</summary>
                <ol>
                  <li>Open Canvas in your browser and sign in.</li>
                  <li>Click <strong>Account</strong> (your picture, top left), then <strong>Settings</strong>.</li>
                  <li>Scroll to <strong>Approved Integrations</strong> and click <strong>+ New Access Token</strong>.</li>
                  <li>Purpose: “NexEd”. Set an expiry date, such as the end of the term. Click <strong>Generate Token</strong>.</li>
                  <li>Copy the token right away (Canvas shows it only once) and paste it above.</li>
                </ol>
                <p className="muted">The token can read what you can see in Canvas. NexEd stores it only on this computer, sends it only to your school&apos;s Canvas, and never changes anything there. Delete it in the same Canvas settings page any time. If your school has turned tokens off, use the school sign-in above.</p>
              </details>
              <button className="btn btn-small" disabled={!!busy}>{busy === "connect" ? "Checking the token…" : "Connect"}</button>
            </form>
            </details>
          </>
        )}
        {canvas?.connected && !canvas.blocked && (
          <>
            <p className="small">
              Signed in to {canvas.baseUrl} as {canvas.userName}{canvas.via === "school" ? " with your school login" : ""}.{" "}
              <button className="linklike" onClick={disconnect}>{canvas.via === "school" ? "Sign out" : "Disconnect"}</button>
            </p>
            <h3>2. Pick the class</h3>
            {!courses && <p className="muted small"><span className="spinner" />Loading your courses…</p>}
            {courses?.length === 0 && !canvas.courseId && <p className="muted small">No current courses found on this Canvas account.</p>}
            {courses && canvas.courseId && !courses.some((c) => c.id === canvas.courseId) && (
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 400, margin: "6px 0" }}>
                <input type="radio" name="course" style={{ width: "auto" }} checked={picked === canvas.courseId} onChange={() => setPicked(canvas.courseId)} />
                <span>The class from your link <span className="muted small">(course {canvas.courseId})</span></span>
              </label>
            )}
            {courses?.map((c) => (
              <label key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 400, margin: "6px 0" }}>
                <input type="radio" name="course" style={{ width: "auto" }} checked={picked === c.id} onChange={() => setPicked(c.id)} />
                <span>{c.name} <span className="muted small">{[c.courseCode !== c.name ? c.courseCode : null, c.term].filter(Boolean).join(" · ")}</span></span>
              </label>
            ))}
            {courses && (courses.length > 0 || !!canvas.courseId) && (
              <>
                <label htmlFor="hrs">Hours per week you can study</label>
                <input id="hrs" type="number" min={0.5} max={80} step={0.5} value={hours} onChange={(e) => setHours(Number(e.target.value))} style={{ maxWidth: 160 }} />
                <p>
                  <button className="btn" disabled={!!busy || picked == null} onClick={() => create({ source: "canvas", courseId: picked }, "canvas")}>
                    {busy === "canvas" ? (<><span className="spinner" />Importing: reading pages, slides and files…</>) : "Import this class"}
                  </button>
                </p>
                {busy === "canvas" && <p className="small muted">A class with lots of files can take a minute or two.</p>}
              </>
            )}
          </>
        )}
      </div>

      {canvas && !canvas.blocked && (
        <div className="card">
          <h3>No Canvas? Start from your own files</h3>
          <p className="small muted">Name the class, then upload your syllabus, slides, notes or practice exams on the next screen.</p>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <div style={{ flex: "3 1 260px" }}>
              <label htmlFor="name">Class name</label>
              <input id="name" placeholder="e.g. FIN 3010 Corporate Finance" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div style={{ flex: "0 0 auto" }}>
              <button className="btn btn-ghost" disabled={!!busy || name.trim().length < 2} onClick={() => create({ source: "manual", name }, "manual")}>
                {busy === "manual" ? "Creating…" : "Continue"}
              </button>
            </div>
          </div>
          {!status?.demo && (
            <p className="small muted" style={{ marginBottom: 0 }}>
              Or <button className="linklike" disabled={!!busy} onClick={() => create({ source: "sample" }, "sample")}>{busy === "sample" ? "setting up…" : "try the sample finance class"}</button> to see how it works.
            </p>
          )}
          {status?.demo && <p>{sample}</p>}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}
