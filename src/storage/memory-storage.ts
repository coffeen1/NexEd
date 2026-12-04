import type { Course, Curriculum, LearnerProfile, PlacementQuiz, PlacementResult, Progress, Session } from "../engine/types";
import type { Storage } from "./storage";

/**
 * In-memory Storage: for tests, evals and as the smallest reference
 * implementation of the port. Values are deep-copied in and out so callers
 * can't mutate stored state by accident (a database wouldn't let them either).
 * A Postgres implementation should behave exactly like this one; the shared
 * contract tests in tests/storage-contract.test.ts check that.
 */
export class MemoryStorage implements Storage {
  private docs = new Map<string, unknown>();
  private key = (learnerId: string, courseId: string, name: string) => `${learnerId}\u0000${courseId}\u0000${name}`;
  private get<T>(learnerId: string, courseId: string, name: string): T | null {
    const v = this.docs.get(this.key(learnerId, courseId, name));
    return v === undefined ? null : (structuredClone(v) as T);
  }
  private put(learnerId: string, courseId: string, name: string, value: unknown) {
    this.docs.set(this.key(learnerId, courseId, name), structuredClone(value));
  }

  async listCourses(learnerId: string): Promise<Course[]> {
    const prefix = `${learnerId}\u0000`;
    const out: Course[] = [];
    for (const [k, v] of this.docs) if (k.startsWith(prefix) && k.endsWith("\u0000course")) out.push(structuredClone(v) as Course);
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async getCourse(learnerId: string, courseId: string) {
    return this.get<Course>(learnerId, courseId, "course");
  }
  async saveCourse(course: Course) {
    this.put(course.learnerId, course.id, "course", course);
  }
  async getPlacement(learnerId: string, courseId: string) {
    return this.get<{ quiz: PlacementQuiz; results?: PlacementResult[] }>(learnerId, courseId, "placement");
  }
  async savePlacement(learnerId: string, courseId: string, data: { quiz: PlacementQuiz; results?: PlacementResult[] }) {
    this.put(learnerId, courseId, "placement", data);
  }
  async getCurriculum(learnerId: string, courseId: string) {
    return this.get<Curriculum>(learnerId, courseId, "curriculum");
  }
  async saveCurriculum(learnerId: string, courseId: string, curriculum: Curriculum) {
    this.put(learnerId, courseId, "curriculum", curriculum);
  }
  async getProgress(learnerId: string, courseId: string) {
    return this.get<Progress>(learnerId, courseId, "progress");
  }
  async saveProgress(learnerId: string, courseId: string, progress: Progress) {
    this.put(learnerId, courseId, "progress", progress);
  }
  async getProfile(learnerId: string, courseId: string) {
    return this.get<string>(learnerId, courseId, "profile") ?? "";
  }
  async saveProfile(learnerId: string, courseId: string, profile: LearnerProfile) {
    this.put(learnerId, courseId, "profile", profile);
  }
  async getSession(learnerId: string, courseId: string, sessionId: string) {
    return this.get<Session>(learnerId, courseId, `sessions/${sessionId}`);
  }
  async saveSession(learnerId: string, session: Session) {
    this.put(learnerId, session.courseId, `sessions/${session.id}`, session);
  }
  async listSessions(learnerId: string, courseId: string) {
    const prefix = this.key(learnerId, courseId, "sessions/");
    const out: Session[] = [];
    for (const [k, v] of this.docs) if (k.startsWith(prefix)) out.push(structuredClone(v) as Session);
    return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }
  async appendJournal(learnerId: string, courseId: string, markdown: string) {
    const prev = this.get<string>(learnerId, courseId, "journal") ?? "";
    this.put(learnerId, courseId, "journal", (prev || "# Learning journal\n") + "\n" + markdown.trim() + "\n");
  }
  async getJournal(learnerId: string, courseId: string) {
    return this.get<string>(learnerId, courseId, "journal") ?? "";
  }
  async getDoc<T>(learnerId: string, courseId: string, name: string) {
    return this.get<T>(learnerId, courseId, `doc:${name}`);
  }
  async saveDoc(learnerId: string, courseId: string, name: string, value: unknown) {
    this.put(learnerId, courseId, `doc:${name}`, value);
  }
}
