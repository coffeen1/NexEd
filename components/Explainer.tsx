"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Scene } from "@/src/engine/lesson";
import { captionAt, spokenCues } from "@/src/engine/board";
import { Board } from "./Board";
import { STUDIO_VOICES, pickBrowserVoice, studioNarrator, type Clip, type LoadState, type StudioVoice, type VoiceMode } from "@/lib/narrator";

/**
 * A narrated, animated explainer generated as code, played like a video.
 *
 * Everything is driven by one timeline: each scene lasts as long as its
 * narration, items appear as the narration reaches them, and the learner can
 * scrub, skip chapters, change speed or pause anywhere, like a YouTube video.
 * Narration comes from an on-device neural voice (lib/narrator.ts), the
 * browser's own voice, or captions only.
 *
 * Multimedia principles: the screen shows keywords and structure while the
 * voice explains (modality); captions are off while a voice plays so the same
 * words aren't on screen twice (redundancy) and on when muted; the newest item
 * is highlighted as it is spoken (signaling); the learner controls pace
 * (segmenting).
 */

const GAP = 0.6; // seconds of breathing room after each scene's narration
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const estimate = (s: Scene) => Math.max(2.8, words(s.narration).length / 2.6) + GAP;

function itemCount(scene: Scene): number {
  if (scene.layout === "board") return 0;
  if (scene.layout === "compare") return Math.max(scene.items.length, scene.rightItems.length);
  if (scene.layout === "title" || scene.layout === "highlight") return Math.min(2, scene.items.length);
  return scene.items.length;
}

/** The on-screen text of each revealable item, row by row (a compare row has both columns). */
function itemTexts(scene: Scene): string[] {
  const n = itemCount(scene);
  return Array.from({ length: n }, (_, k) => (scene.layout === "compare" ? `${scene.items[k] ?? ""} ${scene.rightItems[k] ?? ""}` : scene.items[k] ?? ""));
}

/**
 * When item k of a scene appears, in seconds from the scene's start: just as
 * the narrator first says one of its words (src/engine/board.ts spokenCues),
 * so the screen shows each thing while it's being talked about.
 */
function appearAt(cue: number, duration: number) {
  const speaking = Math.max(1, duration - GAP);
  return Math.max(0.35, cue * speaking - 0.15);
}

