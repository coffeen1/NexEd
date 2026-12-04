import { randomUUID } from "node:crypto";
import type { Storage } from "../storage/storage";
import type { LLM } from "./llm";
import {
  CURRICULUM_SYSTEM,
  PLACEMENT_SYSTEM,
  PROFILE_SYSTEM,
  REVIEW_SYSTEM,
  TUTOR_SYSTEM,
  curriculumUser,
  placementUser,
  profileUser,
  reviewUser,
  tutorContext,
} from "./prompts";
import { applyReview, courseStats, dueReviews, findUnit, gradePlacement, initialProgress, nextUnit } from "./scheduler";
import {
  CurriculumSchema,
  PlacementQuizSchema,
  SessionReviewSchema,
  type Course,
  type CourseRequest,
  type PlacementAnswer,
  type Session,
  type SessionKind,
} from "./types";

export class NotFoundError extends Error {}

const shortId = () => randomUUID().replace(/-/g, "").slice(0, 12);

/**
 * Application service: the whole learning loop.
 *   createCourse → (placement) → buildCurriculum → startSession ⇄ tutorReply → endSession
 */
export class NexEd {
  constructor(
    private readonly storage: Storage,
    private readonly llm: LLM,
  ) {}

  private async mustCourse(learnerId: string, courseId: string) {
    const course = await this.storage.getCourse(learnerId, courseId);
    if (!course) throw new NotFoundError("Course not found");
    return course;
  }

  private async mustCurriculum(learnerId: string, courseId: string) {
    const c = await this.storage.getCurriculum(learnerId, courseId);
    if (!c) throw new NotFoundError("Curriculum not built yet");
    return c;
  }

  async createCourse(learnerId: string, request: CourseRequest, withPlacement: boolean): Promise<Course> {
    const now = new Date().toISOString();
    const course: Course = { id: shortId(), learnerId, request, status: withPlacement ? "placement" : "planning", createdAt: now, updatedAt: now };
    await this.storage.saveCourse(course);
    if (withPlacement) {
      const quiz = await this.llm.structured({ system: PLACEMENT_SYSTEM, user: placementUser(request), schema: PlacementQuizSchema, effort: "medium" });
      await this.storage.savePlacement(learnerId, course.id, { quiz });
    }
    return course;
  }

  async submitPlacement(learnerId: string, courseId: string, answers: PlacementAnswer[]) {
    const placement = await this.storage.getPlacement(learnerId, courseId);
    if (!placement) throw new NotFoundError("No placement quiz for this course");
    const results = gradePlacement(placement.quiz, answers);
    await this.storage.savePlacement(learnerId, courseId, { ...placement, results });
    const course = await this.mustCourse(learnerId, courseId);
    await this.storage.saveCourse({ ...course, status: "planning", updatedAt: new Date().toISOString() });
    return results;
  }

  async buildCurriculum(learnerId: string, courseId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const placement = await this.storage.getPlacement(learnerId, courseId);
    const curriculum = await this.llm.structured({
      system: CURRICULUM_SYSTEM,
      user: curriculumUser(course.request, placement?.results),
      schema: CurriculumSchema,
      effort: "high",
    });
    sanitizeCurriculum(curriculum);
    await this.storage.saveCurriculum(learnerId, courseId, curriculum);
    await this.storage.saveProgress(learnerId, courseId, initialProgress(curriculum));
    await this.storage.saveProfile(
      learnerId,
      courseId,
      `# Learner profile\n\n- Goal: ${course.request.goal || "not stated"}\n- Self-reported start: ${course.request.currentLevel}; target: ${course.request.targetLevel}\n`,
    );
    await this.storage.saveCourse({ ...course, status: "active", updatedAt: new Date().toISOString() });
    return curriculum;
  }

  async listCourses(learnerId: string) {
    const courses = await this.storage.listCourses(learnerId);
    return Promise.all(
      courses.map(async (course) => {
        const curriculum = await this.storage.getCurriculum(learnerId, course.id);
        const progress = await this.storage.getProgress(learnerId, course.id);
        return { course, title: curriculum?.title ?? course.request.topic, stats: curriculum && progress ? courseStats(curriculum, progress) : null };
      }),
    );
  }

  async overview(learnerId: string, courseId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.storage.getCurriculum(learnerId, courseId);
    const progress = await this.storage.getProgress(learnerId, courseId);
    const placement = await this.storage.getPlacement(learnerId, courseId);
    // Never send answer keys to the browser before the quiz is graded.
    const safePlacement = placement && {
      results: placement.results,
      questions: placement.quiz.questions.map(({ correctIndex: _c, ...q }) => q),
    };
    const plan =
      curriculum && progress
        ? {
            next: nextUnit(curriculum, progress)?.id ?? null,
            reviews: dueReviews(curriculum, progress).map((r) => ({ unitId: r.unit.id, objectiveIds: r.objectiveIds })),
            stats: courseStats(curriculum, progress),
          }
        : null;
    const profile = curriculum ? await this.storage.getProfile(learnerId, courseId) : "";
    return { course, curriculum, progress, placement: safePlacement, plan, profile };
  }

