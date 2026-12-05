import { applySkillLoop } from "./skills";
import type {
  Curriculum,
  ObjectiveProgress,
  PlacementAnswer,
  PlacementQuiz,
  PlacementResult,
  Progress,
  Session,
  SessionReview,
  Unit,
  UnitCheck,
  TestOutResult,
} from "./types";
import { calibrateMastery, currentRecall, implicitCredit, recallGradeFrom, updateMemory } from "./memory-model";

/**
 * Pure scheduling logic: which unit comes next, when objectives are due for
 * review, and how a session review updates the learner's memory. No IO here,
 * so it is easy to test and reuse in any host (self-hosted or SaaS).
 */

/** Mastery at or above this is considered "held" (safe to build on). */
export const HELD = 0.8;
const DAY_MS = 24 * 60 * 60 * 1000;

export function allUnits(curriculum: Curriculum): Unit[] {
  return curriculum.modules.flatMap((m) => m.units);
}

export function findUnit(curriculum: Curriculum, unitId: string): Unit | undefined {
  return allUnits(curriculum).find((u) => u.id === unitId);
}

export function gradePlacement(quiz: PlacementQuiz, answers: PlacementAnswer[]): PlacementResult[] {
  const byId = new Map(answers.map((a) => [a.questionId, a.choice]));
  return quiz.questions.map((q) => {
    const choice = byId.get(q.id);
    const outcome: PlacementResult["outcome"] =
      choice === null || choice === undefined ? "unknown" : choice === q.correctIndex ? "correct" : "incorrect";
    return { concept: q.concept, level: q.level, outcome };
  });
}

export function initialProgress(curriculum: Curriculum, now = new Date()): Progress {
  const progress: Progress = { units: {}, objectives: {}, totalMinutes: 0, updatedAt: now.toISOString() };
  for (const unit of allUnits(curriculum)) {
    progress.units[unit.id] = { status: unit.alreadyKnown ? "skipped" : "not_started", sessions: 0 };
    for (const o of unit.objectives) {
      progress.objectives[o.id] = {
        // Placement-known material starts as "probably held" and gets a quick
        // review soon, rather than being taught from scratch.
        mastery: unit.alreadyKnown ? 0.7 : 0,
        lastReviewed: null,
        nextReview: unit.alreadyKnown ? now.toISOString() : null,
        intervalDays: 1,
      };
    }
  }
  return progress;
}

function unitDone(progress: Progress, unitId: string): boolean {
  const s = progress.units[unitId]?.status;
  return s === "completed" || s === "skipped";
}

/** Units whose prerequisites are all done and which are not done themselves, in curriculum order. */
export function availableUnits(curriculum: Curriculum, progress: Progress): Unit[] {
  return allUnits(curriculum).filter(
    (u) => !unitDone(progress, u.id) && u.prerequisites.every((p) => unitDone(progress, p) || !findUnit(curriculum, p)),
  );
}

/**
 * The next unit to learn. In-progress units come first (finish what you
 * started), then core before important before optional, then curriculum order.
 */
/**
 * `deadlines` (class courses): unit id → days until the soonest upcoming
 * quiz or exam it prepares for. Units for a nearer assessment come first.
 */
export function nextUnit(curriculum: Curriculum, progress: Progress, deadlines?: Record<string, number>): Unit | undefined {
  const rank = { core: 0, important: 1, optional: 2 } as const;
  const order = new Map(allUnits(curriculum).map((u, i) => [u.id, i]));
  return availableUnits(curriculum, progress).sort((a, b) => {
    const ip = Number(progress.units[b.id]?.status === "in_progress") - Number(progress.units[a.id]?.status === "in_progress");
    if (ip !== 0) return ip;
    if (deadlines) {
      const da = deadlines[a.id] ?? Infinity;
      const db = deadlines[b.id] ?? Infinity;
      if (da !== db) return da - db;
    }
    if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
    return order.get(a.id)! - order.get(b.id)!;
  })[0];
}

/** Objectives that have been learned before and are now due for spaced review. */
export function dueReviews(curriculum: Curriculum, progress: Progress, now = new Date()): { unit: Unit; objectiveIds: string[] }[] {
  const out: { unit: Unit; objectiveIds: string[] }[] = [];
  for (const unit of allUnits(curriculum)) {
    const due = unit.objectives
      .map((o) => o.id)
      .filter((id) => {
        const p = progress.objectives[id];
        return p?.nextReview && new Date(p.nextReview).getTime() <= now.getTime();
      });
    if (due.length) out.push({ unit, objectiveIds: due });
  }
  return out;
}