function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function Explainer({ scenes, onFinished }: { scenes: Scene[]; onFinished?: () => void }) {
  const studio = useMemo(() => studioNarrator(), []);
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  const [mode, setMode] = useState<VoiceMode>("studio");
  const [voice, setVoice] = useState<StudioVoice>("af_heart");
  const [rate, setRate] = useState(1);
  const [captionPref, setCaptionPref] = useState<boolean | null>(null);
  const [durations, setDurations] = useState<number[]>(() => scenes.map(estimate));
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [ready, setReady] = useState<boolean[]>(() => scenes.map(() => false));
  const [load, setLoad] = useState<LoadState>({ status: "idle", progress: 0 });
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const playerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clips = useRef(new Map<number, Clip>());
  const failed = useRef(new Set<number>());
  const tRef = useRef(0);
  const audioScene = useRef(-1);
  const spoken = useRef<{ scene: number; fromStart: boolean; done: boolean } | null>(null);
  const prefetchRun = useRef(0);
  const prefetching = useRef(false);
  const live = useRef({ mode, voice, rate, durations, playing });
  live.current = { mode, voice, rate, durations, playing };
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const cues = useMemo(() => scenes.map((s) => spokenCues(itemTexts(s), s.narration)), [scenes]);
  const starts = useMemo(() => durations.reduce<number[]>((a, d, i) => (a.push(i ? a[i - 1] + durations[i - 1] : 0), a), []), [durations]);
  const total = durations.reduce((s, d) => s + d, 0);
  const locate = useCallback((time: number, d = live.current.durations) => {
    let acc = 0;
    for (let i = 0; i < d.length; i++) {
      if (time < acc + d[i] || i === d.length - 1) return { i, offset: Math.max(0, time - acc), start: acc };
      acc += d[i];
    }
    return { i: 0, offset: 0, start: 0 };
  }, []);

  // Preferences and the audio element.
  useEffect(() => {
    const m = localStorage.getItem("nexed.voice.mode") as VoiceMode | null;
    setMode(m === "browser" || m === "off" || (m === "studio" && studio) ? m : studio ? "studio" : canSpeak ? "browser" : "off");
    const v = localStorage.getItem("nexed.voice.id") as StudioVoice | null;
    if (v && STUDIO_VOICES.some((x) => x.id === v)) setVoice(v);
    const r = Number(localStorage.getItem("nexed.voice.rate"));
    if (SPEEDS.includes(r)) setRate(r);
    audioRef.current = new Audio();
    audioRef.current.preload = "auto";
    return () => {
      audioRef.current?.pause();
      if (canSpeak) window.speechSynthesis.cancel();
    };
  }, [studio, canSpeak]);

  useEffect(() => (studio ? studio.subscribe(setLoad) : undefined), [studio]);

  const silenceAll = useCallback(() => {
    audioRef.current?.pause();
    audioScene.current = -1;
    if (canSpeak) window.speechSynthesis.cancel();
    spoken.current = null;
  }, [canSpeak]);

  /** Generate the studio narration for every scene, starting from the one on screen. */
  const prefetch = useCallback(
    async (from: number) => {
      if (!studio) return;
      const run = ++prefetchRun.current;
      prefetching.current = true;
      const v = live.current.voice;
      const order = [...scenes.keys()].slice(from).concat([...scenes.keys()].slice(0, from));
      // Ask for every scene at once, nearest first; shipped clips come back instantly.
      const pending = order.filter((i) => !clips.current.has(i)).map((i, rank) => ({ i, clip: studio.clip(scenes[i].narration, v, 500 - rank) }));
      pending.forEach((p) => p.clip.catch(() => undefined));
      for (const { i, clip: request } of pending) {
        if (run !== prefetchRun.current) return;
        try {
          const clip = await request;
          if (run !== prefetchRun.current) return;
          clips.current.set(i, clip);
          setReady((r) => r.map((x, j) => (j === i ? true : x)));
          const d = live.current.durations;
          const next = d.map((x, j) => (j === i ? clip.duration + GAP : x));
          // Keep the playhead in the same place within its scene when a duration firms up.
          const before = locate(tRef.current, d);
          if (before.i === i) tRef.current = next.slice(0, i).reduce((s, x) => s + x, 0) + Math.min(before.offset, next[i] - 0.01);
          else if (before.i > i) tRef.current += next[i] - d[i];
          live.current.durations = next;
          setDurations(next);
          setT(tRef.current);
        } catch {
          if (studio.state.status === "failed" && run === prefetchRun.current) {
            prefetching.current = false;
            setNotice("The studio voice couldn't load in this browser, so the explainer is using your browser's voice.");
            setMode(canSpeak ? "browser" : "off");
            return;
          }
          // Otherwise this scene plays silently, timed by estimate.
          failed.current.add(i);
        }
      }
      if (run === prefetchRun.current) prefetching.current = false;
    },
    [studio, scenes, canSpeak, locate],
  );

  // Changing voice or engine starts the narration over from the current point.
  useEffect(() => {
    prefetchRun.current++;
    prefetching.current = false;
    clips.current.clear();
    failed.current.clear();
    setReady(scenes.map(() => false));
    silenceAll();
    if (mode === "studio" && live.current.playing) void prefetch(locate(tRef.current).i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, voice]);

  // Prepare the narration as soon as the explainer is on screen, so it is
  // usually ready before the learner presses play (on-device generation can be
  // slower than real time on some computers).
  useEffect(() => {
    const el = playerRef.current;
    if (!el || mode !== "studio" || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        if (!clips.current.size) void prefetch(locate(tRef.current).i);
      }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [mode, voice, prefetch, locate]);

  const finish = useCallback(() => {
    silenceAll();
    setPlaying(false);
    tRef.current = live.current.durations.reduce((s, d) => s + d, 0);
    setT(tRef.current);
    onFinishedRef.current?.();
  }, [silenceAll]);

  // The playback loop.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const { mode: m, rate: r, durations: d } = live.current;
      const totalNow = d.reduce((s, x) => s + x, 0);
      const { i, offset, start } = locate(tRef.current, d);
      let next = tRef.current;
      let waiting = false;

      if (m === "studio") {
        const clip = clips.current.get(i);
        const audio = audioRef.current!;
        if (!clip) {
          audio.pause();
          if (failed.current.has(i)) next = tRef.current + dt * r;
          else waiting = true;
        } else if (offset < clip.duration - 0.03) {
          if (audioScene.current !== i) {
            audio.src = clip.url;
            audio.currentTime = offset;
            audioScene.current = i;
          }
          audio.playbackRate = r;
          if (audio.paused) void audio.play().catch(() => setPlaying(false));
          next = start + Math.max(offset, audio.currentTime);
        } else {
          next = tRef.current + dt * r;
        }
      } else if (m === "browser" && canSpeak) {
        const sp = spoken.current;
        if (!sp || sp.scene !== i) {
          window.speechSynthesis.cancel();
          const w = words(scenes[i].narration);
          const from = Math.min(w.length, Math.floor((offset / Math.max(0.1, d[i] - GAP)) * w.length));
          const text = w.slice(from).join(" ");
          const state = { scene: i, fromStart: from === 0, done: !text };
          spoken.current = state;
          if (text) {
            const u = new SpeechSynthesisUtterance(text);
            u.rate = r;
            const bv = pickBrowserVoice();
            if (bv) u.voice = bv;
            let began = false;
            u.onstart = () => (began = true);
            u.onerror = () => {
              if (spoken.current === state) state.done = true;
            };
            u.onend = () => {
              if (spoken.current !== state) return;
              state.done = true;
              // Learn the real length of this scene from the voice itself (only when it really spoke).
              if (state.fromStart && began && tRef.current - start > 1.2) {
                const real = Math.max(2, (tRef.current - start) + GAP);
                const dd = live.current.durations.map((x, j) => (j === i ? real : x));
                live.current.durations = dd;
                setDurations(dd);
              }
            };
            window.speechSynthesis.speak(u);
          }
        }
        next = tRef.current + dt * r;
        const end = start + d[i] - GAP;
        if (next >= end && !spoken.current!.done) next = end - 0.01; // hold until the voice finishes
        if (spoken.current!.done && next < end && !spoken.current!.fromStart) next = end;
      } else {
        next = tRef.current + dt * r;
      }

      setBuffering(waiting);
      const dNow = live.current.durations;
      const totalAfter = dNow.reduce((s, x) => s + x, 0);
      if (next >= Math.min(totalNow, totalAfter)) return finish();
      const after = locate(next, dNow);
      if (after.i !== i) {
        audioRef.current?.pause();
        audioScene.current = -1;
        if (canSpeak) window.speechSynthesis.cancel();
        spoken.current = null;
      }
      tRef.current = next;
      setT(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, locate, scenes, canSpeak, finish]);

  // Pausing or changing speed re-syncs the voice from the playhead.
  useEffect(() => {
    if (!playing) silenceAll();
  }, [playing, silenceAll]);
  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
    if (canSpeak) window.speechSynthesis.cancel();
    spoken.current = null;
  }, [rate, canSpeak]);

  function play() {
    const atEnd = tRef.current >= total - 0.05;
    if (atEnd) seek(0);
    setStarted(true);
    setPlaying(true);
    setMenu(false);
    if (mode === "studio" && !prefetching.current) void prefetch(locate(atEnd ? 0 : tRef.current).i);
  }

  function seek(time: number) {
    const clamped = Math.max(0, Math.min(total - 0.01, time));
    silenceAll();
    tRef.current = clamped;
    setT(clamped);
    setStarted(true);
  }

  // Scrubbing.
  const timeAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * total;
  };
  const wasPlaying = useRef(false);
  function onTrackDown(e: React.PointerEvent) {
    e.preventDefault();
    trackRef.current!.setPointerCapture?.(e.pointerId);
    wasPlaying.current = playing;
    setPlaying(false);
    setDragging(true);
    seek(timeAt(e.clientX));
  }
  function onTrackMove(e: React.PointerEvent) {
    const r = trackRef.current!.getBoundingClientRect();
    setHover({ x: Math.max(0, Math.min(r.width, e.clientX - r.left)), t: timeAt(e.clientX) });
    if (dragging) seek(timeAt(e.clientX));
  }
  function onTrackUp() {
    if (!dragging) return;
    setDragging(false);
    if (wasPlaying.current) play();
  }

  function fullscreen() {
    const el = playerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }

  function changeMode(m: VoiceMode) {
    setMode(m);
    setNotice("");
    localStorage.setItem("nexed.voice.mode", m);
  }

  if (!scenes.length) return null;
  const { i, offset } = locate(t, durations);
  const scene = scenes[i];
  const n = itemCount(scene);
  const visible = !started ? n : Array.from({ length: n }, (_, k) => k).filter((k) => offset >= appearAt(cues[i][k] ?? 0, durations[i])).length;
  const silent = mode === "off" || (mode === "browser" && !canSpeak);
  const showCaptions = captionPref ?? silent;
  const caption = captionAt(scene.narration, offset, durations[i] - GAP);
  const ended = started && !playing && t >= total - 0.05;
  const loadingVoice = playing && mode === "studio" && load.status === "loading" && !ready[i];
  const hoverScene = hover ? locate(hover.t, durations).i : -1;

  function onKey(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === "BUTTON" && (e.key === " " || e.key === "Enter")) return;
    const k = e.key.toLowerCase();
    if (k === " " || k === "k") {
      e.preventDefault();
      if (playing) setPlaying(false);
      else play();
    } else if (k === "arrowright" || k === "l") {
      e.preventDefault();
      seek(tRef.current + (k === "l" ? 10 : 5));
    } else if (k === "arrowleft" || k === "j") {
      e.preventDefault();
      seek(tRef.current - (k === "j" ? 10 : 5));
    } else if (k === "c") setCaptionPref(!showCaptions);
    else if (k === "f") fullscreen();
    else if (k === "m") changeMode(mode === "off" ? (studio ? "studio" : "browser") : "off");
  }

  return (
    <div className="explainer">
      <div ref={playerRef} className={`player${playing ? " is-playing" : ""}${menu ? " menu-open" : ""}`} tabIndex={0} onKeyDown={onKey}>
        <div className={`stage${showCaptions && started ? " has-captions" : ""}`} onClick={() => (menu ? setMenu(false) : playing ? setPlaying(false) : play())}>
          <div className="stage-bg" aria-hidden><span className="orb a" /><span className="orb b" /></div>
          <div className="chapter-chip">{i + 1} / {scenes.length}</div>
          {scene.layout === "board" ? <Board key={i} scene={scene} offset={offset} speaking={durations[i] - GAP} started={started} /> : <SceneView key={i} scene={scene} visible={visible} />}
          {started && !ended && <div className="stage-brand" aria-hidden>NexEd</div>}
          {showCaptions && started && !ended && (
            <div className="caption" key={`${i}-${caption}`}>{caption}</div>
          )}
          {(!started || ended) && (
            <div className={`stage-play${ended ? " is-ended" : ""}`} aria-hidden>
              <span className="stage-play-btn">{ended ? "↺" : "▶"}</span>
              <span className="stage-play-text">
                <strong>{ended ? "Watch again" : "Watch the explainer"}</strong>
                <small>{clock(total)} · {scenes.length} {scenes.length === 1 ? "chapter" : "chapters"}</small>
              </span>
            </div>
          )}
          {(loadingVoice || (buffering && playing)) && (
            <div className="stage-wait">
              <span className="spinner" />
              {loadingVoice ? `Loading the narrator voice${load.progress ? ` · ${Math.round(load.progress * 100)}%` : ""} (first time only)` : "Preparing narration…"}
            </div>
          )}
        </div>

        <div className="controls" onClick={(e) => e.stopPropagation()}>
          <div
            ref={trackRef}
            className={`track${dragging ? " dragging" : ""}`}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(total)}
            aria-valuenow={Math.round(t)}
            aria-valuetext={`${clock(t)} of ${clock(total)}`}
            onPointerDown={onTrackDown}
            onPointerMove={onTrackMove}
            onPointerUp={onTrackUp}
            onPointerCancel={onTrackUp}
            onPointerLeave={() => setHover(null)}
          >
            {durations.map((d, k) => {
              const played = Math.max(0, Math.min(1, (t - starts[k]) / d));
              return (
                <div key={k} className={`seg${hoverScene === k ? " hot" : ""}`} style={{ flexGrow: d }}>
                  {mode === "studio" && ready[k] && <div className="seg-buffer" />}
                  <div className="seg-fill" style={{ width: `${played * 100}%` }} />
                </div>
              );
            })}
            <div className="thumb" style={{ left: `${(t / total) * 100}%` }} />
            {hover && (
              <div className="track-tip" style={{ left: hover.x }}>
                <strong>{clock(hover.t)}</strong> {scenes[hoverScene]?.heading}
              </div>
            )}
          </div>
          <div className="bar-row">
            <button className="ctl" onClick={() => (playing ? setPlaying(false) : play())} aria-label={playing ? "Pause (k)" : "Play (k)"}>{playing ? "❚❚" : "▶"}</button>
            <button className="ctl" onClick={() => seek(i > 0 && offset < 1.5 ? starts[i - 1] : starts[i])} aria-label="Previous chapter">⏮</button>
            <button className="ctl" onClick={() => (i < scenes.length - 1 ? seek(starts[i + 1]) : null)} disabled={i >= scenes.length - 1} aria-label="Next chapter">⏭</button>
            <button className="ctl" onClick={() => changeMode(mode === "off" ? (studio ? "studio" : "browser") : "off")} aria-label={mode === "off" ? "Unmute (m)" : "Mute (m)"}>{mode === "off" ? "🔇" : "🔊"}</button>
            <span className="time">{clock(t)} / {clock(total)}</span>
            <span className="now-heading">{scene.heading}</span>
            <button className={`ctl${showCaptions ? " active" : ""}`} onClick={() => setCaptionPref(!showCaptions)} aria-label="Captions (c)">CC</button>
            <button className="ctl" onClick={() => setMenu(!menu)} aria-label="Settings" aria-expanded={menu}>⚙</button>
            <button className="ctl" onClick={fullscreen} aria-label="Full screen (f)">⛶</button>
          </div>
          {menu && (
            <div className="settings" role="menu">
              <div className="settings-group">
                <div className="settings-label">Narrator</div>
                {studio &&
                  STUDIO_VOICES.map((v) => (
                    <button
                      key={v.id}
                      className={`settings-item${mode === "studio" && voice === v.id ? " on" : ""}`}
                      onClick={() => {
                        setVoice(v.id);
                        localStorage.setItem("nexed.voice.id", v.id);
                        changeMode("studio");
                      }}
                    >
                      {v.label} <span className="muted">studio</span>
                    </button>
                  ))}
                {canSpeak && (
                  <button className={`settings-item${mode === "browser" ? " on" : ""}`} onClick={() => changeMode("browser")}>
                    Browser voice <span className="muted">instant</span>
                  </button>
                )}
                <button className={`settings-item${mode === "off" ? " on" : ""}`} onClick={() => changeMode("off")}>Off, captions only</button>
              </div>
              <div className="settings-group">
                <div className="settings-label">Speed</div>
                <div className="speed-row">
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      className={`settings-chip${rate === s ? " on" : ""}`}
                      onClick={() => {
                        setRate(s);
                        localStorage.setItem("nexed.voice.rate", String(s));
                      }}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {notice && <p className="small muted" style={{ margin: "6px 0 0" }}>{notice}</p>}
      {mode === "studio" && load.status === "idle" && !started && (
        <p className="small muted" style={{ margin: "6px 0 0" }}>Narrated by a natural-sounding voice that runs on your device. The first play downloads it once (about 90 MB).</p>
      )}
    </div>
  );
}

