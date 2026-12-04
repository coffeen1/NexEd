import type { Curriculum } from "./types";

/**
 * Repair a model-generated curriculum so the rest of the app can trust it:
 * - every module/unit/objective id is unique (duplicates get a suffix)
 * - prerequisites only point at earlier units (so the graph is acyclic)
 * - empty units/modules are removed
 * - estimated minutes are kept in a sane range
 * - a prerequisite of a required (core/important) unit is never "optional"
 *   (it is upgraded to "important"), so skipping optional material can't
 *   strand required material
 *
 * Mutates and returns the curriculum. Returns a list of the repairs made so
 * they can be logged.
 */
export function repairCurriculum(c: Curriculum): { curriculum: Curriculum; repairs: string[] } {
  const repairs: string[] = [];
  const used = new Set<string>();
  const unique = (raw: string, fallback: string) => {
    let id = (raw || fallback).trim().replace(/[^A-Za-z0-9_-]/g, "") || fallback;
    if (used.has(id)) {
      let n = 2;
      while (used.has(`${id}_${n}`)) n++;
      repairs.push(`duplicate id ${id} renamed to ${id}_${n}`);
      id = `${id}_${n}`;
    }
    used.add(id);
    return id;
  };

  const seenUnits = new Set<string>();
  c.modules = c.modules
    .map((m, mi) => {
      m.id = unique(m.id, `m${mi + 1}`);
      m.units = m.units
        .filter((u) => {
          if (u.objectives.length === 0) repairs.push(`unit "${u.title}" had no objectives and was removed`);
          return u.objectives.length > 0;
        })
        .map((u, ui) => {
          u.id = unique(u.id, `${m.id}u${ui + 1}`);
          u.objectives = u.objectives.map((o, oi) => ({ ...o, id: unique(o.id, `${u.id}o${oi + 1}`) }));
          const before = u.prerequisites.length;
          u.prerequisites = [...new Set(u.prerequisites)].filter((p) => seenUnits.has(p));
          if (u.prerequisites.length !== before) repairs.push(`unit ${u.id}: dropped invalid prerequisites`);
          const minutes = Math.round(u.estimatedMinutes);
          u.estimatedMinutes = Number.isFinite(minutes) ? Math.min(240, Math.max(5, minutes)) : 30;
          seenUnits.add(u.id);
          return u;
        });
      return m;
    })
    .filter((m) => {
      if (m.units.length === 0) repairs.push(`module "${m.title}" was empty and was removed`);
      return m.units.length > 0;
    });

  if (c.modules.length === 0) throw new Error("The generated curriculum was empty. Please try again.");

  // Upgrade optional prerequisites of required units, walking back so chains resolve.
  const units = c.modules.flatMap((m) => m.units);
  const byId = new Map(units.map((u) => [u.id, u]));
  for (const u of [...units].reverse()) {
    if (u.priority === "optional") continue;
    for (const p of u.prerequisites) {
      const pre = byId.get(p);
      if (pre?.priority === "optional") {
        pre.priority = "important";
        repairs.push(`unit ${pre.id}: optional prerequisite of ${u.priority} unit ${u.id} upgraded to important`);
      }
    }
  }
  return { curriculum: c, repairs };
}
