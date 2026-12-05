"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export type AIStatus = { ready: boolean; demo: boolean; problem: string | null };

/** Fetches whether an AI is connected. Pass a value that changes (like the path) to re-check. */
export function useAIStatus(refreshKey?: unknown): AIStatus | null {
  const [status, setStatus] = useState<AIStatus | null>(null);
  useEffect(() => {
    let live = true;
    api<{ status: AIStatus }>("/api/settings").then(
      (s) => live && setStatus(s.status),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return status;
}
