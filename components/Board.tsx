"use client";

import { useId, useMemo } from "react";
import type { Scene } from "@/src/engine/lesson";
import { BOARD_H, BOARD_W, beatStarts, drawTime, edgePoint, layoutBoard, type Box, type Placed } from "@/src/engine/board";

/**
 * Renders one instant of a whiteboard scene (src/engine/board.ts). It is a
 * pure function of the time into the scene, so scrubbing, pausing and speed
 * changes just work: each beat's drawing starts as its sentence starts and
 * strokes itself in, a pen dot follows whatever is being drawn, and a
 * spotlight lasts for its own sentence only. Before the video starts the
 * finished board shows as the poster frame.
 */

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - (1 - x) ** 3;

/** A deterministic wobble so lines look hand-drawn but don't jitter between frames. */
function rng(seed: number) {
  let s = seed * 9301 + 49297;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280 - 0.5;
  };
}
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function roughRect(b: Box, seed: number) {
  const r = rng(seed);
  const j = () => r() * 5;
  const p = [
    [b.x + j(), b.y + j()],
    [b.x + b.w + j(), b.y + j()],
    [b.x + b.w + j(), b.y + b.h + j()],
    [b.x + j(), b.y + b.h + j()],
  ];
  return `M${p[0][0] - 4},${p[0][1] + 1} L${p[1][0]},${p[1][1]} L${p[2][0]},${p[2][1]} L${p[3][0]},${p[3][1]} L${p[0][0]},${p[0][1] - 2} L${p[1][0] * 0.15 + p[0][0] * 0.85},${p[0][1] + 1}`;
}

function roughEllipse(b: Box, seed: number) {
  const r = rng(seed);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const rx = b.w / 2 + 22;
  const ry = b.h / 2 + 16;
  const pts: string[] = [];
  const start = -2.2 + r() * 0.4;
  for (let k = 0; k <= 40; k++) {
    const a = start + (k / 36) * Math.PI * 2; // a little past a full turn, like a quick pen loop
    const wob = 1 + r() * 0.05;
    pts.push(`${(cx + Math.cos(a) * rx * wob).toFixed(1)},${(cy + Math.sin(a) * ry * wob).toFixed(1)}`);
  }
  return `M${pts.join(" L")}`;
}

/** Point at fraction p along a polyline-ish path, approximated by its endpoints for the pen dot. */
const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, p: number) => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p });

