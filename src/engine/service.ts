import { randomUUID } from "node:crypto";
import type { Storage } from "../storage/storage";
import type { LLM, UsageSink } from "./llm";
import { emptyLedger, recordUsage, type UsageLedger, type UsagePurpose } from "./usage";
import {
  CHECK_SYSTEM,
  CURRICULUM_SYSTEM,
  REVISE_SYSTEM,
  checkUser,
  reviseUser,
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
import { demonstratedObjectives } from "./markers";
import { repairCurriculum } from "./validate";
import {
  allUnits,
  applyPractice,
  applyReview,
  applyTestOut,
  courseStats,
  curriculumToMarkdown,
  dueReviews,
  findUnit,
  gradePlacement,
  gradeUnitCheck,
  initialProgress,
  learningStats,
  migrateProgress,
  nextUnit,
  pickPractice,
  progressSummary,
  sessionMinutes,
} from "./scheduler";
import {
  CurriculumSchema,
  PlacementQuizSchema,
  SessionReviewSchema,
  UnitCheckSchema,
  type UnitCheck,
  type Curriculum,
  type Unit,
  PRACTICE_UNIT_ID,
  type Course,
  type CourseRequest,
  type PlacementAnswer,
  type Session,
  type SessionKind,
} from "./types";

export class NotFoundError extends Error {}
/** The request conflicts with work already in progress (e.g. two replies at once). */
export class ConflictError extends Error {}

const shortId = () => randomUUID().replace(/-/g, "").slice(0, 12);

/**
 * Application service: the whole learning loop.
 *   createCourse → (placement) → buildCurriculum → startSession ⇄ tutorReply → endSession
 */
export class NexEd {
  private locks = new Map<string, Promise<unknown>>();
  private activeReplies = new Set<string>();

  /** Serialise writes per course so concurrent requests can't clobber each other's files. */
  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }

  /** A usage sink that adds each call's tokens and cost to the course's usage.json. */
  private meter(learnerId: string, courseId: string, purpose: UsagePurpose): UsageSink {
    return (u) =>
      this.withLock(`${learnerId}/${courseId}/usage`, async () => {
        const ledger = (await this.storage.getDoc<UsageLedger>(learnerId, courseId, "usage")) ?? emptyLedger();
        await this.storage.saveDoc(learnerId, courseId, "usage", recordUsage(ledger, purpose, u));
      }).catch((e) => console.error("[nexed] failed to record usage", e));
  }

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
      const quiz = await this.llm.structured({ system: PLACEMENT_SYSTEM, user: placementUser(request), schema: PlacementQuizSchema, effort: "medium", onUsage: this.meter(learnerId, course.id, "placement") });
      await this.storage.savePlacement(learnerId, course.id, { quiz });
    }
    return course;
  }

  submitPlacement(learnerId: string, courseId: string, answers: PlacementAnswer[]) {
    return this.withLock(`${learnerId}/${courseId}`, () => this.submitPlacementLocked(learnerId, courseId, answers));
  }

  private async submitPlacementLocked(learnerId: string, courseId: string, answers: PlacementAnswer[]) {
    const placement = await this.storage.getPlacement(learnerId, courseId);
    if (!placement) throw new NotFoundError("No placement quiz for this course");
    const results = gradePlacement(placement.quiz, answers);
    await this.storage.savePlacement(learnerId, courseId, { ...placement, results });
    const course = await this.mustCourse(learnerId, courseId);
    await this.storage.saveCourse({ ...course, status: "planning", updatedAt: new Date().toISOString() });
    return results;
  }

  buildCurriculum(learnerId: string, courseId: string) {
    return this.withLock(`${learnerId}/${courseId}`, () => this.buildCurriculumLocked(learnerId, courseId));
  }

  private async buildCurriculumLocked(learnerId: string, courseId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    // Idempotent: a double click or retry after success returns the existing plan.
    const existing = await this.storage.getCurriculum(learnerId, courseId);
    if (existing && course.status !== "planning" && course.status !== "placement") return existing;
    const placement = await this.storage.getPlacement(learnerId, courseId);
    const curriculum = await this.llm.structured({
      system: CURRICULUM_SYSTEM,
      user: curriculumUser(course.request, placement?.results),
      schema: CurriculumSchema,
      effort: "high",
      onUsage: this.meter(learnerId, courseId, "curriculum"),
    });
    const { repairs } = repairCurriculum(curriculum);
    if (repairs.length) console.warn(`[nexed] repaired curriculum for ${courseId}:`, repairs);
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
        return {
          course,
          title: curriculum?.title ?? course.request.topic,
          stats: curriculum && progress ? courseStats(curriculum, progress) : null,
          reviewsDue: curriculum && progress ? dueReviews(curriculum, progress).length : 0,
          nextUnit: curriculum && progress ? (nextUnit(curriculum, progress)?.title ?? null) : null,
        };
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
            practiceAvailable: pickPractice(curriculum, progress).length > 0,
            reviews: dueReviews(curriculum, progress).map((r) => ({ unitId: r.unit.id, objectiveIds: r.objectiveIds })),
            stats: courseStats(curriculum, progress),
            usage: (await this.storage.getDoc<UsageLedger>(learnerId, courseId, "usage")) ?? emptyLedger(),
            learning: learningStats(curriculum, progress, await this.storage.listSessions(learnerId, courseId), course.request.hoursPerWeek),
          }
        : null;
    const profile = curriculum ? await this.storage.getProfile(learnerId, courseId) : "";
    return { course, curriculum, progress, placement: safePlacement, plan, profile };
  }

  async startSession(learnerId: string, courseId: string, unitId: string, kind: SessionKind): Promise<Session> {
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const progress = await this.storage.getProgress(learnerId, courseId);
    if (kind === "practice") unitId = PRACTICE_UNIT_ID;
    const unit = kind === "practice" ? null : findUnit(curriculum, unitId);
    if ((kind !== "practice" && !unit) || !progress) throw new NotFoundError("Unit not found");
    // Resume an unfinished session on the same unit instead of starting over.
    const open = (await this.storage.listSessions(learnerId, courseId)).filter((s) => !s.endedAt && s.unitId === unitId && s.kind === kind).pop();
    if (open && Date.now() - lastActivity(open) < STALE_MS) return open;
    let objectiveIds = unit ? unit.objectives.map((o) => o.id) : pickPractice(curriculum, progress);
    if (kind === "practice" && objectiveIds.length === 0) throw new NotFoundError("Finish at least one unit before practising.");
    if (kind === "review") {
      const due = dueReviews(curriculum, progress).find((d) => d.unit.id === unitId);
      if (due) objectiveIds = due.objectiveIds;
    }
    const session: Session = { id: shortId(), courseId, unitId, kind, objectiveIds, turns: [], startedAt: new Date().toISOString(), endedAt: null };
    await this.storage.saveSession(learnerId, session);
    if (unit && progress.units[unitId]?.status === "not_started") {
      progress.units[unitId].status = "in_progress";
      await this.storage.saveProgress(learnerId, courseId, progress);
    }
    return session;
  }

  /** Archive or restore a course. Archiving only hides it; the memory folder is kept. */
  setArchived(learnerId: string, courseId: string, archived: boolean) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const course = await this.mustCourse(learnerId, courseId);
      const updated = { ...course, archived, updatedAt: new Date().toISOString() };
      await this.storage.saveCourse(updated);
      return updated;
    });
  }

  /** The human-readable memory folder files, for the "memory" page. */
  async memory(learnerId: string, courseId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    return {
      topic: course.request.topic,
      profile: await this.storage.getProfile(learnerId, courseId),
      journal: await this.storage.getJournal(learnerId, courseId),
      curriculum: curriculumToMarkdown(curriculum),
    };
  }

  /** Write a quick check the learner can pass to skip a unit they already know. */
  async startTestOut(learnerId: string, courseId: string, unitId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const unit = findUnit(curriculum, unitId);
    if (!unit) throw new NotFoundError("Unit not found");
    const check = await this.llm.structured({ system: CHECK_SYSTEM, user: checkUser(course.request, unit), schema: UnitCheckSchema, effort: "medium", onUsage: this.meter(learnerId, courseId, "check") });
    await this.storage.saveDoc(learnerId, courseId, `checks/${unitId}`, check);
    // Answer keys stay on the server.
    return { unit: { id: unit.id, title: unit.title }, questions: check.questions.map(({ correctIndex: _c, objectiveId: _o, ...q }) => q) };
  }

  submitTestOut(learnerId: string, courseId: string, unitId: string, answers: PlacementAnswer[]) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      const unit = findUnit(curriculum, unitId);
      const check = await this.storage.getDoc<UnitCheck>(learnerId, courseId, `checks/${unitId}`);
      if (!unit || !check) throw new NotFoundError("No check found for this unit");
      const result = gradeUnitCheck(check, answers, unit);
      const progress = (await this.storage.getProgress(learnerId, courseId))!;
      await this.storage.saveProgress(learnerId, courseId, applyTestOut(progress, unit, result));
      await this.storage.appendJournal(
        learnerId,
        courseId,
        `## ${new Date().toISOString().slice(0, 10)} · Test-out: ${unit.title}

Score ${Math.round(result.score * 100)}%: ${result.passed ? "passed, unit skipped (review scheduled)" : "not passed, unit stays in the plan"}.${result.missed.length ? ` Missed: ${result.missed.join(", ")}.` : ""}`,
      );
      return { ...result, missedText: unit.objectives.filter((o) => result.missed.includes(o.id)).map((o) => o.text) };
    });
  }

  /** Rewrite the plan from the learner's feedback, keeping progress for everything that survives. */
  revisePlan(learnerId: string, courseId: string, feedback: string) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const course = await this.mustCourse(learnerId, courseId);
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      const progress = (await this.storage.getProgress(learnerId, courseId))!;
      const revised = await this.llm.structured({
        system: REVISE_SYSTEM,
        user: reviseUser(course.request, curriculum, progressSummary(curriculum, progress), feedback),
        schema: CurriculumSchema,
        effort: "high",
        onUsage: this.meter(learnerId, courseId, "revision"),
      });
      const { repairs } = repairCurriculum(revised);
      if (repairs.length) console.warn(`[nexed] repaired revised curriculum for ${courseId}:`, repairs);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      await this.storage.saveDoc(learnerId, courseId, `history/curriculum-${stamp}`, curriculum);
      await this.storage.saveCurriculum(learnerId, courseId, revised);
      await this.storage.saveProgress(learnerId, courseId, migrateProgress(progress, revised));
      await this.storage.appendJournal(learnerId, courseId, `## ${stamp.slice(0, 10)} · Plan revised

Feedback: ${feedback}

${revised.strategy}`);
      await this.storage.saveCourse({ ...course, status: "active", updatedAt: new Date().toISOString() });
      return revised;
    });
  }

  /** Session plus what the learning page needs to show: the unit, its objectives and live checklist. */
  async sessionView(learnerId: string, courseId: string, sessionId: string) {
    const session = await this.getSession(learnerId, courseId, sessionId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const unit = sessionUnit(curriculum, session);
    if (!unit) throw new NotFoundError("Unit not found");
    return {
      session,
      unit: { id: unit.id, title: unit.title, summary: unit.summary },
      objectives: unit.objectives.filter((o) => session.objectiveIds.includes(o.id)),
      demonstrated: demonstratedObjectives(session.turns, session.objectiveIds),
    };
  }

  /**
   * Sessions the learner walked away from without pressing "End session" still
   * count: once idle for a while they are reviewed and saved automatically.
   */
  async finalizeStaleSessions(learnerId: string, courseId: string, now = Date.now()) {
    const stale = (await this.storage.listSessions(learnerId, courseId)).filter(
      (s) => !s.endedAt && now - lastActivity(s) >= STALE_MS && !this.activeReplies.has(`${learnerId}/${courseId}/${s.id}`),
    );
    let finalized = 0;
    for (const s of stale) {
      try {
        await this.endSession(learnerId, courseId, s.id);
        finalized++;
      } catch (e) {
        console.error(`[nexed] could not finalize session ${s.id}`, e);
      }
    }
    return finalized;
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
    const unit = sessionUnit(curriculum, session);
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

    const key = `${learnerId}/${courseId}/${sessionId}`;
    if (this.activeReplies.has(key)) throw new ConflictError("The tutor is still answering your last message.");
    this.activeReplies.add(key);
    let reply = "";
    try {
      for await (const chunk of this.llm.stream({ system: TUTOR_SYSTEM, messages: merged, onUsage: this.meter(learnerId, courseId, "tutor") })) {
        reply += chunk;
        yield chunk;
      }
    } finally {
      // Save even a partial reply (browser closed mid-stream, network error) so
      // the learner's message and whatever the tutor said are never lost.
      this.activeReplies.delete(key);
      if (reply.trim()) session.turns.push({ role: "assistant", content: reply, at: new Date().toISOString() });
      if (reply.trim() || learnerMessage?.trim()) await this.storage.saveSession(learnerId, session);
    }
  }

  /** Review the transcript, update mastery + schedule, profile and journal. */
  endSession(learnerId: string, courseId: string, sessionId: string) {
    return this.withLock(`${learnerId}/${courseId}`, () => this.endSessionLocked(learnerId, courseId, sessionId));
  }

  private async endSessionLocked(learnerId: string, courseId: string, sessionId: string) {
    if (this.activeReplies.has(`${learnerId}/${courseId}/${sessionId}`)) throw new ConflictError("Wait for the tutor to finish replying, then end the session.");
    const session = await this.getSession(learnerId, courseId, sessionId);
    if (session.endedAt) return { session, review: null };
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const progress = (await this.storage.getProgress(learnerId, courseId))!;
    const unit = sessionUnit(curriculum, session);
    if (!unit) throw new NotFoundError("Unit not found");
    session.endedAt = new Date().toISOString();

    const learnerSpoke = session.turns.some((t) => t.role === "user");
    if (!learnerSpoke) {
      await this.storage.saveSession(learnerId, session);
      return { session, review: null };
    }

    const review = await this.llm.structured({ system: REVIEW_SYSTEM, user: reviewUser(unit, session), schema: SessionReviewSchema, effort: "medium", onUsage: this.meter(learnerId, courseId, "review") });
    const updated =
      session.kind === "practice"
        ? applyPractice(progress, session.objectiveIds, review, sessionMinutes(session))
        : applyReview(progress, curriculum, unit.id, review, sessionMinutes(session));
    await this.storage.saveProgress(learnerId, courseId, updated);

    const profile = await this.storage.getProfile(learnerId, courseId);
    const newProfile = await this.llm.text({ system: PROFILE_SYSTEM, user: profileUser(profile, review.summary, review.strengths, review.misconceptions), onUsage: this.meter(learnerId, courseId, "profile") });
    if (newProfile.trim()) await this.storage.saveProfile(learnerId, courseId, newProfile.trim() + "\n");

    await this.storage.appendJournal(
      learnerId,
      courseId,
      [
        `## ${session.endedAt.slice(0, 10)} · ${{ review: "Review", practice: "Practice", learn: "Lesson" }[session.kind]}: ${unit.title}`,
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

/** The unit a session teaches; for practice, a mixed pseudo unit of the chosen objectives. */
function sessionUnit(curriculum: Curriculum, session: Session): Unit | undefined {
  if (session.kind !== "practice") return findUnit(curriculum, session.unitId);
  const byId = new Map(allUnits(curriculum).flatMap((u) => u.objectives.map((o) => [o.id, { ...o, text: `${o.text} (from: ${u.title})` }] as const)));
  return {
    id: PRACTICE_UNIT_ID,
    title: "Mixed practice",
    summary: "Varied problems across units you have studied",
    objectives: session.objectiveIds.map((id) => byId.get(id)).filter((o): o is NonNullable<typeof o> => !!o),
    prerequisites: [],
    estimatedMinutes: 30,
    priority: "core",
    alreadyKnown: false,
  };
}

/** Sessions idle this long are considered abandoned. */
export const STALE_MS = 2 * 60 * 60 * 1000;

function lastActivity(s: Session): number {
  const last = s.turns[s.turns.length - 1]?.at ?? s.startedAt;
  return new Date(last).getTime();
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
