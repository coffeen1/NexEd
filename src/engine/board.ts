import { z } from "zod";

/**
 * The whiteboard explainer: a narrator who draws while they talk.
 *
 * A board scene is a list of beats. Each beat is one short spoken sentence and
 * one thing that happens on the board while it is said: write a line, write a
 * formula, draw a labelled box, connect two things with an arrow, circle or
 * underline something, cross out a wrong idea, or spotlight one element. The
 * picture is built up piece by piece in step with the voice, the way a teacher
 * works at a whiteboard (the multimedia "temporal contiguity" and "signaling"
 * principles), instead of a finished slide appearing all at once.
 *
 * The idea of a lesson as a script of speech interleaved with board actions
 * (draw text/shape/line, spotlight, laser) comes from OpenMAIC
 * (github.com/THU-MAIC/OpenMAIC, MIT licence); drawing on the spoken word from
 * explainroo (github.com/vincentsch/explainroo, MIT licence). No code is taken
 * from either: NexEd lays the board out automatically (models are poor at
 * coordinates) and plays it from one seekable timeline, so scrubbing and
 * changing speed work like any video.
 *
 * Everything here is pure so the server can repair a board and the browser can
 * render any instant of it.
 */

export const BOARD_ACTIONS = ["write", "formula", "node", "arrow", "circle", "underline", "cross", "spotlight", "clear", "none"] as const;
export type BoardAction = (typeof BOARD_ACTIONS)[number];

export const BeatSchema = z.object({
  say: z.string().describe("One short spoken sentence (under 25 words): what the narrator says while this beat's drawing happens."),
  action: z
    .enum(BOARD_ACTIONS)
    .describe(
      "What happens on the board while the sentence is spoken. write: a short line of text. formula: an equation or calculation line. node: a labelled box in a diagram. arrow: connects element `target` to element `to`, optionally labelled. circle / underline: draws attention to element `target`. cross: crosses out element `target` (a wrong idea or a term that doesn't belong). spotlight: dims everything except element `target` for this beat. clear: wipes the board to start a fresh picture. none: just talk.",
    ),
  id: z.string().describe("write / formula / node: a short unique id (like a, b, n1) that later beats can point at. Empty for other actions."),
  text: z.string().describe("write: under 40 characters. formula: under 34 characters, e.g. 120,000 − 6,000 = 114,000. node: label under 22 characters. arrow: optional label under 16 characters. Empty for other actions."),
  target: z.string().describe("arrow: id of the element the arrow starts from. circle / underline / cross / spotlight: id of the element. Must be an id drawn by an earlier beat. Empty otherwise."),
  to: z.string().describe("arrow only: id of the element the arrow points to (drawn earlier). Empty otherwise."),
});
export type Beat = z.infer<typeof BeatSchema>;

const DRAWS = new Set<BoardAction>(["write", "formula", "node"]);
const POINTS = new Set<BoardAction>(["circle", "underline", "cross", "spotlight"]);
const MAX_BEATS = 12;

const clip = (s: string, n: number) => {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};

/** The narration a board scene speaks: its beats' sentences in order. */
export const boardNarration = (beats: Beat[]) => beats.map((b) => b.say.trim()).filter(Boolean).join(" ");

/**
 * Keep a model-written board playable: drop silent beats, make ids unique,
 * turn references to missing or later elements into plain talk, and clip text
 * so it fits. A reference only counts if the element is on the board now
 * (drawn earlier and not wiped by a `clear`).
 */
export function repairBeats(beats: Beat[]): Beat[] {
  const out: Beat[] = [];
  let onBoard = new Set<string>();
  const used = new Set<string>();
  for (const raw of beats) {
    if (out.length >= MAX_BEATS) break;
    const say = raw.say?.trim() ?? "";
    if (!say) continue;
    const action: BoardAction = (BOARD_ACTIONS as readonly string[]).includes(raw.action) ? raw.action : "none";
    const b: Beat = { say, action, id: "", text: "", target: "", to: "" };
    if (DRAWS.has(action)) {
      const text = clip(raw.text ?? "", action === "node" ? 26 : action === "formula" ? 40 : 48);
      if (!text) {
        out.push({ ...b, action: "none" });
        continue;
      }
      let id = (raw.id ?? "").trim() || `e${out.length + 1}`;
      while (used.has(id)) id = `${id}_`;
      used.add(id);
      onBoard.add(id);
      out.push({ ...b, id, text });
    } else if (action === "arrow") {
      const from = raw.target?.trim() ?? "";
      const to = raw.to?.trim() ?? "";
      out.push(onBoard.has(from) && onBoard.has(to) && from !== to ? { ...b, target: from, to, text: clip(raw.text ?? "", 18) } : { ...b, action: "none" });
    } else if (POINTS.has(action)) {
      const target = raw.target?.trim() ?? "";
      out.push(onBoard.has(target) ? { ...b, target } : { ...b, action: "none" });
    } else if (action === "clear") {
      onBoard = new Set();
      out.push(b);
    } else out.push(b);
  }
  return out;
}

