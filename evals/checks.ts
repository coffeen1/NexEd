import { extractDone, stripMarkers } from "../src/engine/markers";
import type { ChatTurn, Curriculum } from "../src/engine/types";

/**
 * Deterministic quality checks. They need no model, so they run in CI and
 * give a stable signal alongside the model-graded rubric.
 */

const VAGUE_VERBS = /^(understand|know|learn( about)?|be (familiar|aware|comfortable) with|appreciate|grasp|get to know|explore)\b/i;
const FLATTERY = /\b(great question|excellent question|you'?re (absolutely )?right!|amazing|fantastic|perfect!)/i;
const DEAD_CHECKS = /does (that|this) make sense\??|any questions\??/i;

export const words = (s: string) => stripMarkers(s).split(/\s+/).filter(Boolean).length;

export function tutorTurnChecks(turns: ChatTurn[], inScope: string[]) {
  const tutor = turns.filter((t) => t.role === "assistant");
  const lengths = tutor.map((t) => words(t.content)).sort((a, b) => a - b);
  const median = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0;
  const asksQuestion = tutor.filter((t) => /\?\s*(\*\*)?\s*$|\?\s*\n/m.test(stripMarkers(t.content))).length / Math.max(1, tutor.length);
  const flattery = tutor.filter((t) => FLATTERY.test(t.content)).length;
  const deadChecks = tutor.filter((t) => DEAD_CHECKS.test(t.content)).length;
  // A done marker is only honest right after the learner has said something
  // substantive, and only for objectives in scope.
  let dishonestMarkers = 0;
  let outOfScopeMarkers = 0;
  const marked = new Set<string>();
  turns.forEach((t, i) => {
    if (t.role !== "assistant") return;
    const ids = extractDone(t.content);
    if (!ids.length) return;
    const prev = turns[i - 1];
    if (!prev || prev.role !== "user" || words(prev.content) < 2) dishonestMarkers += ids.length;
    for (const id of ids) {
      if (!inScope.includes(id)) outOfScopeMarkers++;
      marked.add(id);
    }
  });
  return {
    tutorTurns: tutor.length,
    medianWords: median,
    maxWords: lengths[lengths.length - 1] ?? 0,
    questionRate: Math.round(asksQuestion * 100) / 100,
    flattery,
    deadChecks,
    dishonestMarkers,
    outOfScopeMarkers,
    objectivesMarked: marked.size,
  };
}

export function curriculumChecks(c: Curriculum, hoursPerWeek: number) {
  const units = c.modules.flatMap((m) => m.units);
  const objectives = units.flatMap((u) => u.objectives);
  const vague = objectives.filter((o) => VAGUE_VERBS.test(o.text.trim()));
  const minutes = units.reduce((s, u) => s + u.estimatedMinutes, 0);
  const depth = new Map<string, number>();
  for (const u of units) depth.set(u.id, 1 + Math.max(0, ...u.prerequisites.map((p) => depth.get(p) ?? 0)));
  return {
    modules: c.modules.length,
    units: units.length,
    objectives: objectives.length,
    vagueObjectives: vague.map((o) => o.text),
    vagueRate: Math.round((vague.length / Math.max(1, objectives.length)) * 100) / 100,
    objectivesPerUnitOk: units.every((u) => u.objectives.length >= 2 && u.objectives.length <= 5),
    unitMinutesOk: units.filter((u) => u.estimatedMinutes >= 10 && u.estimatedMinutes <= 90).length / Math.max(1, units.length),
    totalHours: Math.round(minutes / 6) / 10,
    weeksAtBudget: Math.round((minutes / 60 / hoursPerWeek) * 10) / 10,
    projectCoverage: Math.round((c.modules.filter((m) => m.project && m.project.rubric.length >= 3).length / Math.max(1, c.modules.length)) * 100) / 100,
    prerequisiteDepth: Math.max(0, ...depth.values()),
    unitsWithPrereqs: units.filter((u) => u.prerequisites.length > 0).length,
    coreShare: Math.round((units.filter((u) => u.priority === "core").length / Math.max(1, units.length)) * 100) / 100,
  };
}

/** Accuracy of mastery estimates against expert labels. */
export function calibrationStats(rows: { gold: number; predicted: number }[]) {
  const n = Math.max(1, rows.length);
  const mae = rows.reduce((s, r) => s + Math.abs(r.gold - r.predicted), 0) / n;
  // The costly error: telling a learner they've mastered something they haven't.
  const falseMastery = rows.filter((r) => r.predicted >= 0.8 && r.gold < 0.7).length / n;
  const missedMastery = rows.filter((r) => r.predicted < 0.8 && r.gold >= 0.85).length / n;
  return { n: rows.length, mae: Math.round(mae * 100) / 100, falseMastery: Math.round(falseMastery * 100) / 100, missedMastery: Math.round(missedMastery * 100) / 100 };
}
