/** Human-readable names for course levels. */
export const LEVEL_LABELS: Record<string, string> = {
  none: "Complete beginner (never studied it)",
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
  expert: "Expert",
};

/** Short form for "from → to" lines. */
export const levelShort = (l: string) => (l === "none" ? "New to it" : (LEVEL_LABELS[l] ?? l));