// ---------- Timing ----------

/** Seconds into the scene at which each beat starts, given how long the narration takes. */
export function beatStarts(beats: Beat[], speaking: number): number[] {
  // Weight by characters plus a little for the pause between sentences.
  const w = beats.map((b) => b.say.trim().length + 6);
  const total = w.reduce((s, x) => s + x, 0) || 1;
  let acc = 0;
  return w.map((x) => {
    const s = (acc / total) * speaking;
    acc += x;
    return s;
  });
}

/** How long the drawing for a beat takes: quick, but never faster than the eye can follow. */
export const drawTime = (beatLength: number) => Math.max(0.45, Math.min(1.4, beatLength * 0.55));

// ---------- Layout ----------

export const BOARD_W = 1000;
export const BOARD_H = 400;
const TOP = 18;
const BOTTOM = 388;
const LEFT = 40;

export type Box = { x: number; y: number; w: number; h: number };
export type Placed = { beat: number; id: string; kind: "write" | "formula" | "node"; text: string; box: Box; color: string };
export type BoardLayout = { pages: number[]; elements: Map<string, Placed> };

const NODE_COLORS = ["#8ea6ff", "#c58bff", "#7ee0c3", "#ffd27e", "#ff9fb2"];
const textWidth = (text: string, size: number) => text.length * size * 0.56;

/**
 * Place every element automatically. A `clear` starts a new page. On a page,
 * written lines and formulas stack from the top left; diagram boxes sit in a
 * row (two rows past four) in the space below the lines.
 */
export function layoutBoard(beats: Beat[]): BoardLayout {
  const elements = new Map<string, Placed>();
  const pages: number[] = [];
  let page: number[] = [];
  let pageNo = 0;
  const flush = () => {
    placePage(page.map((k) => ({ k, b: beats[k] })), elements);
    page = [];
  };
  beats.forEach((b, k) => {
    if (b.action === "clear") {
      flush();
      pageNo++;
    } else if (DRAWS.has(b.action)) page.push(k);
    pages.push(pageNo);
  });
  flush();
  return { pages, elements };
}

function placePage(items: { k: number; b: Beat }[], into: Map<string, Placed>) {
  const lines = items.filter((x) => x.b.action !== "node");
  const nodes = items.filter((x) => x.b.action === "node");
  const area = BOTTOM - TOP;
  const nodeBand = nodes.length ? (nodes.length > 4 ? 210 : 130) : 0;
  const lineRoom = area - nodeBand - (nodes.length ? 20 : 0);
  const lineH = (b: Beat) => (b.action === "formula" ? 92 : 72);
  const want = lines.reduce((s, x) => s + lineH(x.b), 0);
  const squeeze = want > lineRoom ? lineRoom / want : 1;
  // A short list sits a little above the middle of the board rather than hugging the top.
  let y = TOP + (nodes.length ? 0 : Math.max(0, (lineRoom - want * squeeze) * 0.4));
  const placed = lines.map(({ k, b }) => {
    const formula = b.action === "formula";
    const room = BOARD_W - LEFT - 40;
    const size = Math.min((formula ? 50 : 38) * Math.max(0.62, squeeze), room / Math.max(1, b.text.length * 0.56));
    const h = lineH(b) * squeeze;
    const w = Math.min(BOARD_W - LEFT - 20, textWidth(b.text, size) + (formula ? 30 : 10));
    const box = { x: LEFT, y: y + (h - size * 1.25) / 2, w, h: size * 1.25 };
    y += h;
    return { k, b, formula, box };
  });
  // The lines stay left-aligned with each other, but the block as a whole sits
  // in the middle of the board, so a short list doesn't leave the right half empty.
  const widest = Math.max(0, ...placed.map((x) => x.box.w));
  const shift = Math.max(0, (BOARD_W - widest) / 2 - LEFT);
  for (const { k, b, formula, box } of placed)
    into.set(b.id, { beat: k, id: b.id, kind: formula ? "formula" : "write", text: b.text, box: { ...box, x: box.x + shift }, color: formula ? "#ffffff" : "#e8ecff" });
  if (!nodes.length) return;
  const rows = nodes.length > 4 ? [nodes.slice(0, Math.ceil(nodes.length / 2)), nodes.slice(Math.ceil(nodes.length / 2))] : [nodes];
  const bandTop = lines.length ? Math.max(y + 20, BOTTOM - nodeBand) : TOP + (area - nodeBand) / 2;
  const rowH = nodeBand / rows.length;
  rows.forEach((row, r) => {
    const gap = row.length <= 3 ? 150 : 70; // room for an arrow and its label between boxes
    const w = Math.min(280, (BOARD_W - 2 * LEFT - gap * (row.length - 1)) / row.length);
    const h = Math.min(86, rowH - 22);
    const span = row.length * w + (row.length - 1) * gap;
    const x0 = (BOARD_W - span) / 2;
    row.forEach(({ k, b }, j) => {
      const idx = rows.slice(0, r).reduce((s, rr) => s + rr.length, 0) + j;
      into.set(b.id, { beat: k, id: b.id, kind: "node", text: b.text, box: { x: x0 + j * (w + gap), y: bandTop + r * rowH + (rowH - h) / 2, w, h }, color: NODE_COLORS[idx % NODE_COLORS.length] });
    });
  });
}