export function Board({ scene, offset, speaking, started }: { scene: Scene; offset: number; speaking: number; started: boolean }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const beats = useMemo(() => scene.beats ?? [], [scene]);
  const layout = useMemo(() => layoutBoard(beats), [beats]);
  const starts = useMemo(() => beatStarts(beats, Math.max(1, speaking)), [beats, speaking]);

  // Where we are: the current beat and how far each beat's drawing has got.
  const now = started ? offset : Infinity;
  let current = -1;
  for (let k = 0; k < beats.length; k++) if (now >= starts[k]) current = k;
  const progress = (k: number) => {
    if (!started) return 1;
    const len = (starts[k + 1] ?? speaking) - starts[k];
    return clamp01((now - starts[k]) / drawTime(len));
  };
  const page = current >= 0 ? layout.pages[current] : 0;
  const onPage = (k: number) => layout.pages[k] === page && (!started || k <= current);

  const els: Placed[] = [...layout.elements.values()].filter((e) => onPage(e.beat));
  const marks = beats.map((b, k) => ({ b, k })).filter(({ b, k }) => onPage(k) && ["arrow", "circle", "underline", "cross"].includes(b.action));
  const spot = started && current >= 0 && beats[current].action === "spotlight" ? layout.elements.get(beats[current].target) : undefined;

  // The pen: at the tip of whatever the current beat is drawing.
  let pen: { x: number; y: number } | null = null;
  if (started && current >= 0 && progress(current) < 1) {
    const b = beats[current];
    const p = ease(progress(current));
    const el = layout.elements.get(b.id) ?? layout.elements.get(b.target);
    if (b.action === "arrow") {
      const from = layout.elements.get(b.target)!;
      const to = layout.elements.get(b.to)!;
      pen = lerp(edgePoint(from.box, to.box), edgePoint(to.box, from.box, 14), p);
    } else if (el && b.action !== "spotlight") {
      const bx = el.box;
      pen = b.action === "node" ? { x: bx.x + bx.w * p, y: bx.y + (p < 0.5 ? 0 : bx.h) } : { x: bx.x + Math.min(bx.w, bx.w * p + 6), y: bx.y + bx.h * (b.action === "circle" ? 0.1 : 0.8) };
    }
  }

  return (
    <div className="scene scene-board">
      <h4 className="scene-heading">{scene.heading}</h4>
      <svg className="board-svg" viewBox={`0 0 ${BOARD_W} ${BOARD_H}`} preserveAspectRatio="xMidYMid meet" aria-label={scene.narration} role="img">
        <defs>
          <marker id={`${uid}-arrow`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="#e8ecff" />
          </marker>
          <filter id={`${uid}-glow`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          {els.filter((e) => e.kind !== "node").map((e) => (
            <clipPath key={e.id} id={`${uid}-wipe-${e.id}`}>
              <rect x={e.box.x - 10} y={e.box.y - 30} width={(e.box.w + 40) * ease(progress(e.beat))} height={e.box.h + 60} />
            </clipPath>
          ))}
        </defs>

        {els.map((e) => {
          const p = ease(progress(e.beat));
          if (e.kind === "node") {
            const seed = hash(e.id);
            return (
              <g key={e.id} className="board-node">
                <rect x={e.box.x} y={e.box.y} width={e.box.w} height={e.box.h} rx={14} fill={e.color} opacity={0.13 * clamp01(p * 1.6 - 0.6)} />
                <path d={roughRect(e.box, seed)} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} stroke={e.color} strokeWidth={3.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                <text x={e.box.x + e.box.w / 2} y={e.box.y + e.box.h / 2} textAnchor="middle" dominantBaseline="central" className="board-hand" fontSize={Math.min(32, (e.box.w / Math.max(6, e.text.length)) * 1.75)} fill="#f4f6ff" opacity={clamp01(p * 2 - 0.8)}>
                  {e.text}
                </text>
              </g>
            );
          }
          return (
            <text key={e.id} x={e.box.x} y={e.box.y + e.box.h * 0.78} className={e.kind === "formula" ? "board-formula" : "board-hand"} fontSize={e.box.h / 1.25} fill={e.color} clipPath={`url(#${uid}-wipe-${e.id})`}>
              {e.text}
            </text>
          );
        })}

        {marks.map(({ b, k }) => {
          const p = ease(progress(k));
          const seed = hash(`${b.action}${k}`);
          if (b.action === "arrow") {
            const from = layout.elements.get(b.target)!;
            const to = layout.elements.get(b.to)!;
            const a = edgePoint(from.box, to.box);
            const z = edgePoint(to.box, from.box, 14);
            const mid = lerp(a, z, 0.5);
            const bend = (rng(seed)() + 0.5) * 18 + 10;
            const len = Math.hypot(z.x - a.x, z.y - a.y) || 1;
            const c = { x: mid.x - ((z.y - a.y) / len) * bend, y: mid.y + ((z.x - a.x) / len) * bend };
            return (
              <g key={k}>
                <path d={`M${a.x},${a.y} Q${c.x},${c.y} ${z.x},${z.y}`} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} stroke="#e8ecff" strokeWidth={3} fill="none" strokeLinecap="round" markerEnd={p > 0.92 ? `url(#${uid}-arrow)` : undefined} />
                {b.text && (
                  <text x={c.x} y={Math.abs(z.x - a.x) > Math.abs(z.y - a.y) ? Math.min(from.box.y, to.box.y) - 14 : c.y} textAnchor="middle" className="board-hand" fontSize={24} fill="#ffd27e" opacity={clamp01(p * 2 - 1)}>
                    {b.text}
                  </text>
                )}
              </g>
            );
          }
          const t = layout.elements.get(b.target)!;
          if (b.action === "circle") return <path key={k} d={roughEllipse(t.box, seed)} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} stroke="#ffd27e" strokeWidth={4} fill="none" strokeLinecap="round" filter={`url(#${uid}-glow)`} />;
          if (b.action === "underline") {
            const y = t.box.y + t.box.h + 8;
            const r = rng(seed);
            return <path key={k} d={`M${t.box.x - 4},${y + r() * 3} Q${t.box.x + t.box.w * 0.5},${y + 7 + r() * 4} ${t.box.x + t.box.w + 6},${y - 2 + r() * 3}`} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} stroke="#7ee0c3" strokeWidth={4.5} fill="none" strokeLinecap="round" />;
          }
          // cross: two quick strokes over the element
          const bx = t.box;
          const p1 = clamp01(p * 2);
          const p2 = clamp01(p * 2 - 1);
          return (
            <g key={k} stroke="#ff7a8a" strokeWidth={5} strokeLinecap="round" fill="none">
              <path d={`M${bx.x - 8},${bx.y - 4} L${bx.x + bx.w + 8},${bx.y + bx.h + 4}`} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p1} />
              <path d={`M${bx.x + bx.w + 8},${bx.y - 4} L${bx.x - 8},${bx.y + bx.h + 4}`} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p2} />
            </g>
          );
        })}

        {spot && (
          <g pointerEvents="none" opacity={clamp01(progress(current) * 2)}>
            <mask id={`${uid}-spot`}>
              <rect width={BOARD_W} height={BOARD_H} fill="#fff" />
              <rect x={spot.box.x - 18} y={spot.box.y - 14} width={spot.box.w + 36} height={spot.box.h + 28} rx={16} fill="#000" />
            </mask>
            <rect width={BOARD_W} height={BOARD_H} fill="#060818" opacity={0.62} mask={`url(#${uid}-spot)`} />
          </g>
        )}

        {pen && <circle cx={pen.x} cy={pen.y} r={7} fill="#ff6b6b" filter={`url(#${uid}-glow)`} className="board-pen" />}
      </svg>
    </div>
  );
}
