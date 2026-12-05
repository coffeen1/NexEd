"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "@/lib/api";

type Memory = { topic: string; profile: string; journal: string; curriculum: string; teaching: string; planning: string };
const TABS = [
  { key: "profile", label: "Profile", file: "profile.md", blurb: "How you learn, what you're strong at, and what still trips you up. The tutor reads this before every session." },
  { key: "journal", label: "Journal", file: "journal.md", blurb: "One entry per session, test-out and plan change: what happened, the evidence, and what's next." },
  { key: "teaching", label: "How you're taught", file: "strategy.json + events.json", blurb: "What NexEd has learned about which teaching strategies help you remember." },
  { key: "curriculum", label: "Curriculum", file: "curriculum.md", blurb: "Your full plan." },
  { key: "planning", label: "How the plan was built", file: "plan-pipeline.json", blurb: "The sources, research, knowledge map and expert review behind your curriculum." },
] as const;

export default function MemoryPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const [memory, setMemory] = useState<Memory | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("profile");
  const [error, setError] = useState("");
  useEffect(() => {
    api<Memory>(`/api/courses/${courseId}/memory`).then(setMemory, (e) => setError(e.message));
  }, [courseId]);
  const current = TABS.find((t) => t.key === tab)!;

  return (
    <>
      <p><Link href={`/courses/${courseId}`}>← Course</Link></p>
      <h1>Memory{memory ? `: ${memory.topic}` : ""}</h1>
      <p className="muted">Everything NexEd remembers about you for this course. These are plain files in the course&apos;s memory folder (<code>data/learners/local/courses/{courseId}/</code> when you run NexEd yourself), so you can read, back up or edit them.</p>
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={`tab${t.key === tab ? " active" : ""}`} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {memory && (
        <div className="card">
          <p className="small muted" style={{ marginTop: 0 }}><code>{current.file}</code> · {current.blurb}</p>
          <div className="memory-doc"><ReactMarkdown remarkPlugins={[remarkGfm]}>{memory[tab] || "_Empty so far._"}</ReactMarkdown></div>
        </div>
      )}
    </>
  );
}
