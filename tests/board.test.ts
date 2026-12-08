import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BOARD_H, BOARD_W, beatStarts, boardNarration, captionAt, layoutBoard, repairBeats, spokenCues, type Beat } from "../src/engine/board";
import { fakeLesson } from "../src/engine/fake-lesson";
import { repairScene, type Scene } from "../src/engine/lesson";
import { clipName } from "../lib/narrator";

const beat = (say: string, action: Beat["action"], id = "", text = "", target = "", to = ""): Beat => ({ say, action, id, text, target, to });

test("repairBeats drops silent beats, dedupes ids and neutralises dangling references", () => {
  const out = repairBeats([
    beat("First.", "node", "a", "Rent"),
    beat("", "write", "x", "never said"),
    beat("Second.", "node", "a", "Costs"),
    beat("Third.", "arrow", "", "", "a", "zz"),
    beat("Fourth.", "circle", "", "", "a_"),
    beat("Fifth.", "clear"),
    beat("Sixth.", "underline", "", "", "a"),
    beat("Seventh.", "write", "", ""),
  ]);
  assert.deepEqual(out.map((b) => b.action), ["node", "node", "none", "circle", "clear", "none", "none"]);
  assert.deepEqual(out.map((b) => b.id).slice(0, 2), ["a", "a_"]);
  assert.equal(boardNarration(out), "First. Second. Third. Fourth. Fifth. Sixth. Seventh.");
});

test("beats start in order, in proportion to how long each sentence is", () => {
  const starts = beatStarts([beat("Short.", "none"), beat("A much longer sentence than the first one.", "none"), beat("End.", "none")], 10);
  assert.equal(starts[0], 0);
  assert.ok(starts[1] > 0 && starts[1] < 3);
  assert.ok(starts[2] > 7 && starts[2] < 10);
});

test("layout keeps every element on the board and lines from overlapping", () => {
  const beats = repairBeats([
    beat("a", "write", "l1", "Potential rent (every unit full)"),
    beat("b", "write", "l2", "− Vacancy & bad debt"),
    beat("c", "formula", "f", "= Effective gross income"),
    ...["A", "B", "C", "D", "E", "F"].map((x) => beat(x, "node", `n${x}`, `Node ${x}`)),
  ]);
  const { elements } = layoutBoard(beats);
  assert.equal(elements.size, 9);
  const boxes = [...elements.values()].map((e) => e.box);
  for (const b of boxes) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= BOARD_W && b.y + b.h <= BOARD_H, JSON.stringify(b));
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!overlap, `${JSON.stringify(a)} overlaps ${JSON.stringify(b)}`);
    }
});

test("a clear starts a fresh page", () => {
  const { pages } = layoutBoard(repairBeats([beat("a", "write", "x", "One"), beat("b", "clear"), beat("c", "write", "y", "Two")]));
  assert.deepEqual(pages, [0, 1, 1]);
});

test("items appear when the narrator says them, and evenly when never named", () => {
  const cues = spokenCues(["Potential rent", "− Vacancy", "= Effective income", "= NOI"], "Start with the rent you'd collect if every unit were full. Take off vacancy and bad debt. Then subtract running costs. What's left is NOI.");
  for (let k = 1; k < cues.length; k++) assert.ok(cues[k] > cues[k - 1]);
  const text = "start with the rent you'd collect if every unit were full. take off vacancy and bad debt. then subtract running costs. what's left is noi.";
  assert.ok(Math.abs(cues[0] - text.indexOf("rent") / text.length) < 0.01);
  assert.ok(Math.abs(cues[1] - text.indexOf("vacancy") / text.length) < 0.01);
  assert.ok(cues[3] > 0.85);
});

test("a board with nothing to draw falls back to bullets; other layouts carry no beats", () => {
  const base: Scene = { layout: "board", heading: "H", items: ["x"], rightItems: [], labels: [], narration: "n", beats: [beat("Talk only.", "none")] };
  assert.equal(repairScene(base).layout, "bullets");
  assert.deepEqual(repairScene({ ...base, layout: "flow", beats: [beat("a", "write", "a", "A")] }).beats, []);
  const ok = repairScene({ ...base, beats: [beat("One.", "write", "a", "A"), beat("Two.", "circle", "", "", "a")] });
  assert.equal(ok.narration, "One. Two.");
  assert.deepEqual(ok.items, []);
});

test("demo board scenes still match their pre-recorded narration", () => {
  const manifest = JSON.parse(readFileSync("public/narration/manifest.json", "utf8")) as Record<string, unknown>;
  let boards = 0;
  for (const u of ["m1u1", "m1u2"]) {
    for (const s of fakeLesson(`Unit ${u}: X: y\n`).sections)
      for (const sc of s.explainer) {
        if (sc.layout !== "board") continue;
        boards++;
        assert.equal(repairScene(sc).narration, sc.narration);
        assert.ok(manifest[clipName(`af_heart:${sc.narration}`)], `no recording for: ${sc.narration}`);
      }
  }
  assert.ok(boards >= 3);
});

test("captions show one sentence at a time, timed by word share", () => {
  const n = "Start with rent. Take off vacancy and bad debt to get what you collect. NOI is $1.5 million.";
  assert.equal(captionAt(n, 0, 10), "Start with rent.");
  assert.equal(captionAt(n, 4, 10), "Take off vacancy and bad debt to get what you collect.");
  assert.equal(captionAt(n, 9.9, 10), "NOI is $1.5 million.");
  assert.equal(captionAt(n, 99, 10), "NOI is $1.5 million.");
  assert.equal(captionAt("Just one line", 1, 10), "Just one line");
});

test("written lines sit centred as a block on the board", () => {
  const { elements } = layoutBoard(repairBeats([beat("a", "write", "x", "Short line"), beat("b", "write", "y", "A somewhat longer line")]));
  const a = elements.get("x")!.box;
  const b = elements.get("y")!.box;
  assert.equal(a.x, b.x);
  const widest = Math.max(a.w, b.w);
  assert.ok(Math.abs(a.x + widest / 2 - BOARD_W / 2) < 1);
});