/** Spaced-repetition update for one objective after it was assessed (see memory-model.ts). */
export function scheduleObjective(prev: ObjectiveProgress, mastery: number, now = new Date(), transfer = false): ObjectiveProgress {
  return updateMemory(prev, mastery, now, transfer);
}

const blankObjective = (): ObjectiveProgress => ({ mastery: 0, lastReviewed: null, nextReview: null, intervalDays: 1 });

/**
 * Apply the reviewer's per-objective assessments: calibrate each judged
 * mastery against the counted evidence and prior history, then update the
 * memory model. Ids outside `valid` (hallucinated, or out of scope) are ignored.
 */
function applyAssessments(next: Progress, review: SessionReview, valid: Set<string>, now: Date) {
  for (const o of review.objectives) {
    if (!valid.has(o.id)) continue;
    const prev = next.objectives[o.id] ?? blankObjective();
    const evidence = {
      correctUnaided: Math.max(0, o.correctUnaided ?? 0),
      correctWithHelp: Math.max(0, o.correctWithHelp ?? 0),
      incorrect: Math.max(0, o.incorrect ?? 0),
      transfer: !!o.transfer,
    };
    const attempts = evidence.correctUnaided + evidence.correctWithHelp + evidence.incorrect;
    if (attempts === 0) continue; // the learner was only told: nothing was measured
    const mastery = calibrateMastery(o.mastery, evidence, prev.lastReviewed ? prev.mastery : null);
    const recall = recallGradeFrom(o.firstAttempt, evidence.incorrect > 0 || evidence.correctWithHelp > 0, evidence.transfer);
    const memory = recheckConfidentErrors(updateMemory(prev, mastery, now, evidence.transfer, recall), o.confidentErrors ?? 0, now);
    next.objectives[o.id] = applySkillLoop(memory, { correctUnaided: evidence.correctUnaided, incorrect: evidence.incorrect, firstAttempt: o.firstAttempt }, now);
  }
}

/**
 * Errors made with high confidence are corrected readily once exposed (the
 * hypercorrection effect), but the old answer tends to return after about a
 * week (Butler, Fazio & Marsh 2011). So an objective with a confident error
 * is re-checked within CONFIDENT_ERROR_RECHECK_DAYS, whatever FSRS says.
 */
export const CONFIDENT_ERROR_RECHECK_DAYS = 2;
export function recheckConfidentErrors(p: ObjectiveProgress, confidentErrors: number, now: Date): ObjectiveProgress {
  if (confidentErrors <= 0) return p;
  const soon = now.getTime() + CONFIDENT_ERROR_RECHECK_DAYS * 86_400_000;
  if (p.nextReview && Date.parse(p.nextReview) <= soon) return p;
  return { ...p, nextReview: new Date(soon).toISOString(), intervalDays: Math.min(p.intervalDays, CONFIDENT_ERROR_RECHECK_DAYS) };
}

/** Apply a finished session's review to progress. Returns a new object. */
export function applyReview(
  progress: Progress,
  curriculum: Curriculum,
  unitId: string,
  review: SessionReview,
  minutes: number,
  now = new Date(),
  warmupIds: string[] = [],
): Progress {
  const next: Progress = structuredClone(progress);
  const unit = findUnit(curriculum, unitId);
  const valid = new Set([...(unit?.objectives.map((o) => o.id) ?? []), ...warmupIds]);
  applyAssessments(next, review, valid, now);
  const u = next.units[unitId] ?? { status: "not_started", sessions: 0 };
  u.sessions += 1;
  // Mastery gate: the unit is passed only when every objective is held on
  // calibrated evidence. The reviewer's own "unitComplete" opinion is not enough.
  const allHeld = unit ? unit.objectives.every((o) => (next.objectives[o.id]?.mastery ?? 0) >= HELD) : false;
  if (u.status !== "completed" && u.status !== "skipped") {
    u.status = allHeld ? "completed" : "in_progress";
  }
  next.units[unitId] = u;
  next.totalMinutes += Math.max(0, Math.round(minutes));
  next.updatedAt = now.toISOString();
  return next;
}

