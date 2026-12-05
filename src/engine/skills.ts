import { attemptsOf, type EventLog } from "./events";
import { currentRecall } from "./memory-model";
import type { Curriculum, ObjectiveProgress, Progress } from "./types";

/**
 * Per-skill strengths and weaknesses, and the weak-spot loop:
 *
 *   weak ──(held on fresh problems)──▶ confirming ──(held again, another day)──▶ solid
 *     ▲                                    │                                    │
 *     └──────────────(slips below held)────┴────────────────────────────────────┘
 *
 * - weak: assessed and below "held". Re-tested within a day, and offered as a
 *   weak-spot drill straight away, until the learner shows it.
 * - confirming: held once. One clean showing can be luck or short-term
 *   memory, so it is re-checked within CONFIRM_WITHIN_DAYS on a fresh problem.
 * - solid: held in CONFIRMATIONS_FOR_SOLID separate sessions at least
 *   CONFIRM_GAP_HOURS apart. Only now is it spaced out on the normal
 *   forgetting-curve schedule.
 */

/** Same threshold as scheduler.HELD (kept local to avoid an import cycle). */
const HELD = 0.8;
export const CONFIRMATIONS_FOR_SOLID = 2;
export const CONFIRM_GAP_HOURS = 16;
export const WEAK_RECHECK_DAYS = 1;
export const CONFIRM_WITHIN_DAYS = 3;

export type SkillState = "new" | "weak" | "confirming" | "solid";

/** Confirmations, treating objectives held before this model existed as confirmed once. */
export function confirmationsOf(p: ObjectiveProgress): number {
  if (p.confirmations != null) return p.confirmations;
  return p.lastReviewed && p.mastery >= HELD ? 1 : 0;
}

export function skillState(p: ObjectiveProgress | undefined): SkillState {
  if (!p || !p.lastReviewed) return "new";
  if (p.mastery < HELD) return "weak";
  return confirmationsOf(p) >= CONFIRMATIONS_FOR_SOLID ? "solid" : "confirming";
}

/**
 * After an assessed session: count a confirmation when the objective is held
 * and the learner solved at least one problem unaided on the first try; reset
 * when it slips below held. Then pull the next check forward: weak skills
 * come back tomorrow, confirming skills within a few days. Solid skills keep
 * the memory model's spacing.
 */
export function applySkillLoop(
  p: ObjectiveProgress,
  ev: { correctUnaided: number; incorrect: number; firstAttempt?: string },
  now: Date,
): ObjectiveProgress {
  const next = { ...p };
  const prior = confirmationsOf(p);
  if (p.mastery < HELD) {
    next.confirmations = 0;
    delete next.confirmedAt;
  } else if (ev.correctUnaided > 0 && ev.firstAttempt !== "incorrect") {
    const gapOk = !p.confirmedAt || now.getTime() - Date.parse(p.confirmedAt) >= CONFIRM_GAP_HOURS * 3_600_000;
    next.confirmations = gapOk ? prior + 1 : Math.max(prior, 1);
    if (gapOk) next.confirmedAt = now.toISOString();
  } else {
    next.confirmations = Math.min(prior, 1);
  }
  const state = skillState(next);
  const capDays = state === "weak" ? WEAK_RECHECK_DAYS : state === "confirming" ? CONFIRM_WITHIN_DAYS : null;
  if (capDays != null && next.mastery > 0) {
    const cap = now.getTime() + capDays * 86_400_000;
    if (!next.nextReview || Date.parse(next.nextReview) > cap) {
      next.nextReview = new Date(cap).toISOString();
      next.intervalDays = Math.min(next.intervalDays, capDays);
    }
  }
  return next;
}

type Located = { id: string; text: string; unitId: string; unitTitle: string };

function located(curriculum: Curriculum): Located[] {
  return curriculum.modules.flatMap((m) => m.units.flatMap((u) => u.objectives.map((o) => ({ id: o.id, text: o.text, unitId: u.id, unitTitle: u.title }))));
}

/**
 * Objectives for a weak-spot drill: every weak skill (lowest mastery first),
 * then confirming skills whose re-check is due. At most `count`, interleaved
 * across units.
 */
export function pickDrill(curriculum: Curriculum, progress: Progress, now = new Date(), count = 4): string[] {
  const rows = located(curriculum)
    .map((o) => ({ ...o, p: progress.objectives[o.id], state: skillState(progress.objectives[o.id]) }))
    .filter((o) => o.state === "weak" || (o.state === "confirming" && o.p?.nextReview && Date.parse(o.p.nextReview) <= now.getTime()));
  rows.sort((a, b) => Number(a.state !== "weak") - Number(b.state !== "weak") || (a.p?.mastery ?? 0) - (b.p?.mastery ?? 0));
  const chosen = rows.slice(0, count);
  const byUnit = new Map<string, string[]>();
  for (const r of chosen) byUnit.set(r.unitId, [...(byUnit.get(r.unitId) ?? []), r.id]);
  const queues = [...byUnit.values()];
  const out: string[] = [];
  while (queues.some((q) => q.length)) for (const q of queues) if (q.length) out.push(q.shift()!);
  return out;
}

export type SkillRow = {
  id: string;
  text: string;
  unitTitle: string;
  state: SkillState;
  mastery: number;
  /** Predicted chance of recalling it right now. */
  recall: number;
  attempts: number;
  wrong: number;
  /** Clean showings so far toward CONFIRMATIONS_FOR_SOLID. */
  confirmations: number;
  nextCheck: string | null;
};

/** The learner's strengths and weak spots, for the dashboard. */
export function skillReport(curriculum: Curriculum, progress: Progress, log: EventLog, now = new Date()) {
  const rows: SkillRow[] = located(curriculum)
    .map((o) => {
      const p = progress.objectives[o.id];
      const events = log.filter((e) => e.objectiveId === o.id);
      return {
        id: o.id,
        text: o.text,
        unitTitle: o.unitTitle,
        state: skillState(p),
        mastery: p?.mastery ?? 0,
        recall: p?.lastReviewed ? Math.round(currentRecall(p, now) * 100) / 100 : 0,
        attempts: events.reduce((s, e) => s + attemptsOf(e), 0),
        wrong: events.reduce((s, e) => s + e.incorrect, 0),
        confirmations: p ? Math.min(CONFIRMATIONS_FOR_SOLID, confirmationsOf(p)) : 0,
        nextCheck: p?.nextReview ?? null,
      };
    })
    .filter((r) => r.state !== "new");
  return {
    weak: rows.filter((r) => r.state === "weak").sort((a, b) => a.mastery - b.mastery),
    confirming: rows.filter((r) => r.state === "confirming").sort((a, b) => (a.nextCheck ?? "").localeCompare(b.nextCheck ?? "")),
    strengths: rows
      .filter((r) => r.state === "solid")
      .sort((a, b) => b.mastery * b.recall - a.mastery * a.recall)
      .slice(0, 6),
    solidCount: rows.filter((r) => r.state === "solid").length,
  };
}
export type SkillReport = ReturnType<typeof skillReport>;

/** One line per objective for the tutor and the end-of-session summary. */
export function skillStatusLine(state: SkillState, confirmations: number): string {
  if (state === "weak") return "still weak: drilled again until you show it";
  if (state === "confirming") return `shown ${confirmations}/${CONFIRMATIONS_FOR_SOLID} times: re-checked on a fresh problem within ${CONFIRM_WITHIN_DAYS} days`;
  if (state === "solid") return "solid: now spaced out";
  return "not assessed yet";
}
