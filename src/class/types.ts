import { z } from "zod";

/**
 * "Study for my class" mode. A class course is an ordinary NexEd course whose
 * curriculum is planned from, and whose teaching is grounded in, the learner's
 * own class material (imported from Canvas or uploaded), with the class's
 * quizzes and exams as the finish line.
 */

export type MaterialKind = "syllabus" | "page" | "file" | "assignment" | "quiz" | "announcement" | "module" | "upload" | "link" | "note";

/** One piece of class material, stored as extracted plain text. */
export type ClassMaterial = {
  id: string;
  kind: MaterialKind;
  title: string;
  /** Plain text the AI reads. Capped at MAX_MATERIAL_CHARS. */
  text: string;
  /** Canvas module (or week) it sits in, when known. */
  module?: string;
  /** Where it came from: a Canvas page, the uploaded file name, or a link. */
  source?: string;
  url?: string;
  /** Set when text could not be extracted (scanned PDF, unsupported type). */
  warning?: string;
  addedAt: string;
};

export type AssessmentKind = "exam" | "quiz" | "assignment" | "other";

/** A graded thing with a date: what the study plan is aimed at. */
export type ClassAssessment = {
  id: string;
  title: string;
  kind: AssessmentKind;
  /** ISO date or date-time; null when unknown. */
  dueAt: string | null;
  points?: number | null;
  /** Instructor's description (what it covers, format), plain text. */
  description?: string;
  /** canvas = imported, user = added or edited by the learner, guide = found in the syllabus by the study guide. */
  origin: "canvas" | "user" | "guide";
};

export type ClassInfo = {
  /** Class name as the learner knows it, e.g. "FIN 3010 Corporate Finance". */
  name: string;
  source: "canvas" | "manual" | "sample";
  canvas?: { baseUrl: string; courseId: number; courseCode?: string };
  importedAt: string;
  /**
   * False while the learner is still adding material and checking dates;
   * planning (study guide → curriculum) starts once they say it's ready.
   */
  ready: boolean;
};

/** Saved in the course folder as class/materials.json. */
export type ClassMaterials = { materials: ClassMaterial[]; assessments: ClassAssessment[] };

export const MAX_MATERIAL_CHARS = 200_000;

export const ASSESSMENT_KINDS = ["exam", "quiz", "assignment", "other"] as const;

/** Schema the model fills when writing the study guide from the class material. */
export const StudyGuideSchema = z.object({
  overview: z.string().describe("2-4 sentences: what this class is about and what the upcoming assessments demand"),
  assessments: z
    .array(
      z.object({
        id: z.string().describe("The id of the listed assessment it matches, or a new id like g1 for one found only in the syllabus or announcements"),
        title: z.string(),
        kind: z.enum(ASSESSMENT_KINDS),
        date: z.string().describe("YYYY-MM-DD if known from the material, otherwise empty string"),
        weight: z.string().describe("Share of the grade or points if stated, otherwise empty string"),
        format: z.string().describe("What to expect: question types, length, calculator/formula sheet rules, open or closed book. Empty string if unknown"),
        covers: z.array(z.string()).describe("Ids of the topics (t1, t2...) this assessment covers"),
      }),
    )
    .describe("Every graded quiz, exam and major assignment you can find, in date order"),
  topics: z
    .array(
      z.object({
        id: z.string().describe("t1, t2, ..."),
        name: z.string(),
        importance: z.enum(["high", "medium", "low"]).describe("high = heavily tested or emphasised by the instructor"),
        summary: z.string().describe("The idea in 2-3 sentences, in the instructor's own terms and notation"),
        keyPoints: z.array(z.string()).describe("3-8 things a student must know or be able to do for the assessments"),
        formulas: z.array(z.string()).describe("Formulas, definitions or rules to memorise, exactly as the class writes them. Empty if none"),
        pitfalls: z.array(z.string()).describe("Mistakes students commonly make on this, or that the instructor warns about"),
        sources: z.array(z.string()).describe("Titles of the class materials this topic comes from"),
      }),
    )
    .describe("The testable topics, in the order the class teaches them"),
  gaps: z.array(z.string()).describe("Things the assessments seem to need that the material provided doesn't cover, or questions to ask the instructor"),
});
export type StudyGuide = z.infer<typeof StudyGuideSchema>;

/** Saved as class/guide.json. */
export type SavedStudyGuide = StudyGuide & { createdAt: string };
