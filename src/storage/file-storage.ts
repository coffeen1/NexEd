import { curriculumToMarkdown } from "../engine/scheduler";
import type { Course, Curriculum, LearnerProfile, PlacementQuiz, PlacementResult, Progress, Session } from "../engine/types";
import { FsDocStore, type DocStore } from "./doc-store";
import type { Storage } from "./storage";

/**
 * The learner "memory folder", on any DocStore (local disk or Vercel Blob).
 * Layout per course:
 *
 *   learners/<learnerId>/courses/<courseId>/
 *     course.json        request + status
 *     placement.json     placement quiz and graded results
 *     curriculum.json    the plan (machine readable)
 *     curriculum.md      the plan (human readable)
 *     progress.json      mastery + spaced-repetition schedule per objective
 *     profile.md         what the tutor knows about how this learner learns
 *     journal.md         one entry per finished session
 *     sessions/<id>.json full transcripts
 *     checks/<unit>.json test-out quizzes
 *     history/*.json     earlier versions of the curriculum
 *     events.json        attempt-level learning events (training data for the learner model)
 *     strategy.json      teaching-strategy evidence: what has helped this learner recall later
 *     lesson-plans/<unit>.json  hidden, verified answer keys the tutor teaches from
 */
export class FolderStorage implements Storage {
  constructor(private readonly docs: DocStore) {}

  private safe(id: string): string {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error(`Invalid id: ${id}`);
    return id;
  }

  private coursesDir(learnerId: string) {
    return `learners/${this.safe(learnerId)}/courses`;
  }

  private courseDir(learnerId: string, courseId: string) {
    return `${this.coursesDir(learnerId)}/${this.safe(courseId)}`;
  }

  private async readJson<T>(key: string): Promise<T | null> {
    const text = await this.docs.read(key);
    return text === null ? null : (JSON.parse(text) as T);
  }

  private async readText(key: string): Promise<string> {
    return (await this.docs.read(key)) ?? "";
  }

  private write(key: string, data: string) {
    return this.docs.write(key, data);
  }

  private writeJson(key: string, value: unknown) {
    return this.write(key, JSON.stringify(value, null, 2) + "\n");
  }

  async listCourses(learnerId: string): Promise<Course[]> {
    const dir = this.coursesDir(learnerId);
    const ids = await this.docs.list(dir);
    const courses = await Promise.all(ids.map((id) => this.readJson<Course>(`${dir}/${id}/course.json`)));
    return courses.filter((c): c is Course => !!c).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getCourse(learnerId: string, courseId: string) {
    return this.readJson<Course>(`${this.courseDir(learnerId, courseId)}/course.json`);
  }

  saveCourse(course: Course) {
    return this.writeJson(`${this.courseDir(course.learnerId, course.id)}/course.json`, course);
  }

  getPlacement(learnerId: string, courseId: string) {
    return this.readJson<{ quiz: PlacementQuiz; results?: PlacementResult[] }>(`${this.courseDir(learnerId, courseId)}/placement.json`);
  }

  savePlacement(learnerId: string, courseId: string, data: { quiz: PlacementQuiz; results?: PlacementResult[] }) {
    return this.writeJson(`${this.courseDir(learnerId, courseId)}/placement.json`, data);
  }

  getCurriculum(learnerId: string, courseId: string) {
    return this.readJson<Curriculum>(`${this.courseDir(learnerId, courseId)}/curriculum.json`);
  }

  async saveCurriculum(learnerId: string, courseId: string, curriculum: Curriculum) {
    const dir = this.courseDir(learnerId, courseId);
    await this.writeJson(`${dir}/curriculum.json`, curriculum);
    await this.write(`${dir}/curriculum.md`, curriculumToMarkdown(curriculum));
  }

  getProgress(learnerId: string, courseId: string) {
    return this.readJson<Progress>(`${this.courseDir(learnerId, courseId)}/progress.json`);
  }

  saveProgress(learnerId: string, courseId: string, progress: Progress) {
    return this.writeJson(`${this.courseDir(learnerId, courseId)}/progress.json`, progress);
  }

  getProfile(learnerId: string, courseId: string) {
    return this.readText(`${this.courseDir(learnerId, courseId)}/profile.md`);
  }

  saveProfile(learnerId: string, courseId: string, profile: LearnerProfile) {
    return this.write(`${this.courseDir(learnerId, courseId)}/profile.md`, profile);
  }

  getSession(learnerId: string, courseId: string, sessionId: string) {
    return this.readJson<Session>(`${this.courseDir(learnerId, courseId)}/sessions/${this.safe(sessionId)}.json`);
  }

  saveSession(learnerId: string, session: Session) {
    return this.writeJson(`${this.courseDir(learnerId, session.courseId)}/sessions/${this.safe(session.id)}.json`, session);
  }

  async listSessions(learnerId: string, courseId: string): Promise<Session[]> {
    const dir = `${this.courseDir(learnerId, courseId)}/sessions`;
    const files = (await this.docs.list(dir)).filter((f) => f.endsWith(".json"));
    const sessions = await Promise.all(files.map((f) => this.readJson<Session>(`${dir}/${f}`)));
    return sessions.filter((s): s is Session => !!s).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  async appendJournal(learnerId: string, courseId: string, markdown: string) {
    const key = `${this.courseDir(learnerId, courseId)}/journal.md`;
    const prev = await this.readText(key);
    await this.write(key, (prev || "# Learning journal\n") + "\n" + markdown.trim() + "\n");
  }

  private docPath(learnerId: string, courseId: string, name: string) {
    const parts = name.split("/").map((p) => this.safe(p));
    return `${this.courseDir(learnerId, courseId)}/${parts.join("/")}.json`;
  }

  getDoc<T>(learnerId: string, courseId: string, name: string) {
    return this.readJson<T>(this.docPath(learnerId, courseId, name));
  }

  saveDoc(learnerId: string, courseId: string, name: string, value: unknown) {
    return this.writeJson(this.docPath(learnerId, courseId, name), value);
  }

  getJournal(learnerId: string, courseId: string) {
    return this.readText(`${this.courseDir(learnerId, courseId)}/journal.md`);
  }
}

/** The self-hosted default: the memory folder as plain files under `root`. */
export class FileStorage extends FolderStorage {
  constructor(root: string) {
    super(new FsDocStore(root));
  }
}
