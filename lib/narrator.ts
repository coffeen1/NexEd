"use client";

/**
 * Narration engines for lesson explainers.
 *
 * - "studio": Kokoro-82M neural voice, generated on the learner's device in a
 *   worker (public/tts-worker.js). Free, private, near-human quality. Clips are
 *   cached in Cache Storage so a replay or revisit is instant.
 * - "browser": the operating system's speech voice (instant, robotic on some systems).
 * - "off": captions only.
 */

export type VoiceMode = "studio" | "browser" | "off";

export const STUDIO_VOICES = [
  { id: "af_heart", label: "Heart (US)" },
  { id: "am_michael", label: "Michael (US)" },
  { id: "bf_emma", label: "Emma (UK)" },
  { id: "bm_george", label: "George (UK)" },
] as const;
export type StudioVoice = (typeof STUDIO_VOICES)[number]["id"];

export type Clip = { url: string; duration: number };
export type LoadState = { status: "idle" | "loading" | "ready" | "failed"; progress: number; message?: string };

type Pending = { resolve: (c: Clip & { blob: Blob }) => void; reject: (e: Error) => void };

class StudioNarrator {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private clips = new Map<string, Promise<Clip>>();
  private nextId = 1;
  state: LoadState = { status: "idle", progress: 0 };
  private listeners = new Set<(s: LoadState) => void>();
  private ready: Promise<void> | null = null;

  subscribe(fn: (s: LoadState) => void) {
    this.listeners.add(fn);
    fn(this.state);
    return () => void this.listeners.delete(fn);
  }

  private set(s: Partial<LoadState>) {
    this.state = { ...this.state, ...s };
    this.listeners.forEach((l) => l(this.state));
  }

  static supported() {
    return typeof window !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";
  }

  /** Start loading the model (idempotent). Resolves when it can speak. */
  load(): Promise<void> {
    if (this.ready) return this.ready;
    this.set({ status: "loading", progress: 0, message: undefined });
    this.ready = new Promise<void>((resolve, reject) => {
      try {
        this.worker = new Worker("/tts-worker.js", { type: "module" });
      } catch (e) {
        this.fail(String(e));
        return reject(e);
      }
      const timeout = window.setTimeout(() => {
        this.fail("The voice took too long to load.");
        reject(new Error("timeout"));
      }, 180_000);
      this.worker.onmessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.type === "progress") this.set({ progress: m.total ? m.loaded / m.total : 0 });
        else if (m.type === "ready") {
          clearTimeout(timeout);
          this.set({ status: "ready", progress: 1 });
          resolve();
        } else if (m.type === "failed") {
          clearTimeout(timeout);
          this.fail(m.message);
          reject(new Error(m.message));
        } else if (m.type === "audio" || m.type === "error") {
          const p = this.pending.get(m.id);
          this.pending.delete(m.id);
          if (!p) return;
          if (m.type === "error") p.reject(new Error(m.message));
          else {
            const samples = m.samples as Float32Array;
            const blob = wavBlob(samples, m.sampleRate);
            p.resolve({ url: URL.createObjectURL(blob), duration: samples.length / m.sampleRate, blob });
          }
        }
      };
      this.worker.onerror = (e) => {
        clearTimeout(timeout);
        this.fail(e.message || "The voice couldn't start in this browser.");
        reject(new Error("worker error"));
      };
      this.worker.postMessage({ type: "load" });
    });
    return this.ready;
  }

  private fail(message: string) {
    this.set({ status: "failed", message });
    this.worker?.terminate();
    this.worker = null;
    this.pending.forEach((p) => p.reject(new Error(message)));
    this.pending.clear();
  }

  /** A narrated clip for this text, from memory, the on-disk cache, or freshly generated. */
  clip(text: string, voice: StudioVoice, priority = 0): Promise<Clip> {
    const key = `${voice}:${text}`;
    let c = this.clips.get(key);
    if (c) {
      if (priority) this.prioritize([text], voice);
    } else {
      c = this.make(text, voice, key, priority);
      c.catch(() => this.clips.delete(key));
      this.clips.set(key, c);
    }
    return c;
  }

  /** Already generated, without waiting. */
  has(text: string, voice: StudioVoice) {
    return this.clips.has(`${voice}:${text}`);
  }

  private async make(text: string, voice: StudioVoice, key: string, priority: number): Promise<Clip> {
    const cacheKey = cacheUrl(key);
    // Ready-made narration shipped with the app (demo lessons): instant, no model needed.
    const shipped = (await manifest())[clipName(key)];
    if (shipped) {
      try {
        const blob = await (await fetch(shipped.src)).blob();
        return { url: URL.createObjectURL(blob), duration: shipped.duration };
      } catch {
        // Fall through to the cache or the on-device voice.
      }
    }
    const cached = await cacheGet(cacheKey);
    if (cached) return cached;
    const made = await this.enqueue(text, voice, priority);
    void cachePut(cacheKey, made.blob);
    return { url: made.url, duration: made.duration };
  }

  // Generation queue: one clip at a time in the worker, most urgent first, so
  // the scene the learner is about to hear jumps ahead of background work.
  private jobs: { text: string; voice: StudioVoice; priority: number; seq: number; done: Pending }[] = [];
  private busy = false;
  private seq = 0;

  private enqueue(text: string, voice: StudioVoice, priority: number): Promise<Clip & { blob: Blob }> {
    return new Promise((resolve, reject) => {
      this.jobs.push({ text, voice, priority, seq: this.seq++, done: { resolve, reject } });
      void this.pump();
    });
  }

  /** Move already-queued clips for these texts to the front. */
  prioritize(texts: string[], voice: StudioVoice) {
    const want = new Map(texts.map((t, i) => [t, i]));
    for (const j of this.jobs) if (j.voice === voice && want.has(j.text)) j.priority = 1000 - want.get(j.text)!;
  }

  private async pump() {
    if (this.busy || !this.jobs.length) return;
    this.busy = true;
    try {
      await this.load();
    } catch (e) {
      this.jobs.splice(0).forEach((j) => j.done.reject(e as Error));
      this.busy = false;
      return;
    }
    while (this.jobs.length && this.worker) {
      this.jobs.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
      const job = this.jobs.shift()!;
      const id = this.nextId++;
      try {
        const made = await new Promise<Clip & { blob: Blob }>((resolve, reject) => {
          this.pending.set(id, { resolve, reject });
          this.worker!.postMessage({ type: "generate", id, text: job.text, voice: job.voice });
        });
        job.done.resolve(made);
      } catch (e) {
        job.done.reject(e as Error);
      }
    }
    this.jobs.splice(0).forEach((j) => j.done.reject(new Error(this.state.message ?? "The voice stopped.")));
    this.busy = false;
  }
}

