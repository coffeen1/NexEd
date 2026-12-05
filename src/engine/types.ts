import { z } from "zod";
import type { StrategyChoice } from "./strategy";
import type { ClassInfo } from "../class/types";

/**
 * Core NexEd data model. Everything in a learner's "memory folder" is one of
 * these shapes, stored as plain JSON/Markdown so it stays inspectable.
 */

export const LEVELS = ["none", "beginner", "intermediate", "advanced", "expert"] as const;
export type Level = (typeof LEVELS)[number];

export const CourseRequestSchema = z.object({
  topic: z.string().trim().min(2).max(200),
  currentLevel: z.enum(LEVELS),
  targetLevel: z.enum(LEVELS),
  hoursPerWeek: z.number().min(0.5).max(80),
  /** Why the learner wants this. Shapes examples and priorities. */
  goal: z.string().trim().max(1000).default(""),
  /** Free-text description of what the learner already knows. */
  background: z.string().trim().max(2000).default(""),
});
export type CourseRequest = z.infer<typeof CourseRequestSchema>;

// ---------- Placement ----------

/** Schema the model fills when writing a placement quiz. */
export const PlacementQuizSchema = z.object({
  questions: z.array(
    z.object({
      id: z.string(),
      concept: z.string().describe("The concept or skill this question probes"),
      level: z.enum(LEVELS).describe("Level at which a learner should be able to answer"),
      prompt: z.string(),
      options: z.array(z.string()).describe("3-5 answer options, without an 'I don't know' option"),
      correctIndex: z.number().int(),
    }),
  ),
});
export type PlacementQuiz = z.infer<typeof PlacementQuizSchema>;

export type PlacementAnswer = { questionId: string; choice: number | null /* null = I don't know */ };

export type PlacementResult = {
  concept: string;
  level: Level;
  outcome: "correct" | "incorrect" | "unknown";
};

// ---------- Curriculum ----------

export const PRIORITIES = ["core", "important", "optional"] as const;

/** Kinds of knowledge that are taught differently (see DOMAIN_MOVES in prompts.ts). */
export const DOMAINS = ["math_procedural", "conceptual", "coding", "language", "writing", "case_judgment", "factual"] as const;
export type Domain = (typeof DOMAINS)[number];