function SceneView({ scene, visible }: { scene: Scene; visible: number }) {
  const cls = (k: number) => `reveal${k < visible ? " in" : ""}${k === visible - 1 ? " focus" : ""}`;
  switch (scene.layout) {
    case "title":
      return (
        <div className="scene scene-title">
          <h3>
            {words(scene.heading).map((w, k) => (
              <span key={k} className="word" style={{ animationDelay: `${0.08 * k}s` }}>{w}</span>
            ))}
          </h3>
          {scene.items[0] && <p className={cls(0)}>{scene.items[0]}</p>}
        </div>
      );
    case "highlight":
      return (
        <div className="scene scene-highlight">
          <h4 className="scene-heading">{scene.heading}</h4>
          <div className={`big${(scene.items[0] ?? "").length > 24 ? " long" : ""} ${cls(0)}`}>{scene.items[0]}</div>
          {scene.items[1] && <p className={cls(1)}>{scene.items[1]}</p>}
        </div>
      );
    case "steps":
      return (
        <div className="scene">
          <h4 className="scene-heading">{scene.heading}</h4>
          <ol className="scene-steps" style={{ ["--done-n" as string]: Math.max(0, visible - 1) / Math.max(1, scene.items.length - 1) }}>
            {scene.items.map((t, k) => (
              <li key={k} className={cls(k)}><span className="badge">{k + 1}</span><span>{t}</span></li>
            ))}
          </ol>
        </div>
      );
    case "compare":
      return (
        <div className="scene">
          <h4 className="scene-heading">{scene.heading}</h4>
          <div className="scene-compare">
            {[scene.items, scene.rightItems].map((col, c) => (
              <div key={c} className={`col col-${c}`}>
                <div className="col-label">{scene.labels[c] ?? ""}</div>
                {col.map((t, k) => (
                  <div key={k} className={`chip ${cls(k)}`}>{t}</div>
                ))}
              </div>
            ))}
            <div className="vs">vs</div>
          </div>
        </div>
      );
    case "flow":
      return (
        <div className="scene">
          <h4 className="scene-heading">{scene.heading}</h4>
          <div className={`scene-flow${scene.items.length > 3 ? " long" : ""}`}>
            {scene.items.map((t, k) => (
              <div key={k} className={`flow-step ${cls(k)}`}>
                {k > 0 && <span className="connector" />}
                <div className="box">{t}</div>
              </div>
            ))}
          </div>
        </div>
      );
    default:
      return (
        <div className="scene">
          <h4 className="scene-heading">{scene.heading}</h4>
          <ul className="scene-bullets">
            {scene.items.map((t, k) => (
              <li key={k} className={cls(k)}><span className="tick">✓</span>{t}</li>
            ))}
          </ul>
        </div>
      );
  }
}