export function courseStats(curriculum: Curriculum, progress: Progress) {
  const units = allUnits(curriculum);
  const done = units.filter((u) => unitDone(progress, u.id)).length;
  const objectives = Object.values(progress.objectives);
  const held = objectives.filter((o) => o.mastery >= HELD).length;
  const remainingMinutes = units.filter((u) => !unitDone(progress, u.id)).reduce((s, u) => s + u.estimatedMinutes, 0);
  return {
    unitsDone: done,
    unitsTotal: units.length,
    objectivesHeld: held,
    objectivesTotal: objectives.length,
    remainingMinutes,
    percent: units.length ? Math.round((done / units.length) * 100) : 0,
  };
}

export function curriculumToMarkdown(c: Curriculum): string {
  const lines = [`# ${c.title}`, "", c.summary, "", `**Strategy:** ${c.strategy}`, ""];
  for (const m of c.modules) {
    lines.push(`## ${m.title}`, "", m.summary, "");
    for (const u of m.units) {
      const tags = [u.priority, `${u.estimatedMinutes} min`, u.alreadyKnown ? "already known" : null].filter(Boolean).join(" · ");
      lines.push(`### ${u.id}: ${u.title} (${tags})`, "", u.summary, "");
      if (u.prerequisites.length) lines.push(`Prerequisites: ${u.prerequisites.join(", ")}`, "");
      for (const o of u.objectives) lines.push(`- [${o.id}] ${o.text}`);
      lines.push("");
    }
    if (m.project) {
      lines.push(`### Project: ${m.project.title}`, "", m.project.brief, "", `Deliverable: ${m.project.deliverable}`, "", "Rubric:");
      for (const r of m.project.rubric) lines.push(`- ${r}`);
      lines.push("");
    }
  }
  return lines.join("\n");
}

/**
 * Choose objectives for a mixed practice session: weakest and most overdue
 * first, from units the learner has already studied, at most two per unit,
 * interleaved so consecutive problems come from different units.
 */