/** Schema the model fills when planning the curriculum. */
/** An applied project that makes the learner use a module's material on a realistic task. */
export const ProjectSchema = z.object({
  title: z.string(),
  brief: z.string().describe("The realistic scenario and task, 2-4 sentences, tied to the learner's goal"),
  deliverable: z.string().describe("What the learner produces (a model, memo, program, analysis, design...)"),
  rubric: z.array(z.string()).describe("3-6 concrete criteria an expert would use to judge the deliverable"),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CurriculumSchema = z.object({
  title: z.string(),
  summary: z.string().describe("2-3 sentences: what the learner will be able to do at the end"),
  strategy: z
    .string()
    .describe("How this plan gets the learner to the target fastest: what was cut, what is prioritised and why"),
  modules: z.array(
    z.object({
      id: z.string().describe("Short stable id like m1"),
      title: z.string(),
      summary: z.string(),
      project: ProjectSchema.optional().describe(
        "Applied capstone for this module that integrates its units on a realistic task. Include for every module unless the module is pure orientation.",
      ),
      units: z.array(
        z.object({
          id: z.string().describe("Short stable id like m1u1, unique across the curriculum"),
          title: z.string(),
          summary: z.string(),
          objectives: z
            .array(z.object({ id: z.string().describe("Unique id like m1u1o1"), text: z.string() }))
            .describe("Concrete, checkable learning objectives (2-5)"),
          prerequisites: z.array(z.string()).describe("Ids of units that must be completed first"),
          estimatedMinutes: z.number().int(),
          priority: z.enum(PRIORITIES),
          domain: z
            .enum(DOMAINS)
            .optional()
            .describe(
              "Always set. The kind of knowledge this unit teaches, which changes how it is best taught: math_procedural (calculations, methods, formal problem solving), conceptual (explaining how something works: sciences, economics, theory), coding, language (a foreign language), writing (composition, argument), case_judgment (applied professional decisions on cases: business, law, medicine, investing, design), factual (facts, terms, dates, classifications to remember)",
            ),
          timeSensitive: z
            .boolean()
            .optional()
            .describe("True if this unit depends on facts that change over time or by place: tax rules, laws, software versions, prices, clinical guidelines"),
          assessments: z
            .array(z.string())
            .optional()
            .describe("Class courses only: ids of the class quizzes and exams this unit prepares for. Omit for other courses."),
          alreadyKnown: z
            .boolean()
            .describe("True if placement shows the learner already holds this; it will be offered as a quick review only"),
        }),
      ),
    }),
  ),
});
export type Curriculum = z.infer<typeof CurriculumSchema>;
export type Module = Curriculum["modules"][number];
export type Unit = Module["units"][number];
export type Objective = Unit["objectives"][number];

// ---------- Progress (the learner's memory) ----------

export type ObjectiveProgress = {
  /** 0..1 estimate of how securely the learner holds this objective. */
  mastery: number;
  /** ISO timestamp of the last time this objective was taught or reviewed. */
  lastReviewed: string | null;
  /** ISO timestamp when this objective is next due for spaced review. */
  nextReview: string | null;
  /** Current spaced-repetition interval in days. */
  intervalDays: number;
  /** Memory stability in days: time until predicted recall falls to 90% (see memory-model.ts). */
  stability?: number;
  /** 1 (easy) .. 10 (hard) for this learner. */
  difficulty?: number;
  /** Times assessed. */
  reps?: number;
  /** Times forgotten after having been learned. */
  lapses?: number;
  /** Separate sessions in which the learner showed it held, since it last slipped (skills.ts). */
  confirmations?: number;
  /** When the last confirmation was counted. */
  confirmedAt?: string;
};

export type UnitStatus = "not_started" | "in_progress" | "completed" | "skipped";

export type Progress = {
  units: Record<string, { status: UnitStatus; sessions: number }>;
  objectives: Record<string, ObjectiveProgress>;
  totalMinutes: number;
  updatedAt: string;
};

export type CourseStatus = "placement" | "planning" | "active" | "completed";

export type Course = {
  id: string;
  learnerId: string;
  request: CourseRequest;
  status: CourseStatus;
  /** Hidden from the course list; nothing is deleted. */
  archived?: boolean;
  /** Made by the offline demo model: sample content, not a real course for this topic. */
  demo?: boolean;
  /** "Study for my class" mode: the class this course is for (src/class). */
  class?: ClassInfo;
  /** A catch-up course built to fill the prerequisites of another course (orientation.ts). */
  prepFor?: { courseId: string; title: string };
  createdAt: string;
  updatedAt: string;
};

// ---------- Sessions ----------

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  at: string;
  /** The tutor's private diagnosis before this reply (diagnosis.ts); never shown to the learner. */
  note?: string;
};

export type SessionKind = "learn" | "review" | "practice" | "project" | "drill";

/** Weak-spot drills target the learner's weakest objectives across units (skills.ts). */
export const DRILL_UNIT_ID = "drill";

/** Practice sessions mix objectives from several units; they use this pseudo unit id. */
export const PRACTICE_UNIT_ID = "practice";

export type Session = {
  id: string;
  courseId: string;
  unitId: string;
  kind: SessionKind;
  /** Objective ids in scope for this session. */
  objectiveIds: string[];
  /**
   * Earlier objectives retrieved at the start of a learning session (spaced,
   * interleaved retrieval of prerequisites). Assessed but not part of the unit.
   */
  warmupObjectiveIds?: string[];
  /** Teaching strategy chosen for this session (strategy.ts). */
  strategy?: StrategyChoice;
  turns: ChatTurn[];
  startedAt: string;
  endedAt: string | null;
};

/** Schema the model fills when reviewing a finished session. */
export const SessionReviewSchema = z.object({
  summary: z.string().describe("3-6 sentence summary of what was covered and how it went"),
  objectives: z.array(
    z.object({
      id: z.string(),
      mastery: z.number().describe("0 to 1: how securely the learner now holds this objective, judged from evidence"),
      correctUnaided: z.number().int().describe("Questions on this objective the learner answered correctly with no hint"),
      correctWithHelp: z.number().int().describe("Questions answered correctly only after a hint, cue or partial explanation"),
      incorrect: z.number().int().describe("Questions answered wrongly, partly wrongly, or given up on"),
      hintsUsed: z.number().int().describe("Hints, cues or partial explanations the tutor gave on this objective"),
      confidentErrors: z.number().int().describe("Wrong answers on this objective that the learner had said they were sure of; 0 if confidence wasn't stated"),
      transfer: z.boolean().describe("True only if the learner applied it correctly and unaided to a new case they had not seen worked"),
      graderConfidence: z.number().describe("0 to 1: how confident you are in these counts, lower when the transcript is ambiguous"),
      evidence: z.string().describe("One sentence citing what the learner said or did"),
      firstAttempt: z
        .enum(["unaided_correct", "correct_with_help", "incorrect", "none"])
        .describe(
          "Outcome of the learner's FIRST attempt on this objective in this session, before any hint on it: unaided_correct, correct_with_help (needed a hint or cue), incorrect (wrong or 'I don't know'), or none (never attempted)",
        ),
      unaidedQuotes: z
        .array(z.string())
        .describe(
          "For each answer counted in correctUnaided (and the transfer answer, if any): a short verbatim excerpt (under 25 words) of the learner's own message, copied exactly. Empty if none. Never quote the tutor.",
        ),
    }),
  ),
  unitComplete: z.boolean().describe("True only if every objective in the unit is held well enough to build on"),
  calibration: z
    .string()
    .describe("How well the learner's own confidence matched their performance (over/under-confident, or not observed)"),
  affect: z
    .enum(["engaged", "confused_resolved", "confused_unresolved", "frustrated", "bored", "answer_seeking"])
    .describe("The learner's dominant state in this session, judged from their messages"),
  strengths: z.array(z.string()),
  misconceptions: z.array(z.string()).describe("Specific misunderstandings still present, empty if none"),
  nextFocus: z.string().describe("What the next session should start with"),
});
export type SessionReview = z.infer<typeof SessionReviewSchema>;

/** The learner profile is free-form Markdown that the tutor reads every session. */
export type LearnerProfile = string;

// ---------- Test-out checks ----------

/** Schema the model fills when writing a quick check to skip a unit. */
export const UnitCheckSchema = z.object({
  questions: z.array(
    z.object({
      id: z.string(),
      objectiveId: z.string().describe("Id of the objective this question checks"),
      prompt: z.string(),
      options: z.array(z.string()).describe("3-5 answer options"),
      correctIndex: z.number().int(),
    }),
  ),
});
export type UnitCheck = z.infer<typeof UnitCheckSchema>;

export type TestOutResult = {
  passed: boolean;
  score: number;
  /** Objectives with at least one wrong or unknown answer. */
  missed: string[];
};
