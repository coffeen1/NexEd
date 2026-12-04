import { promises as fs } from "node:fs";
import path from "node:path";
import { curriculumToMarkdown } from "../engine/scheduler";
import type { Course, Curriculum, LearnerProfile, PlacementQuiz, PlacementResult, Progress, Session } from "../engine/types";
import type { Storage } from "./storage";

/**
 * The learner "memory folder". Layout per course:
 *
 *   <root>/learners/<learnerId>/courses/<courseId>/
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
export class FileStorage implements Storage {
  constructor(private readonly root: string) {}

  private safe(id: string): string {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error(`Invalid id: ${id}`);
    return id;
  }

  private courseDir(learnerId: string, courseId: string) {
    return path.join(this.root, "learners", this.safe(learnerId), "courses", this.safe(courseId));
  }

  private async readJson<T>(file: string): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(file, "utf8")) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  private async readText(file: string): Promise<string> {
    try {
      return await fs.readFile(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw e;
    }
  }

  /** Write via temp file + rename so a crash never leaves half a file. */
  private async write(file: string, data: string) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, data, "utf8");
    await fs.rename(tmp, file);
  }

  private writeJson(file: string, value: unknown) {
    return this.write(file, JSON.stringify(value, null, 2) + "\n");
  }

  async listCourses(learnerId: string): Promise<Course[]> {
    const dir = path.join(this.root, "learners", this.safe(learnerId), "courses");
    let ids: string[] = [];
    try {
      ids = await fs.readdir(dir);
    } catch {
      return [];
    }
    const courses = await Promise.all(ids.map((id) => this.readJson<Course>(path.join(dir, id, "course.json"))));
    return courses.filter((c): c is Course => !!c).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getCourse(learnerId: string, courseId: string) {
    return this.readJson<Course>(path.join(this.courseDir(learnerId, courseId), "course.json"));
  }

  saveCourse(course: Course) {
    return this.writeJson(path.join(this.courseDir(course.learnerId, course.id), "course.json"), course);
  }

  getPlacement(learnerId: string, courseId: string) {
    return this.readJson<{ quiz: PlacementQuiz; results?: PlacementResult[] }>(
      path.join(this.courseDir(learnerId, courseId), "placement.json"),
    );
  }

  savePlacement(learnerId: string, courseId: string, data: { quiz: PlacementQuiz; results?: PlacementResult[] }) {
    return this.writeJson(path.join(this.courseDir(learnerId, courseId), "placement.json"), data);
  }

  getCurriculum(learnerId: string, courseId: string) {
    return this.readJson<Curriculum>(path.join(this.courseDir(learnerId, courseId), "curriculum.json"));
  }

  async saveCurriculum(learnerId: string, courseId: string, curriculum: Curriculum) {
    const dir = this.courseDir(learnerId, courseId);
    await this.writeJson(path.join(dir, "curriculum.json"), curriculum);
    await this.write(path.join(dir, "curriculum.md"), curriculumToMarkdown(curriculum));
  }

  getProgress(learnerId: string, courseId: string) {
    return this.readJson<Progress>(path.join(this.courseDir(learnerId, courseId), "progress.json"));
  }

  saveProgress(learnerId: string, courseId: string, progress: Progress) {
    return this.writeJson(path.join(this.courseDir(learnerId, courseId), "progress.json"), progress);
  }

  getProfile(learnerId: string, courseId: string) {
    return this.readText(path.join(this.courseDir(learnerId, courseId), "profile.md"));
  }

  saveProfile(learnerId: string, courseId: string, profile: LearnerProfile) {
    return this.write(path.join(this.courseDir(learnerId, courseId), "profile.md"), profile);
  }

  getSession(learnerId: string, courseId: string, sessionId: string) {
    return this.readJson<Session>(path.join(this.courseDir(learnerId, courseId), "sessions", `${this.safe(sessionId)}.json`));
  }

  saveSession(learnerId: string, session: Session) {
    return this.writeJson(
      path.join(this.courseDir(learnerId, session.courseId), "sessions", `${this.safe(session.id)}.json`),
      session,
    );
  }

  async listSessions(learnerId: string, courseId: string): Promise<Session[]> {
    const dir = path.join(this.courseDir(learnerId, courseId), "sessions");
    let files: string[] = [];
    try {
      files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const sessions = await Promise.all(files.map((f) => this.readJson<Session>(path.join(dir, f))));
    return sessions.filter((s): s is Session => !!s).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  async appendJournal(learnerId: string, courseId: string, markdown: string) {
    const file = path.join(this.courseDir(learnerId, courseId), "journal.md");
    const prev = await this.readText(file);
    await this.write(file, (prev || "# Learning journal\n") + "\n" + markdown.trim() + "\n");
  }

  private docPath(learnerId: string, courseId: string, name: string) {
    const parts = name.split("/").map((p) => this.safe(p));
    return path.join(this.courseDir(learnerId, courseId), ...parts) + ".json";
  }

  getDoc<T>(learnerId: string, courseId: string, name: string) {
    return this.readJson<T>(this.docPath(learnerId, courseId, name));
  }

  saveDoc(learnerId: string, courseId: string, name: string, value: unknown) {
    return this.writeJson(this.docPath(learnerId, courseId, name), value);
  }

  getJournal(learnerId: string, courseId: string) {
    return this.readText(path.join(this.courseDir(learnerId, courseId), "journal.md"));
  }
}
