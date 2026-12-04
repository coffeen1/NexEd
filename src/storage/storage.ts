import type { Course, Curriculum, LearnerProfile, PlacementQuiz, PlacementResult, Progress, Session } from "../engine/types";

/**
 * Persistence port. The self-hosted build uses FileStorage (a plain "memory
 * folder" per course). A hosted service can implement this same interface on
 * Postgres/S3 without touching the engine or UI.
 */
export interface Storage {
  listCourses(learnerId: string): Promise<Course[]>;
  getCourse(learnerId: string, courseId: string): Promise<Course | null>;
  saveCourse(course: Course): Promise<void>;

  getPlacement(learnerId: string, courseId: string): Promise<{ quiz: PlacementQuiz; results?: PlacementResult[] } | null>;
  savePlacement(learnerId: string, courseId: string, data: { quiz: PlacementQuiz; results?: PlacementResult[] }): Promise<void>;

  getCurriculum(learnerId: string, courseId: string): Promise<Curriculum | null>;
  saveCurriculum(learnerId: string, courseId: string, curriculum: Curriculum): Promise<void>;

  getProgress(learnerId: string, courseId: string): Promise<Progress | null>;
  saveProgress(learnerId: string, courseId: string, progress: Progress): Promise<void>;

  getProfile(learnerId: string, courseId: string): Promise<LearnerProfile>;
  saveProfile(learnerId: string, courseId: string, profile: LearnerProfile): Promise<void>;

  getSession(learnerId: string, courseId: string, sessionId: string): Promise<Session | null>;
  saveSession(learnerId: string, session: Session): Promise<void>;
  listSessions(learnerId: string, courseId: string): Promise<Session[]>;
  /** Append a human-readable note to the course journal (sessions/notes). */
  appendJournal(learnerId: string, courseId: string, markdown: string): Promise<void>;
  getJournal(learnerId: string, courseId: string): Promise<string>;
  /** Extra JSON documents in the course folder, keyed by a relative name like "checks/m1u1". */
  getDoc<T>(learnerId: string, courseId: string, name: string): Promise<T | null>;
  saveDoc(learnerId: string, courseId: string, name: string, value: unknown): Promise<void>;
}