/** Load the voice in the background ahead of need (course page, lesson page). */
export function warmUpNarrator() {
  if (typeof window === "undefined") return;
  if (localStorage.getItem("nexed.voice.mode") && localStorage.getItem("nexed.voice.mode") !== "studio") return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const n = studioNarrator();
  if (!n) return;
  void manifest();
  // Let the page finish its own work first.
  const start = () => void n.load().catch(() => undefined);
  if ("requestIdleCallback" in window) (window as Window & { requestIdleCallback: (cb: () => void, o?: object) => void }).requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 1500);
}

/** The voice the learner chose, for preparing narration before an explainer mounts. */
export function preferredVoice(): StudioVoice | null {
  if (typeof window === "undefined") return null;
  const mode = localStorage.getItem("nexed.voice.mode");
  if (mode && mode !== "studio") return null;
  const v = localStorage.getItem("nexed.voice.id") as StudioVoice | null;
  return v && STUDIO_VOICES.some((x) => x.id === v) ? v : "af_heart";
}

let studio: StudioNarrator | null = null;
export function studioNarrator(): StudioNarrator | null {
  if (!StudioNarrator.supported()) return null;
  studio ??= new StudioNarrator();
  return studio;
}

// ---------- Cache Storage for generated clips ----------

const CACHE = "nexed-narration-v1";

/** Stable name for a voice+text pair; also names the shipped files in public/narration. */
export function clipName(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}-${key.length}`;
}

function cacheUrl(key: string) {
  return `/__narration/${clipName(key)}.wav`;
}

type Manifest = Record<string, { src: string; duration: number }>;
let manifestPromise: Promise<Manifest> | null = null;
/** Narration pre-recorded with the same voices (scripts/render-narration.py), shipped as static files. */
function manifest(): Promise<Manifest> {
  manifestPromise ??= fetch("/narration/manifest.json")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return manifestPromise;
}

async function cacheGet(url: string): Promise<Clip | null> {
  try {
    if (!("caches" in window)) return null;
    const res = await (await caches.open(CACHE)).match(url);
    if (!res) return null;
    const duration = Number(res.headers.get("x-duration"));
    const blob = await res.blob();
    return { url: URL.createObjectURL(blob), duration: duration || (await blobDuration(blob)) };
  } catch {
    return null;
  }
}

async function cachePut(url: string, blob: Blob) {
  try {
    if (!url || !("caches" in window)) return;
    const duration = await blobDuration(blob);
    await (await caches.open(CACHE)).put(url, new Response(blob, { headers: { "content-type": "audio/wav", "x-duration": String(duration) } }));
  } catch {
    // Caching is a nicety; ignore quota or private-mode errors.
  }
}

/** Duration of a 16-bit mono WAV from its header and size. */
async function blobDuration(blob: Blob): Promise<number> {
  const head = new DataView(await blob.slice(0, 44).arrayBuffer());
  const rate = head.getUint32(24, true);
  return rate ? (blob.size - 44) / 2 / rate : 0;
}

function wavBlob(samples: Float32Array, sampleRate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

// ---------- Browser voice ----------

/** The best-sounding voice the operating system offers for the page language. */
export function pickBrowserVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const lang = navigator.language || "en-US";
  const same = voices.filter((v) => v.lang === lang);
  const english = voices.filter((v) => v.lang.startsWith("en"));
  const pool = same.length ? same : english.length ? english : voices;
  return pool.find((v) => /natural|neural|premium|enhanced|siri/i.test(v.name)) ?? pool.find((v) => /google/i.test(v.name)) ?? pool.find((v) => v.default) ?? pool[0];
}