export function pickPractice(curriculum: Curriculum, progress: Progress, now = new Date(), count = 5): string[] {
  const scored: { id: string; unitId: string; score: number }[] = [];
  for (const unit of allUnits(curriculum)) {
    const st = progress.units[unit.id]?.status;
    if (st !== "completed" && st !== "skipped" && st !== "in_progress") continue;
    for (const o of unit.objectives) {
      const p = progress.objectives[o.id];
      if (!p || (st === "in_progress" && p.mastery === 0)) continue;
      // Weakest first: low understanding or low predicted recall right now.
      const recall = p.lastReviewed ? currentRecall(p, now) : p.mastery;
      scored.push({ id: o.id, unitId: unit.id, score: 1 - p.mastery * recall });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const perUnit = new Map<string, string[]>();
  let picked = 0;
  for (const s of scored) {
    if (picked >= count) break;
    const list = perUnit.get(s.unitId) ?? [];
    if (list.length >= 2) continue;
    list.push(s.id);
    perUnit.set(s.unitId, list);
    picked++;
  }
  // Round-robin across units so the session interleaves topics.
  const queues = [...perUnit.values()];
  const out: string[] = [];
  while (queues.some((q) => q.length)) for (const q of queues) if (q.length) out.push(q.shift()!);
  return out;
}

/**
 * Objectives to retrieve at the start of a learning session: from the units
 * this one builds on (then any other studied unit), the ones with the lowest
 * predicted recall. Retrieving prerequisites right before using them both
 * strengthens memory and primes the new material.
 */
export function pickWarmup(curriculum: Curriculum, progress: Progress, unit: Unit, now = new Date(), count = 2): string[] {
  // (Callers pass count = 3 when the learner is wheel-spinning on this unit, to
  // shore up the prerequisites underneath.)
  const prereqs = new Set(unit.prerequisites);
  const candidates: { id: string; recall: number; direct: boolean }[] = [];
  for (const u of allUnits(curriculum)) {
    if (u.id === unit.id || !unitDone(progress, u.id)) continue;
    for (const o of u.objectives) {
      const p = progress.objectives[o.id];
      if (!p || p.mastery <= 0) continue;
      const recall = p.lastReviewed ? currentRecall(p, now) : p.mastery;
      if (recall >= 0.97) continue; // just practised: retrieval now would be too easy to help
      candidates.push({ id: o.id, recall, direct: prereqs.has(u.id) });
    }
  }
  candidates.sort((a, b) => Number(b.direct) - Number(a.direct) || a.recall - b.recall);
  return candidates.slice(0, count).map((c) => c.id);
}

/** Weight of the partial review a prerequisite gets when the unit built on it is used successfully. */
export const IMPLICIT_CREDIT_WEIGHT = 0.5;

/**
 * Fractional implicit repetition (Math Academy's FIRe, simplified to the unit
 * graph): when a learner succeeds on a unit's objectives, the direct
 * prerequisite units were exercised too, so their learned objectives get a
 * partial review instead of a separate one. Skipped for objectives assessed
 * directly this session and for ones the learner keeps forgetting (≥ 2 lapses),
 * which need explicit review.
 */
export function applyImplicitCredit(progress: Progress, curriculum: Curriculum, unitId: string, review: SessionReview, assessedIds: string[], now = new Date()): Progress {
  const unit = findUnit(curriculum, unitId);
  if (!unit) return progress;
  const own = new Set(unit.objectives.map((o) => o.id));
  const succeeded = review.objectives.some((o) => own.has(o.id) && (o.correctUnaided ?? 0) > 0 && (o.incorrect ?? 0) === 0 && (progress.objectives[o.id]?.mastery ?? 0) >= HELD);
  if (!succeeded) return progress;
  const skip = new Set(assessedIds);
  const next: Progress = structuredClone(progress);
  for (const pre of unit.prerequisites) {
    const pu = findUnit(curriculum, pre);
    if (!pu) continue;
    for (const o of pu.objectives) {
      const p = next.objectives[o.id];
      if (!p || skip.has(o.id) || (p.lapses ?? 0) >= 2 || p.mastery < HELD) continue;
      next.objectives[o.id] = implicitCredit(p, IMPLICIT_CREDIT_WEIGHT, now);
    }
  }
  return next;
}

/** Apply a practice session's review: objectives only, unit statuses stay as they are. */
export function applyPractice(progress: Progress, objectiveIds: string[], review: SessionReview, minutes: number, now = new Date()): Progress {
  const next: Progress = structuredClone(progress);
  applyAssessments(next, review, new Set(objectiveIds), now);
  next.totalMinutes += Math.max(0, Math.round(minutes));
  next.updatedAt = now.toISOString();
  return next;
}

/** Score a test-out check. Passing needs 80% overall and no objective entirely missed. */
export function gradeUnitCheck(check: UnitCheck, answers: PlacementAnswer[], unit: Unit): TestOutResult {
  const byId = new Map(answers.map((a) => [a.questionId, a.choice]));
  const valid = new Set(unit.objectives.map((o) => o.id));
  let correct = 0;
  const right = new Map<string, number>();
  const wrong = new Set<string>();
  for (const q of check.questions) {
    const ok = byId.get(q.id) === q.correctIndex;
    if (ok) correct++;
    if (!valid.has(q.objectiveId)) continue;
    if (ok) right.set(q.objectiveId, (right.get(q.objectiveId) ?? 0) + 1);
    else wrong.add(q.objectiveId);
  }
  const score = check.questions.length ? correct / check.questions.length : 0;
  const tested = new Set(check.questions.map((q) => q.objectiveId).filter((id) => valid.has(id)));
  const untouched = [...tested].filter((id) => !right.has(id));
  // Objectives the check didn't cover (items dropped by the quality gate) are
  // treated as missed: no evidence, so they get an early review if the unit is skipped.
  const uncovered = [...valid].filter((id) => !tested.has(id));
  return { passed: score >= 0.8 && untouched.length === 0 && tested.size > 0, score, missed: [...new Set([...wrong, ...uncovered])] };
}

/** Passing a test-out marks the unit as known and schedules a first review. */
export function applyTestOut(progress: Progress, unit: Unit, result: TestOutResult, now = new Date()): Progress {
  if (!result.passed) return progress;
  const next: Progress = structuredClone(progress);
  next.units[unit.id] = { status: "skipped", sessions: next.units[unit.id]?.sessions ?? 0 };
  for (const o of unit.objectives) {
    const prev = next.objectives[o.id] ?? { mastery: 0, lastReviewed: null, nextReview: null, intervalDays: 1 };
    const mastery = result.missed.includes(o.id) ? 0.6 : HELD;
    next.objectives[o.id] = scheduleObjective(prev, Math.max(prev.mastery, mastery), now);
  }
  next.updatedAt = now.toISOString();
  return next;
}

/**
 * Carry progress over to a revised curriculum: anything whose id survived
 * keeps its history; new units and objectives start fresh.
 */
export function migrateProgress(old: Progress, curriculum: Curriculum, now = new Date()): Progress {
  const fresh = initialProgress(curriculum, now);
  for (const id of Object.keys(fresh.units)) if (old.units[id]) fresh.units[id] = old.units[id];
  for (const id of Object.keys(fresh.objectives)) if (old.objectives[id]) fresh.objectives[id] = old.objectives[id];
  fresh.totalMinutes = old.totalMinutes;
  return fresh;
}

/** A compact text summary of where the learner is, for prompts. */
export function progressSummary(curriculum: Curriculum, progress: Progress): string {
  return allUnits(curriculum)
    .map((u) => {
      const st = progress.units[u.id]?.status ?? "not_started";
      const m = u.objectives.reduce((s, o) => s + (progress.objectives[o.id]?.mastery ?? 0), 0) / Math.max(1, u.objectives.length);
      return `${u.id} ${u.title}: ${st}${st === "in_progress" ? ` (${Math.round(m * 100)}%)` : ""}`;
    })
    .join("\n");
}

/**
 * Active minutes in a session: time between consecutive turns, with each gap
 * capped so a learner who walked away mid-session isn't credited for it.
 */
export function sessionMinutes(session: Session, capMinutes = 10): number {
  const times = [session.startedAt, ...session.turns.map((t) => t.at)].map((t) => new Date(t).getTime());
  let ms = 0;
  for (let i = 1; i < times.length; i++) ms += Math.min(Math.max(0, times[i] - times[i - 1]), capMinutes * 60000);
  return ms / 60000;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/** Streak, recent study time and per-module mastery for the dashboard. */
/** Typical session length used to turn the weekly time budget into a session goal. */
export const WEEKLY_SESSION_MINUTES = 40;

export function learningStats(curriculum: Curriculum, progress: Progress, sessions: Session[], hoursPerWeek: number, now = new Date()) {
  const studied = sessions.filter((s) => s.turns.some((t) => t.role === "user"));
  const days = new Set(studied.flatMap((s) => s.turns.filter((t) => t.role === "user").map((t) => dayKey(new Date(t.at)))));
  let streak = 0;
  const cursor = new Date(now);
  if (!days.has(dayKey(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1); // today not studied yet: streak can still be alive
  while (days.has(dayKey(cursor))) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  const weekAgo = now.getTime() - 7 * DAY_MS;
  const minutesThisWeek = Math.round(studied.filter((s) => new Date(s.startedAt).getTime() >= weekAgo).reduce((sum, s) => sum + sessionMinutes(s), 0));
  const modules = curriculum.modules.map((m) => {
    const objectives = m.units.flatMap((u) => u.objectives);
    const mastery = objectives.reduce((s, o) => s + (progress.objectives[o.id]?.mastery ?? 0), 0) / Math.max(1, objectives.length);
    // Predicted share of this module the learner could recall today.
    const retention = objectives.reduce((s, o) => {
      const p = progress.objectives[o.id];
      return s + (p ? p.mastery * (p.lastReviewed ? currentRecall(p, now) : 1) : 0);
    }, 0) / Math.max(1, objectives.length);
    return { id: m.id, title: m.title, mastery: Math.round(mastery * 100), retention: Math.round(retention * 100) };
  });
  // Weekly task goal and weeks-in-a-row instead of a daily streak: task goals
  // ("3 sessions this week") beat outcome goals in field experiments (Clark et
  // al. 2020), weekly streaks raised effort without discouragement (IDB Peru,
  // ~60k students), and broken daily streaks cut engagement when learners
  // blame themselves (Silverman & Barasch 2023). A missed day never breaks it.
  const sessionsThisWeek = studied.filter((s) => new Date(s.startedAt).getTime() >= weekAgo).length;
  const weeklySessionGoal = Math.min(7, Math.max(1, Math.round((hoursPerWeek * 60) / WEEKLY_SESSION_MINUTES)));
  let weeksActive = 0;
  const starts = studied.map((s) => new Date(s.startedAt).getTime());
  // Count back in 7-day windows; an empty current window doesn't end the run yet.
  for (let w = 0; ; w++) {
    const end = now.getTime() - w * 7 * DAY_MS;
    const has = starts.some((t) => t <= end && t > end - 7 * DAY_MS);
    if (has) weeksActive++;
    else if (w > 0) break;
    if (w > 520) break;
  }
  return {
    streak,
    weeksActive,
    sessionsThisWeek,
    weeklySessionGoal,
    minutesThisWeek,
    weeklyGoalMinutes: Math.round(hoursPerWeek * 60),
    sessionsCompleted: studied.filter((s) => s.endedAt).length,
    modules,
  };
}
