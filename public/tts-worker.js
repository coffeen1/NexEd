// Studio narrator: Kokoro-82M (Apache-2.0), a small neural text-to-speech model
// that runs entirely on the learner's device. Loaded on first use; the browser
// caches the model (about 90 MB) so later lessons start quickly.
import { KokoroTTS } from "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
let loading = null;
let queue = Promise.resolve();

function load() {
  if (!loading) {
    const files = {};
    loading = KokoroTTS.from_pretrained(MODEL, {
      dtype: "q8",
      device: "wasm",
      progress_callback: (p) => {
        if (p.status !== "progress" || !p.total) return;
        files[p.file] = { loaded: p.loaded, total: p.total };
        const all = Object.values(files);
        self.postMessage({ type: "progress", loaded: all.reduce((s, f) => s + f.loaded, 0), total: all.reduce((s, f) => s + f.total, 0) });
      },
    });
    loading.catch(() => (loading = null));
  }
  return loading;
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "load") {
    load().then(
      () => self.postMessage({ type: "ready" }),
      (err) => self.postMessage({ type: "failed", message: String(err?.message || err) }),
    );
    return;
  }
  if (m.type === "generate") {
    // One generation at a time: the model session isn't re-entrant.
    queue = queue.then(async () => {
      try {
        const tts = await load();
        const out = await tts.generate(m.text, { voice: m.voice, speed: 1 });
        const samples = out.audio;
        self.postMessage({ type: "audio", id: m.id, samples, sampleRate: out.sampling_rate }, [samples.buffer]);
      } catch (err) {
        self.postMessage({ type: "error", id: m.id, message: String(err?.message || err) });
      }
    });
  }
};