/** Where the segment from the centre of `a` towards the centre of `b` leaves box `a`. */
export function edgePoint(a: Box, b: Box, pad = 8): { x: number; y: number } {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const dx = b.x + b.w / 2 - ax;
  const dy = b.y + b.h / 2 - ay;
  if (!dx && !dy) return { x: ax, y: ay };
  const sx = dx ? (a.w / 2 + pad) / Math.abs(dx) : Infinity;
  const sy = dy ? (a.h / 2 + pad) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: ax + dx * s, y: ay + dy * s };
}

// ---------- Word-timed reveals for the other scene layouts ----------

const STOP = new Set(
  "the and for with that this from into your you are was were will have has had not but what when then than them they their there here which who how why its it's our out per each also just more most less over under about like only same been being does did can could would should".split(" "),
);
const keywords = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9%$.\s-]/g, " ")
    .split(/[\s-]+/)
    .map((w) => w.replace(/^[.$]+|[.]+$/g, ""))
    .filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * When, as a fraction of the narration (0-1), each on-screen item should
 * appear: at the moment the narrator first says one of its words, so the
 * screen shows a thing as it's being talked about. Items the narration never
 * names are spaced evenly between their neighbours. Always increasing.
 */
export function spokenCues(items: string[], narration: string): number[] {
  const text = narration.toLowerCase();
  const len = Math.max(1, text.length);
  const found: (number | null)[] = [];
  let from = 0;
  for (const item of items) {
    let best = -1;
    for (const w of keywords(item)) {
      const stem = w.length > 6 ? w.slice(0, 6) : w;
      const re = new RegExp(`(^|[^a-z0-9])${stem.replace(/[.$%]/g, "\\$&")}`, "g");
      re.lastIndex = from;
      const m = re.exec(text);
      if (m) {
        const at = m.index + m[1].length;
        if (best < 0 || at < best) best = at;
      }
    }
    if (best >= 0) {
      found.push(best / len);
      from = best + 1;
    } else found.push(null);
  }
  // Fill the gaps evenly, then force a small step between items.
  const n = items.length;
  const even = (k: number) => (k * 0.8) / Math.max(1, n);
  const out = found.slice();
  for (let k = 0; k < n; k++) {
    if (out[k] !== null) continue;
    let a = k - 1;
    while (a >= 0 && out[a] === null) a--;
    let b = k + 1;
    while (b < n && found[b] === null) b++;
    const lo = a >= 0 ? out[a]! : null;
    const hi = b < n ? found[b]! : null;
    if (lo === null && hi === null) out[k] = even(k);
    else if (lo === null) out[k] = (hi! * (k + 1)) / (b + 1);
    else if (hi === null) out[k] = lo + ((0.85 - lo) * (k - a)) / (n - a);
    else out[k] = lo + ((hi - lo) * (k - a)) / (b - a);
  }
  const res: number[] = [];
  for (let k = 0; k < n; k++) res.push(Math.min(0.92, Math.max(out[k]!, k ? res[k - 1] + 0.04 : 0)));
  return res;
}

/**
 * The caption line for a moment in a scene: one sentence at a time, like a
 * video's subtitles, rather than the whole paragraph covering the picture.
 * Sentences are timed by their share of the scene's words.
 */
export function captionAt(narration: string, offset: number, speaking: number): string {
  const sentences = narration.trim().split(/(?<=[.!?]["')\]]?)\s+/).filter(Boolean);
  if (sentences.length <= 1) return narration.trim();
  const counts = sentences.map((x) => x.trim().split(/\s+/).filter(Boolean).length);
  const all = counts.reduce((a, b) => a + b, 0) || 1;
  const at = (Math.max(0, offset) / Math.max(0.1, speaking)) * all;
  let acc = 0;
  for (let k = 0; k < sentences.length; k++) {
    acc += counts[k];
    if (at < acc) return sentences[k];
  }
  return sentences[sentences.length - 1];
}
