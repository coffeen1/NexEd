import { allUnits } from "./scheduler";
import { currentRecall } from "./memory-model";
import { recentBehaviour, type EventLog } from "./events";
import type { Curriculum, Domain, Progress, Session } from "./types";

/**
 * What the tutor should know about this learner's past with the objectives in
 * scope, as plain text. Khan Academy's A/B tests found that giving the tutor
 * the learner's history and unmastered prerequisites raised learning measures
 * (about +3.4% and +2.7%); plain text beat structured dumps.
 */
export function learnerHistory(curriculum: Curriculum, progress: Progress, log: EventLog, objectiveIds: string[], now = new Date()): string | null {
  const lines: string[] = [];
  for (const id of objectiveIds) {
    const rows = log.filter((e) => e.objectiveId === id);
    const p = progress.objectives[id];
    if (!rows.length && !p?.lastReviewed) continue;
    const sum = (k: "correctUnaided" | "correctWithHelp" | "incorrect") => rows.reduce((s, e) => s + e[k], 0);
    const sessions = new Set(rows.map((e) => e.sessionId)).size;
    const parts = [`${sessions} session${sessions === 1 ? "" : "s"}: ${sum("correctUnaided")} right unaided, ${sum("correctWithHelp")} right with help, ${sum("incorrect")} wrong`];
    const confident = rows.reduce((s, e) => s + (e.confidentErrors ?? 0), 0);
    if (confident) parts.push(`${confident} confident error${confident === 1 ? "" : "s"}`);
    if (p?.lastReviewed) {
      const days = Math.max(0, Math.round((now.getTime() - Date.parse(p.lastReviewed)) / 86_400_000));
      parts.push(`last seen ${days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"} ago`}`);
      parts.push(`predicted recall now ${Math.round(currentRecall(p, now) * 100)}%`);
    }
    if ((p?.lapses ?? 0) > 0) parts.push(`forgotten ${p!.lapses}×`);
    lines.push(`- [${id}] ${parts.join("; ")}`);
  }

  // Prerequisite objectives the learner hasn't secured: the likeliest root cause of trouble.
  const units = allUnits(curriculum);
  const unitOf = new Map(units.flatMap((u) => u.objectives.map((o) => [o.id, u] as const)));
  const prereqUnitIds = new Set(objectiveIds.flatMap((id) => unitOf.get(id)?.prerequisites ?? []));
  const shaky = units
    .filter((u) => prereqUnitIds.has(u.id))
    .flatMap((u) => u.objectives)
    .filter((o) => !objectiveIds.includes(o.id) && (progress.objectives[o.id]?.mastery ?? 0) < 0.8)
    .slice(0, 6)
    .map((o) => `- [${o.id}] ${o.text} (mastery ${(progress.objectives[o.id]?.mastery ?? 0).toFixed(2)})`);

  // Difficulty band: field data put the best success rate for learning around
  // 65-85% (Pelánek; Wilson et al. 2019 derive 85% for a simpler learner), and
  // LLM tutors barely adapt difficulty unless told the learner's state.
  const recent = recentBehaviour(log, 12);
  const band =
    recent.attempts >= 6 && recent.helpRate !== null
      ? `Recent unaided success: ${Math.round((1 - recent.helpRate) * 100)}% of the last ${recent.attempts} attempts. Aim for roughly 70-85%: ${
          1 - recent.helpRate > 0.9 ? "it is too easy now, so use harder, less familiar problems." : 1 - recent.helpRate < 0.6 ? "it is too hard now, so shrink the steps and re-teach before testing again." : "keep the current difficulty."
        }`
      : "";

  if (!lines.length && !shaky.length && !band) return null;
  return [
    band,
    lines.length ? `Past evidence on these objectives:\n${lines.join("\n")}` : "",
    shaky.length ? `Prerequisites not yet secure (check these first if the learner struggles):\n${shaky.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The kinds of knowledge a session covers: its unit's domain, or up to two for mixed sessions. */
export function sessionDomains(curriculum: Curriculum, session: Pick<Session, "kind" | "unitId" | "objectiveIds">): Domain[] {
  const units = allUnits(curriculum);
  if (session.kind === "learn" || session.kind === "review") {
    const d = units.find((u) => u.id === session.unitId)?.domain;
    return d ? [d] : [];
  }
  const counts = new Map<Domain, number>();
  for (const u of units) {
    if (!u.domain || !u.objectives.some((o) => session.objectiveIds.includes(o.id))) continue;
    counts.set(u.domain, (counts.get(u.domain) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([d]) => d);
}

/** True if any unit the session draws on is marked time-sensitive. */
export function sessionTimeSensitive(curriculum: Curriculum, session: Pick<Session, "kind" | "unitId" | "objectiveIds">): boolean {
  return allUnits(curriculum).some((u) => u.timeSensitive && (u.id === session.unitId || u.objectives.some((o) => session.objectiveIds.includes(o.id))));
}

/** Whole days since the learner's previous ended session in this course, or null if none. */
export function daysSinceLastSession(sessions: Session[], currentId: string, now = new Date()): number | null {
  const last = sessions
    .filter((s) => s.id !== currentId && s.endedAt)
    .map((s) => Date.parse(s.endedAt!))
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
  return last === undefined ? null : Math.floor((now.getTime() - last) / 86_400_000);
}