  async startSession(learnerId: string, courseId: string, unitId: string, kind: SessionKind): Promise<Session> {
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const progress = await this.storage.getProgress(learnerId, courseId);
    const unit = findUnit(curriculum, unitId);
    if (!unit || !progress) throw new NotFoundError("Unit not found");
    let objectiveIds = unit.objectives.map((o) => o.id);
    if (kind === "review") {
      const due = dueReviews(curriculum, progress).find((d) => d.unit.id === unitId);
      if (due) objectiveIds = due.objectiveIds;
    }
    const session: Session = { id: shortId(), courseId, unitId, kind, objectiveIds, turns: [], startedAt: new Date().toISOString(), endedAt: null };
    await this.storage.saveSession(learnerId, session);
    if (progress.units[unitId]?.status === "not_started") {
      progress.units[unitId].status = "in_progress";
      await this.storage.saveProgress(learnerId, courseId, progress);
    }
    return session;
  }

  async getSession(learnerId: string, courseId: string, sessionId: string) {
    const s = await this.storage.getSession(learnerId, courseId, sessionId);
    if (!s) throw new NotFoundError("Session not found");
    return s;
  }

  /**
   * Add the learner's message (or none, to get the tutor's opening) and stream
   * the tutor's reply. The full reply is saved when the stream finishes.
   */
  async *tutorReply(learnerId: string, courseId: string, sessionId: string, learnerMessage: string | null): AsyncGenerator<string> {
    const session = await this.getSession(learnerId, courseId, sessionId);
    if (session.endedAt) throw new Error("This session has ended");
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const progress = (await this.storage.getProgress(learnerId, courseId))!;
    const unit = findUnit(curriculum, session.unitId);
    if (!unit) throw new NotFoundError("Unit not found");
    const profile = await this.storage.getProfile(learnerId, courseId);
    const journal = await this.storage.getJournal(learnerId, courseId);

    if (learnerMessage?.trim()) session.turns.push({ role: "user", content: learnerMessage.trim(), at: new Date().toISOString() });
    else if (session.turns.length > 0) throw new Error("Empty message");

    const context = tutorContext({ request: course.request, curriculum, progress, unit, session, profile, journalTail: journal.slice(-3000) });
    // The first user message carries the course state; the conversation follows.
    const messages = [{ role: "user" as const, content: context }, ...session.turns.map((t) => ({ role: t.role, content: t.content }))];
    // The API requires alternating roles; merge the context with the first learner turn if needed.
    const merged = mergeConsecutive(messages);

    let reply = "";
    for await (const chunk of this.llm.stream({ system: TUTOR_SYSTEM, messages: merged })) {
      reply += chunk;
      yield chunk;
    }
    session.turns.push({ role: "assistant", content: reply, at: new Date().toISOString() });
    await this.storage.saveSession(learnerId, session);
  }

  /** Review the transcript, update mastery + schedule, profile and journal. */
  async endSession(learnerId: string, courseId: string, sessionId: string) {
    const session = await this.getSession(learnerId, courseId, sessionId);
    if (session.endedAt) return { session, review: null };
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const progress = (await this.storage.getProgress(learnerId, courseId))!;
    const unit = findUnit(curriculum, session.unitId)!;
    session.endedAt = new Date().toISOString();

    const learnerSpoke = session.turns.some((t) => t.role === "user");
    if (!learnerSpoke) {
      await this.storage.saveSession(learnerId, session);
      return { session, review: null };
    }

    const review = await this.llm.structured({ system: REVIEW_SYSTEM, user: reviewUser(unit, session), schema: SessionReviewSchema, effort: "medium" });
    const minutes = (new Date(session.endedAt).getTime() - new Date(session.startedAt).getTime()) / 60000;
    const updated = applyReview(progress, curriculum, unit.id, review, Math.min(minutes, 240));
    await this.storage.saveProgress(learnerId, courseId, updated);

    const profile = await this.storage.getProfile(learnerId, courseId);
    const newProfile = await this.llm.text({ system: PROFILE_SYSTEM, user: profileUser(profile, review.summary, review.strengths, review.misconceptions) });
    if (newProfile.trim()) await this.storage.saveProfile(learnerId, courseId, newProfile.trim() + "\n");

    await this.storage.appendJournal(
      learnerId,
      courseId,
      [
        `## ${session.endedAt.slice(0, 10)} · ${session.kind === "review" ? "Review" : "Lesson"}: ${unit.title}`,
        "",
        review.summary,
        "",
        ...review.objectives.map((o) => `- ${o.id}: mastery ${o.mastery.toFixed(2)} (${o.evidence})`),
        review.misconceptions.length ? `\nOpen misconceptions: ${review.misconceptions.join("; ")}` : "",
        `\nNext: ${review.nextFocus}`,
      ].join("\n"),
    );
    await this.storage.saveSession(learnerId, session);
    const course = await this.mustCourse(learnerId, courseId);
    const allDone = Object.values(updated.units).every((u) => u.status === "completed" || u.status === "skipped");
    await this.storage.saveCourse({ ...course, status: allDone ? "completed" : "active", updatedAt: new Date().toISOString() });
    return { session, review };
  }
}

function mergeConsecutive(messages: { role: "user" | "assistant"; content: string }[]) {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ ...m });
  }
  return out;
}

/** Drop dangling prerequisite ids and self/forward references the model may emit. */
export function sanitizeCurriculum(c: { modules: { units: { id: string; prerequisites: string[] }[] }[] }) {
  const seen = new Set<string>();
  for (const m of c.modules) {
    for (const u of m.units) {
      u.prerequisites = [...new Set(u.prerequisites)].filter((p) => seen.has(p));
      seen.add(u.id);
    }
  }
}
