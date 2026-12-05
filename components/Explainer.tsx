"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Scene } from "@/src/engine/lesson";

/**
 * A narrated, animated explainer generated as code: each scene shows its
 * structure (keywords, steps, a comparison, a flow, one big formula) while the
 * browser's built-in text-to-speech reads the narration. No video files, no
 * paid APIs, works offline and in demo mode.
 *
 * Multimedia principles: the screen shows keywords, the voice explains
 * (modality); captions are off while the voice plays so the same words aren't
 * on screen twice (redundancy), and on when muted; items appear as the
 * narration reaches them (signaling); the learner controls pace (segmenting).
 */
export function Explainer({ scenes, onFinished }: { scenes: Scene[]; onFinished?: () => void }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [revealed, setRevealed] = useState(0);
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState<boolean | null>(null);
  const [rate, setRate] = useState(1);
  const [ended, setEnded] = useState(false);
  const timers = useRef<number[]>([]);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const run = useRef(0);
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  const silent = muted || !canSpeak;
  const showCaptions = captions ?? silent;
  const scene = scenes[index];

  useEffect(() => {
    setMuted(localStorage.getItem("nexed.explainer.muted") === "1");
    const r = Number(localStorage.getItem("nexed.explainer.rate"));
    if (r) setRate(r);
  }, []);

  const stop = useCallback(() => {
    run.current++;
    timers.current.forEach((t) => clearTimeout(t));
    timers.current = [];
    if (canSpeak) window.speechSynthesis.cancel();
    utterance.current = null;
  }, [canSpeak]);

  useEffect(() => stop, [stop]);

  // Refs so a parent re-render doesn't restart the scene that is playing.
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const indexRef = useRef(index);
  indexRef.current = index;

  const next = useCallback(() => {
    if (indexRef.current < scenesRef.current.length - 1) setIndex(indexRef.current + 1);
    else {
      setPlaying(false);
      setEnded(true);
      onFinishedRef.current?.();
    }
  }, []);

  // Play the current scene: speak its narration and reveal items as it goes.
  useEffect(() => {
    const scene = scenesRef.current[index];
    if (!playing || !scene) return;
    stop();
    const myRun = run.current;
    const count = itemCount(scene);
    setRevealed(0);
    const words = scene.narration.trim().split(/\s+/).filter(Boolean).length;
    const estimate = Math.max(2500, (words / (2.6 * rate)) * 1000);
    for (let i = 0; i < count; i++) {
      timers.current.push(window.setTimeout(() => run.current === myRun && setRevealed(i + 1), 300 + (i * estimate * 0.85) / Math.max(1, count)));
    }
    const finish = () => {
      if (run.current !== myRun) return;
      setRevealed(count);
      timers.current.push(window.setTimeout(() => run.current === myRun && next(), 900));
    };
    if (silent) {
      timers.current.push(window.setTimeout(finish, estimate + 600));
    } else {
      const u = new SpeechSynthesisUtterance(scene.narration);
      u.rate = rate;
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.onend = finish;
      u.onerror = finish;
      utterance.current = u; // keep a reference: some browsers drop events of collected utterances
      window.speechSynthesis.speak(u);
      // Safety net if the browser never fires onend.
      timers.current.push(window.setTimeout(finish, estimate * 2 + 4000));
    }
  }, [playing, index, rate, silent, stop, next]);

  function play() {
    if (ended) {
      setEnded(false);
      setIndex(0);
    }
    setStarted(true);
    setPlaying(true);
  }

  function pause() {
    stop();
    setPlaying(false);
    if (scene) setRevealed(itemCount(scene));
  }

  function go(i: number) {
    stop();
    setEnded(false);
    setIndex(i);
    if (!playing && scenes[i]) setRevealed(itemCount(scenes[i]));
  }

  if (!scene) return null;
  const visible = playing ? revealed : started ? Math.max(revealed, itemCount(scene)) : itemCount(scene);

  return (
    <div className="explainer">
      <div className="stage" aria-live="polite">
        <SceneView key={index} scene={scene} visible={visible} />
        {!started && (
          <button className="stage-play" onClick={play} aria-label="Play explainer">
            <span>▶</span>
            <small>Watch the explainer · {scenes.length} scenes</small>
          </button>
        )}
        {ended && (
          <button className="stage-play" onClick={play} aria-label="Replay explainer">
            <span>↺</span>
            <small>Replay</small>
          </button>
        )}
        {showCaptions && started && <div className="caption">{scene.narration}</div>}
      </div>
      <div className="stage-controls">
        <button className="ctl" onClick={() => go(Math.max(0, index - 1))} disabled={index === 0} aria-label="Previous scene">⏮</button>
        {playing ? (
          <button className="ctl" onClick={pause} aria-label="Pause">⏸</button>
        ) : (
          <button className="ctl" onClick={play} aria-label="Play">▶</button>
        )}
        <button className="ctl" onClick={() => (index < scenes.length - 1 ? go(index + 1) : null)} disabled={index >= scenes.length - 1} aria-label="Next scene">⏭</button>
        <div className="dots">
          {scenes.map((_, i) => (
            <button key={i} className={`dot${i === index ? " on" : i < index ? " past" : ""}`} onClick={() => go(i)} aria-label={`Scene ${i + 1}`} />
          ))}
        </div>
        {canSpeak && (
          <button
            className="ctl"
            onClick={() => {
              const m = !muted;
              setMuted(m);
              localStorage.setItem("nexed.explainer.muted", m ? "1" : "0");
            }}
            aria-label={muted ? "Turn narration on" : "Mute narration"}
            title={muted ? "Narration off" : "Narration on"}
          >
            {muted ? "🔇" : "🔊"}
          </button>
        )}
        <button className={`ctl${showCaptions ? " active" : ""}`} onClick={() => setCaptions(!showCaptions)} aria-label="Captions" title="Captions">CC</button>
        <button
          className="ctl"
          title="Narration speed"
          onClick={() => {
            const r = rate >= 1.5 ? 1 : rate + 0.25;
            setRate(r);
            localStorage.setItem("nexed.explainer.rate", String(r));
          }}
        >
          {rate}×
        </button>
      </div>
      {!canSpeak && <p className="small muted">Your browser can&apos;t read aloud, so the explainer plays with captions.</p>}
    </div>
  );
}

