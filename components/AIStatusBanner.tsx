"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAIStatus } from "@/lib/ai-status";

/**
 * Site-wide notice when no real AI is behind the app: either nothing is
 * connected, or the offline demo model is answering with canned content.
 */
export function AIStatusBanner() {
  const pathname = usePathname();
  const status = useAIStatus(pathname);
  const [hidden, setHidden] = useState(false);
  useEffect(() => setHidden(false), [status?.demo, status?.ready]);
  const onSettings = pathname === "/settings";
  // The AI account page shows its own status; the new-course page shows its own gate when nothing is connected.
  if (!status || hidden || (status.ready && !status.demo) || (!status.ready && (onSettings || pathname === "/new"))) return null;

  return (
    <div className={`banner ${status.demo ? "banner-demo" : "banner-warn"}`} role="status">
      <span>
        {status.demo ? (
          <>
            <strong>Demo mode.</strong> No AI is connected, so every course shows the same sample content (a real-estate course, or the sample finance class), whatever you enter. Restart without{" "}
            <code>NEXED_FAKE_LLM=1</code> and connect an AI account to get real courses.
          </>
        ) : (
          <>
            <strong>No AI connected.</strong> {status.problem}
          </>
        )}
      </span>
      {!onSettings && (
        <Link href="/settings" className="btn btn-small">
          Set up AI account
        </Link>
      )}
      {status.demo && (
        <button className="linklike small" onClick={() => setHidden(true)} aria-label="Hide this notice">
          Hide
        </button>
      )}
    </div>
  );
}
