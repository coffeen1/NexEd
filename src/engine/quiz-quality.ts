import { z } from "zod";

/**
 * Quality gate for model-written multiple-choice items (placement quizzes and
 * test-out checks). A wrong key or a guessable item mis-places the learner, and
 * a test-out item that can be passed by test-wiseness skips a unit the learner
 * doesn't know. Known failure modes of LLM-written items:
 * - the key sits in one position far more than chance (models favour A/B);
 * - the key is the longest, most qualified option (the classic test-wise cue);
 * - "all/none of the above" options;
 * - a wrong or ambiguous key (several options defensible).
 * Positions are fixed in code; cue and key problems are caught by checks and by
 * an independent solve pass that answers each item without seeing the key.
 */

export type ChoiceItem = { id: string; prompt: string; options: string[]; correctIndex: number };

/** Problems that make an item unusable, whatever else is left. */
export function hardProblems(q: ChoiceItem): string[] {
  const out: string[] = [];
  if (q.options.length < 2) out.push("fewer than two options");
  if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex >= q.options.length) out.push("answer key out of range");
  if (q.options.some((o) => /\b(all|none|both|neither) of (the )?(above|these)\b/i.test(o))) out.push("all/none-of-the-above option");
  const norm = q.options.map((o) => o.trim().toLowerCase());
  if (new Set(norm).size !== norm.length) out.push("duplicate options");
  return out;
}

/** Cues a test-wise learner could use to guess; dropped only when enough items remain. */
export function cueProblems(q: ChoiceItem): string[] {
  if (hardProblems(q).length) return [];
  const lengths = q.options.map((o) => o.trim().length);
  const key = lengths[q.correctIndex];
  const others = lengths.filter((_, i) => i !== q.correctIndex);
  const mean = others.reduce((s, n) => s + n, 0) / others.length;
  return key > Math.max(...others) && key > 1.25 * mean ? ["answer is the uniquely longest option"] : [];
}

/** Seeded PRNG (mulberry32 over a string hash) so a quiz's order is stable and testable. */
export function seededRng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shuffle an item's options and move the key with them, removing the model's position bias. */
export function shuffleItem<T extends ChoiceItem>(q: T, rng: () => number): T {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { ...q, options: order.map((i) => q.options[i]), correctIndex: order.indexOf(q.correctIndex) };
}

export const ItemCheckSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      answerIndex: z.number().int().describe("0-based index of the option you judge correct"),
      ambiguous: z.boolean().describe("True if more than one option is defensible, none is correct, or the question can't be answered as written"),
    }),
  ),
});
export type ItemCheck = z.infer<typeof ItemCheckSchema>;

export const ITEM_CHECK_SYSTEM = `You are checking a multiple-choice quiz before learners see it. Answer every question yourself, carefully and independently, as a subject expert would.
For each question give the 0-based index of the correct option, and mark it ambiguous if more than one option is defensible, no option is correct, or the question can't be answered as written. Be strict: an ambiguous question mis-measures the learner.`;

export function itemCheckUser(topic: string, items: ChoiceItem[]): string {
  return `Topic: ${topic}\n\n${items.map((q) => `[${q.id}] ${q.prompt}\n${q.options.map((o, i) => `  ${i}. ${o}`).join("\n")}`).join("\n\n")}`;
}

/**
 * Keep the items that pass. Hard problems and items the independent solve
 * disagrees with (or calls ambiguous) are always dropped; items with a guessing
 * cue are dropped while at least `min` items would remain. If the solve pass
 * rejects everything (it can be wrong too), the items without hard problems are
 * kept so the learner still gets a quiz.
 */
export function gateItems<T extends ChoiceItem>(items: T[], check: ItemCheck | null, min: number): { kept: T[]; dropped: { id: string; why: string }[] } {
  const verdict = new Map(check?.items.map((v) => [v.id, v]) ?? []);
  const dropped: { id: string; why: string }[] = [];
  const sound = items.filter((q) => {
    const hard = hardProblems(q);
    if (hard.length) return dropped.push({ id: q.id, why: hard.join(", ") }), false;
    const v = verdict.get(q.id);
    if (v?.ambiguous) return dropped.push({ id: q.id, why: "independent solve found it ambiguous" }), false;
    if (v && v.answerIndex !== q.correctIndex) return dropped.push({ id: q.id, why: `independent solve chose option ${v.answerIndex}, key is ${q.correctIndex}` }), false;
    return true;
  });
  const cued = sound.filter((q) => cueProblems(q).length);
  let kept = sound;
  for (const q of cued) {
    if (kept.length - 1 < min) break;
    kept = kept.filter((x) => x !== q);
    dropped.push({ id: q.id, why: cueProblems(q).join(", ") });
  }
  if (!kept.length) {
    const fallback = items.filter((q) => !hardProblems(q).length);
    return { kept: fallback, dropped: dropped.filter((d) => !fallback.some((q) => q.id === d.id)) };
  }
  return { kept, dropped };
}

/** Gate, then fix option order in code. */
export function finalizeItems<T extends ChoiceItem>(items: T[], check: ItemCheck | null, min: number, seed: string) {
  const { kept, dropped } = gateItems(items, check, min);
  const rng = seededRng(seed);
  return { items: kept.map((q) => shuffleItem(q, rng)), dropped };
}