function itemCount(scene: Scene): number {
  if (scene.layout === "compare") return Math.max(scene.items.length, scene.rightItems.length);
  if (scene.layout === "title" || scene.layout === "highlight") return 1;
  return scene.items.length;
}

function SceneView({ scene, visible }: { scene: Scene; visible: number }) {
  const cls = (i: number) => `reveal${i < visible ? " in" : ""}`;
  switch (scene.layout) {
    case "title":
      return (
        <div className="scene scene-title">
          <h3 className="reveal in">{scene.heading}</h3>
          {scene.items[0] && <p className={cls(0)}>{scene.items[0]}</p>}
        </div>
      );
    case "highlight":
      return (
        <div className="scene scene-highlight">
          <h4>{scene.heading}</h4>
          <div className={`big ${cls(0)}`}>{scene.items[0]}</div>
          {scene.items[1] && <p className={cls(0)}>{scene.items[1]}</p>}
        </div>
      );
    case "steps":
      return (
        <div className="scene">
          <h4>{scene.heading}</h4>
          <ol className="scene-steps">
            {scene.items.map((t, i) => (
              <li key={i} className={cls(i)}><span>{i + 1}</span>{t}</li>
            ))}
          </ol>
        </div>
      );
    case "compare":
      return (
        <div className="scene">
          <h4>{scene.heading}</h4>
          <div className="scene-compare">
            {[scene.items, scene.rightItems].map((col, c) => (
              <div key={c} className={`col col-${c}`}>
                {scene.labels[c] && <div className="col-label">{scene.labels[c]}</div>}
                {col.map((t, i) => (
                  <div key={i} className={`chip ${cls(i)}`}>{t}</div>
                ))}
              </div>
            ))}
          </div>
        </div>
      );
    case "flow":
      return (
        <div className="scene">
          <h4>{scene.heading}</h4>
          <div className="scene-flow">
            {scene.items.map((t, i) => (
              <div key={i} className={`flow-step ${cls(i)}`}>
                {i > 0 && <span className="arrow">→</span>}
                <div className="box">{t}</div>
              </div>
            ))}
          </div>
        </div>
      );
    default:
      return (
        <div className="scene">
          <h4>{scene.heading}</h4>
          <ul className="scene-bullets">
            {scene.items.map((t, i) => (
              <li key={i} className={cls(i)}>{t}</li>
            ))}
          </ul>
        </div>
      );
  }
}

/** A natural-sounding English voice when the browser offers one. */
function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const lang = navigator.language || "en-US";
  const same = voices.filter((v) => v.lang === lang);
  const english = voices.filter((v) => v.lang.startsWith("en"));
  const pool = same.length ? same : english.length ? english : voices;
  return pool.find((v) => /natural|neural|premium|enhanced|google/i.test(v.name)) ?? pool.find((v) => v.default) ?? pool[0];
}
