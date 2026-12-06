import { randomUUID } from "node:crypto";
import type { Storage } from "../storage/storage";
import { InProcessLocks, type Locks } from "../platform/locks";
import { Unlimited, type Entitlements } from "../platform/entitlements";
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
  placementUser,
  profileUser,
  reviewUser,
  tutorContext,
} from "./prompts";
import { demonstratedObjectives } from "./markers";
import { ITEM_CHECK_SYSTEM, ItemCheckSchema, finalizeItems, itemCheckUser, type ChoiceItem, type ItemCheck } from "./quiz-quality";
import { verifyReviewEvidence } from "./review-evidence";
import { DiagnosisFilter } from "./diagnosis";
import { learnerHistory, sessionDomains, sessionTimeSensitive, daysSinceLastSession } from "./learner-history";
import { attemptsOf, predictionQuality, wheelSpinning, type EventLog, type LearningEvent } from "./events";
import {
  LESSON_PLAN_SYSTEM,
  LessonPlanSchema,
  VERIFY_SYSTEM,
  VerificationSchema,
  applyVerification,
  lessonPlanBrief,
  lessonPlanUser,
  verifyUser,
  type LessonPlan,
} from "./lesson-plan";
import {
  applyRewards,
  chooseStrategy,
  emptyStrategyState,
  evidenceSummary,
  recordChoice,
  strategyBrief,
  strategySignals,
  type Affect,
  type StrategyState,
} from "./strategy";
import { currentRecall } from "./memory-model";
import {
  LESSON_MIN_FORMAT,
  LESSON_QA_SYSTEM,
  LESSON_SYSTEM,
  LessonSchema,
  checkFeedback,
  coursePlace,
  lessonQaUser,
  emptyLessonProgress,
  gradeLessonQuiz,
  lessonResultBrief,
  lessonUser,
  publicLesson,
  repairLesson,
  type Lesson,
  type LessonProgress,
  type SelfRating,
} from "./lesson";
import { repairCurriculum } from "./validate";
import { pickDrill, skillReport, skillState, confirmationsOf, skillStatusLine } from "./skills";
import {
  CRITIQUE_SYSTEM,
  CritiqueSchema,
  DomainAnalysisSchema,
  KnowledgeGraphSchema,
  MAP_SYSTEM,
  PIPELINE_STAGES,
  REFINE_SYSTEM,
  RESEARCH_SYSTEM,
  critiqueUser,
  draftUser,
  emptyPipeline,
  mapUser,
  needsRefine,
  nextStage,
  pipelineMarkdown,
  publicPipeline,
  refineUser,
  repairGraph,
  researchUser,
  groundAnalysis,
  stageSummary,
  type PipelineState,
  type PublicPipeline,
} from "./curriculum-pipeline";
import { gatherEvidence } from "./field-research";
import {
  BRIDGE_SYSTEM,
  BridgeSchema,
  ORIENTATION_DOC,
  ORIENTATION_SYSTEM,
  OrientationSchema,
  bridgeUser,
  gradePrereqCheck,
  insertBridge,
  needsCatchUp,
  nextBridgeId,
  orientBridge,
  orientationUser,
  prepCourseRequest,
  prereqProfileNote,
  publicOrientation,
  recommendCatchUp,
  repairOrientation,
  type SavedOrientation,
  type PrereqRating,
} from "./orientation";

import { StudyGuideSchema, type ClassAssessment, type ClassInfo, type ClassMaterial, type ClassMaterials, type SavedStudyGuide } from "../class/types";
import { STUDY_GUIDE_SYSTEM, studyGuideUser } from "../class/prompts";
import { chunkMaterials, classBrief, dayDiff, groundingFor, mergedAssessments, unitAssessments, unitQuery, unitsFor, upcoming, type Chunk } from "../class/grounding";

/** Class courses keep their material and study guide in the course folder. */
export const CLASS_MATERIALS_DOC = "class/materials";
export const CLASS_GUIDE_DOC = "class/guide";

/** Saved state of the curriculum pipeline, in the course's memory folder. */
export const PIPELINE_DOC = "plan-pipeline";
import {
  allUnits,
  applyImplicitCredit,
  applyPractice,
  applyReview,
  applyTestOut,
  courseStats,
  curriculumToMarkdown,
  dueReviews,
  findUnit,
  HELD,
  gradePlacement,
  gradeUnitCheck,
  initialProgress,
  learningStats,
  migrateProgress,
  nextUnit,
  pickPractice,
  pickWarmup,
  progressSummary,
  scheduleObjective,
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
  DRILL_UNIT_ID,
  type Course,
  type CourseRequest,
  type PlacementAnswer,
  type Session,
  type SessionKind,
  type SessionReview,
  type Progress,
} from "./types";

export class NotFoundError extends Error {}
/** The request conflicts with work already in progress (e.g. two replies at once). */
export class ConflictError extends Error {}

const shortId = () => randomUUID().replace(/-/g, "").slice(0, 12);

/**
 * Application service: the whole learning loop.
 *   createCourse → (placement) → buildCurriculum → startSession ⇄ tutorReply → endSession
 */
export type NexEdOptions = {
  /** Per-course mutual exclusion. Default: in-process (single server). */
  locks?: Locks;
  /** Billing gate checked before each AI call. Default: unlimited. */
  entitlements?: Entitlements;
};

export class NexEd {
  private activeReplies = new Set<string>();
  private readonly locks: Locks;
  private readonly entitlements: Entitlements;

  /** Serialise writes per course so concurrent requests can't clobber each other's files. */
  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    return this.locks.withLock(key, fn);
  }

  /**
   * Check the learner's plan covers this call, and return a usage sink that
   * adds the call's tokens and cost to the course's usage.json.
   */
  private async meter(learnerId: string, courseId: string, purpose: UsagePurpose): Promise<UsageSink> {
    await this.entitlements.authorize(learnerId, purpose);
    return (u) =>
      this.withLock(`${learnerId}/${courseId}/usage`, async () => {
        const ledger = (await this.storage.getDoc<UsageLedger>(learnerId, courseId, "usage")) ?? emptyLedger();
        await this.storage.saveDoc(learnerId, courseId, "usage", recordUsage(ledger, purpose, u));
      }).catch((e) => console.error("[nexed] failed to record usage", e));
  }

  constructor(
    private readonly storage: Storage,
    private readonly llm: LLM,
    options: NexEdOptions = {},
  ) {
    this.locks = options.locks ?? new InProcessLocks();
    this.entitlements = options.entitlements ?? new Unlimited();
  }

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

  async createCourse(learnerId: string, request: CourseRequest, withPlacement: boolean, opts: { demo?: boolean } = {}): Promise<Course> {
    const now = new Date().toISOString();
    const course: Course = { id: shortId(), learnerId, request, status: withPlacement ? "placement" : "planning", ...(opts.demo ? { demo: true } : {}), createdAt: now, updatedAt: now };
    // Write the quiz before the course so a failed model call doesn't leave a half-made course on the home page.
    if (withPlacement) {
      const raw = await this.llm.structured({ system: PLACEMENT_SYSTEM, user: placementUser(request), schema: PlacementQuizSchema, effort: "medium", onUsage: await this.meter(learnerId, course.id, "placement") });
      const quiz = { questions: await this.checkedItems(learnerId, course.id, request.topic, raw.questions, 6) };
      await this.storage.savePlacement(learnerId, course.id, { quiz });
    }
    await this.storage.saveCourse(course);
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

  /**
   * Build the whole curriculum in one go (all pipeline stages). The browser
   * uses buildCurriculumStep instead, one stage per request, to show progress
   * and stay inside serverless time limits.
   */
  async buildCurriculum(learnerId: string, courseId: string): Promise<Curriculum> {
    for (let i = 0; i <= PIPELINE_STAGES.length + 1; i++) {
      const r = await this.buildCurriculumStep(learnerId, courseId);
      if (r.curriculum) return r.curriculum;
    }
    throw new Error("Curriculum planning did not finish.");
  }

  /** Where curriculum planning is up to, for the progress view. */
  async planningStatus(learnerId: string, courseId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    return publicPipeline(await this.storage.getDoc<PipelineState>(learnerId, courseId, PIPELINE_DOC), !!course.class);
  }

  /**
   * Run the next stage of the curriculum pipeline (curriculum-pipeline.ts):
   * evidence → research → map → draft → critique → refine. Each stage is a
   * deliberate, high-effort model call (evidence runs four searches at once) whose result is saved, so a failed or timed-out
   * stage is retried on its own. After the last stage the curriculum is saved
   * and the course becomes active.
   */
  buildCurriculumStep(learnerId: string, courseId: string) {
    return this.withLock(`${learnerId}/${courseId}`, () => this.buildCurriculumStepLocked(learnerId, courseId));
  }

  private async buildCurriculumStepLocked(learnerId: string, courseId: string): Promise<{ pipeline: PublicPipeline; curriculum: Curriculum | null }> {
    const course = await this.mustCourse(learnerId, courseId);
    // Idempotent: a double click or retry after success returns the existing plan.
    const existing = await this.storage.getCurriculum(learnerId, courseId);
    const saved = await this.storage.getDoc<PipelineState>(learnerId, courseId, PIPELINE_DOC);
    if (existing && course.status !== "planning" && course.status !== "placement") return { pipeline: publicPipeline(saved), curriculum: existing };
    if (course.class && !course.class.ready) throw new ConflictError("Finish adding your class material, then press Build my study plan.");
    const placement = (await this.storage.getPlacement(learnerId, courseId))?.results;
    const state: PipelineState = saved ?? emptyPipeline(!!course.class);
    const stage = nextStage(state);
    if (stage) {
      const startedAt = new Date().toISOString();
      const r = course.request;
      const onUsage = await this.meter(learnerId, courseId, "curriculum");
      // Class courses plan against the class: its dates and the study guide.
      const cls = course.class && stage !== "guide" ? `\n\n${await this.classPlanningBrief(learnerId, courseId, course.class)}` : "";
      try {
        if (stage === "guide") {
          state.guide = await this.writeStudyGuide(learnerId, courseId, course.class!, onUsage);
        } else if (stage === "evidence") {
          state.evidence = await gatherEvidence(this.llm, r, { onUsage });
        } else if (stage === "research") {
          const analysis = await this.llm.structured({ system: RESEARCH_SYSTEM, user: researchUser(r, placement, state.evidence) + cls, schema: DomainAnalysisSchema, effort: "max", onUsage });
          state.analysis = groundAnalysis(analysis, state.evidence);
        } else if (stage === "map") {
          state.graph = repairGraph(await this.llm.structured({ system: MAP_SYSTEM, user: mapUser(r, placement, state.analysis!) + cls, schema: KnowledgeGraphSchema, effort: "xhigh", onUsage }));
        } else if (stage === "draft") {
          const draft = await this.llm.structured({ system: CURRICULUM_SYSTEM, user: draftUser(r, placement, state.analysis!, state.graph!, state.evidence) + cls, schema: CurriculumSchema, effort: "high", onUsage });
          state.draft = repairCurriculum(draft).curriculum;
        } else if (stage === "critique") {
          state.critique = await this.llm.structured({ system: CRITIQUE_SYSTEM, user: critiqueUser(r, state.analysis!, state.graph!, state.draft!, state.evidence) + cls, schema: CritiqueSchema, effort: "max", onUsage });
        } else {
          state.final = needsRefine(state.critique)
            ? await this.llm.structured({ system: REFINE_SYSTEM, user: refineUser(r, placement, state.analysis!, state.graph!, state.draft!, state.critique!, state.evidence) + cls, schema: CurriculumSchema, effort: "high", onUsage })
            : state.draft;
        }
      } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        await this.storage.saveDoc(learnerId, courseId, PIPELINE_DOC, state);
        throw e;
      }
      delete state.error;
      state.done.push(stage);
      state.log.push({ stage, startedAt, finishedAt: new Date().toISOString(), summary: stageSummary(stage, state) });
      await this.storage.saveDoc(learnerId, courseId, PIPELINE_DOC, state);
      if (nextStage(state)) return { pipeline: publicPipeline(state), curriculum: null };
    }
    const curriculum = state.final ?? state.draft!;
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
    return { pipeline: publicPipeline(state), curriculum };
  }

  // ---------- Study for my class (src/class) ----------

  private async classDocs(learnerId: string, courseId: string): Promise<ClassMaterials> {
    return (await this.storage.getDoc<ClassMaterials>(learnerId, courseId, CLASS_MATERIALS_DOC)) ?? { materials: [], assessments: [] };
  }

  private async studyGuide(learnerId: string, courseId: string): Promise<SavedStudyGuide | null> {
    return this.storage.getDoc<SavedStudyGuide>(learnerId, courseId, CLASS_GUIDE_DOC);
  }

  private chunkCache = new Map<string, { key: string; chunks: Chunk[] }>();

  private classChunks(learnerId: string, courseId: string, materials: ClassMaterial[]): Chunk[] {
    const id = `${learnerId}/${courseId}`;
    const key = materials.map((m) => `${m.id}:${m.text.length}`).join(",");
    const hit = this.chunkCache.get(id);
    if (hit?.key === key) return hit.chunks;
    const chunks = chunkMaterials(materials);
    this.chunkCache.set(id, { key, chunks });
    return chunks;
  }

  /** Every known assessment (imported, added, or found in the syllabus by the study guide) and the upcoming ones. */
  async classAssessments(learnerId: string, courseId: string, now = new Date()) {
    const { assessments } = await this.classDocs(learnerId, courseId);
    const all = mergedAssessments(assessments, await this.studyGuide(learnerId, courseId));
    return { all, upcoming: upcoming(all, now) };
  }

  /** Days until the soonest upcoming assessment each unit prepares for. */
  private async deadlines(learnerId: string, course: Course, curriculum: Curriculum): Promise<Record<string, number> | undefined> {
    if (!course.class) return undefined;
    const out: Record<string, number> = {};
    for (const a of (await this.classAssessments(learnerId, course.id)).upcoming)
      for (const u of unitsFor(curriculum, a.id)) {
        const d = dayDiff(a.dueAt!);
        if (out[u.id] === undefined || d < out[u.id]) out[u.id] = d;
      }
    // A prerequisite is as urgent as the most urgent unit that needs it.
    const units = allUnits(curriculum);
    for (let changed = true, rounds = 0; changed && rounds < units.length; rounds++) {
      changed = false;
      for (const u of units)
        for (const p of u.prerequisites)
          if (out[u.id] !== undefined && (out[p] === undefined || out[u.id] < out[p])) {
            out[p] = out[u.id];
            changed = true;
          }
    }
    return out;
  }

  private async classPlanningBrief(learnerId: string, courseId: string, info: ClassInfo): Promise<string> {
    const { assessments } = await this.classDocs(learnerId, courseId);
    const guide = await this.studyGuide(learnerId, courseId);
    return classBrief(info, mergedAssessments(assessments, guide), guide);
  }

  /** Relevant class passages for a prompt; empty for ordinary courses. */
  private async classGrounding(learnerId: string, courseId: string, query: string, unit?: Unit): Promise<string> {
    const course = await this.mustCourse(learnerId, courseId);
    if (!course.class) return "";
    const { materials, assessments } = await this.classDocs(learnerId, courseId);
    const guide = await this.studyGuide(learnerId, courseId);
    const all = mergedAssessments(assessments, guide);
    return groundingFor({
      info: course.class,
      query,
      chunks: this.classChunks(learnerId, courseId, materials),
      guide,
      assessments: all,
      forAssessments: unit ? unitAssessments(unit, all) : undefined,
    });
  }

  private async writeStudyGuide(learnerId: string, courseId: string, info: ClassInfo, onUsage: UsageSink) {
    const { materials, assessments } = await this.classDocs(learnerId, courseId);
    if (!materials.some((m) => m.text.trim())) throw new ConflictError("There's no readable class material yet. Add some files, pages or notes first.");
    const guide = await this.llm.structured({ system: STUDY_GUIDE_SYSTEM, user: studyGuideUser(info, materials, assessments), schema: StudyGuideSchema, effort: "high", onUsage });
    await this.storage.saveDoc(learnerId, courseId, CLASS_GUIDE_DOC, { ...guide, createdAt: new Date().toISOString() } satisfies SavedStudyGuide);
    return guide;
  }

  /**
   * Start a class course from imported or uploaded material. Planning waits
   * until the learner has added anything else and confirmed the dates.
   */
  async createClassCourse(
    learnerId: string,
    input: { info: Omit<ClassInfo, "ready" | "importedAt">; materials: ClassMaterial[]; assessments: ClassAssessment[]; hoursPerWeek: number; demo?: boolean },
  ): Promise<Course> {
    const now = new Date().toISOString();
    const name = input.info.name.slice(0, 200);
    const course: Course = {
      id: shortId(),
      learnerId,
      request: {
        topic: name.length >= 2 ? name : `Class: ${name}`,
        currentLevel: "beginner",
        targetLevel: "advanced",
        hoursPerWeek: input.hoursPerWeek,
        goal: `Do well on the quizzes and exams in my class, ${name}.`,
        background: "",
      },
      status: "planning",
      class: { ...input.info, name, importedAt: now, ready: false },
      ...(input.demo ? { demo: true } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await this.storage.saveDoc(learnerId, course.id, CLASS_MATERIALS_DOC, { materials: input.materials, assessments: input.assessments } satisfies ClassMaterials);
    await this.storage.saveCourse(course);
    return course;
  }

  /** The class page: material (without full text), dates, and the study guide. */
  async classView(learnerId: string, courseId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    if (!course.class) throw new NotFoundError("This course isn't linked to a class.");
    const { materials, assessments } = await this.classDocs(learnerId, courseId);
    const guide = await this.studyGuide(learnerId, courseId);
    return {
      course,
      info: course.class,
      materials: materials.map(({ text, ...m }) => ({ ...m, chars: text.length, preview: text.slice(0, 280) })),
      assessments,
      merged: mergedAssessments(assessments, guide),
      guide,
      planned: !!(await this.storage.getCurriculum(learnerId, courseId)),
    };
  }

  addClassMaterials(learnerId: string, courseId: string, items: ClassMaterial[]) {
    return this.withLock(`${learnerId}/${courseId}/class`, async () => {
      const docs = await this.classDocs(learnerId, courseId);
      docs.materials.push(...items);
      await this.storage.saveDoc(learnerId, courseId, CLASS_MATERIALS_DOC, docs);
      return docs.materials.length;
    });
  }

  removeClassMaterial(learnerId: string, courseId: string, materialId: string) {
    return this.withLock(`${learnerId}/${courseId}/class`, async () => {
      const docs = await this.classDocs(learnerId, courseId);
      docs.materials = docs.materials.filter((m) => m.id !== materialId);
      await this.storage.saveDoc(learnerId, courseId, CLASS_MATERIALS_DOC, docs);
    });
  }

  /** The learner's corrected list of quizzes, exams and dates. */
  saveClassAssessments(learnerId: string, courseId: string, assessments: ClassAssessment[]) {
    return this.withLock(`${learnerId}/${courseId}/class`, async () => {
      const docs = await this.classDocs(learnerId, courseId);
      docs.assessments = assessments;
      await this.storage.saveDoc(learnerId, courseId, CLASS_MATERIALS_DOC, docs);
    });
  }

  /** Replace what came from Canvas with a fresh import, keeping the learner's uploads, notes and edits. */
  replaceCanvasImport(learnerId: string, courseId: string, fresh: ClassMaterials) {
    return this.withLock(`${learnerId}/${courseId}/class`, async () => {
      const docs = await this.classDocs(learnerId, courseId);
      const mine = docs.materials.filter((m) => !m.source?.startsWith("Canvas"));
      const edited = docs.assessments.filter((a) => a.origin !== "canvas");
      const assessments = [...fresh.assessments.filter((a) => !edited.some((e) => e.id === a.id)), ...edited];
      await this.storage.saveDoc(learnerId, courseId, CLASS_MATERIALS_DOC, { materials: [...fresh.materials, ...mine], assessments } satisfies ClassMaterials);
      const course = await this.mustCourse(learnerId, courseId);
      await this.storage.saveCourse({ ...course, class: { ...course.class!, importedAt: new Date().toISOString() }, updatedAt: new Date().toISOString() });
      return { materials: fresh.materials.length + mine.length, assessments: assessments.length };
    });
  }

  /** Material is in and dates are checked: let planning (study guide → curriculum) start. */
  setClassReady(learnerId: string, courseId: string) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const course = await this.mustCourse(learnerId, courseId);
      if (!course.class) throw new NotFoundError("This course isn't linked to a class.");
      const { materials } = await this.classDocs(learnerId, courseId);
      if (!materials.some((m) => m.text.trim())) throw new ConflictError("Add at least one file, page or note NexEd can read first.");
      await this.storage.saveCourse({ ...course, class: { ...course.class, ready: true }, updatedAt: new Date().toISOString() });
    });
  }

  /** Re-read all class material and rewrite the study guide (after new material or dates). The plan keeps its units. */
  rewriteStudyGuide(learnerId: string, courseId: string) {
    return this.withLock(`${learnerId}/${courseId}/class`, async () => {
      const course = await this.mustCourse(learnerId, courseId);
      if (!course.class) throw new NotFoundError("This course isn't linked to a class.");
      return this.writeStudyGuide(learnerId, courseId, course.class, await this.meter(learnerId, courseId, "curriculum"));
    });
  }

  /** Dashboard card: upcoming quizzes and exams, how ready the learner is for each, and the guide. */
  private async examPrep(learnerId: string, courseId: string, curriculum: Curriculum, progress: Progress) {
    const guide = await this.studyGuide(learnerId, courseId);
    const { all, upcoming: next } = await this.classAssessments(learnerId, courseId);
    const assessments = next.slice(0, 6).map((a) => {
      const units = unitsFor(curriculum, a.id);
      const objectives = units.flatMap((u) => u.objectives);
      const held = objectives.filter((o) => (progress.objectives[o.id]?.mastery ?? 0) >= HELD).length;
      const g = guide?.assessments.find((x) => x.id === a.id || x.title.toLowerCase() === a.title.toLowerCase());
      return {
        id: a.id,
        title: a.title,
        kind: a.kind,
        dueAt: a.dueAt,
        daysLeft: a.dueAt ? dayDiff(a.dueAt) : null,
        format: g?.format || null,
        topics: (g?.covers ?? []).map((id) => guide?.topics.find((t) => t.id === id)?.name).filter((x): x is string => !!x),
        units: units.map((u) => ({ id: u.id, title: u.title, status: progress.units[u.id]?.status ?? "not_started" })),
        readiness: objectives.length ? held / objectives.length : null,
        practiceAvailable: pickPractice({ ...curriculum, modules: [{ ...curriculum.modules[0], units }] }, progress).length > 0,
      };
    });
    return { assessments, past: all.filter((a) => a.dueAt && dayDiff(a.dueAt) < 0).length, guide };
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
          nextUnit: curriculum && progress ? (nextUnit(curriculum, progress, await this.deadlines(learnerId, course, curriculum))?.title ?? null) : null,
          nextAssessment: course.class ? ((await this.classAssessments(learnerId, course.id)).upcoming[0] ?? null) : null,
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
            next: nextUnit(curriculum, progress, await this.deadlines(learnerId, course, curriculum))?.id ?? null,
            practiceAvailable: pickPractice(curriculum, progress).length > 0,
            projects: curriculum.modules
              .filter((m) => m.project)
              .map((m) => ({ moduleId: m.id, title: m.project!.title, available: projectAvailable(m, progress) })),
            reviews: dueReviews(curriculum, progress).map((r) => ({ unitId: r.unit.id, objectiveIds: r.objectiveIds })),
            stats: courseStats(curriculum, progress),
            usage: (await this.storage.getDoc<UsageLedger>(learnerId, courseId, "usage")) ?? emptyLedger(),
            learning: learningStats(curriculum, progress, await this.storage.listSessions(learnerId, courseId), course.request.hoursPerWeek),
            skills: skillReport(curriculum, progress, (await this.storage.getDoc<EventLog>(learnerId, courseId, "events")) ?? []),
            drillAvailable: pickDrill(curriculum, progress).length > 0,
          }
        : null;
    const profile = curriculum ? await this.storage.getProfile(learnerId, courseId) : "";
    const planning = publicPipeline(await this.storage.getDoc<PipelineState>(learnerId, courseId, PIPELINE_DOC), !!course.class);
    const studyGuide = course.class && curriculum && progress ? await this.examPrep(learnerId, courseId, curriculum, progress) : null;
    const orientation = curriculum ? await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC) : null;
    return { course, curriculum, progress, placement: safePlacement, plan, profile, planning, studyGuide, orientation: publicOrientation(orientation), links: await this.courseLinks(learnerId, course, orientation) };
  }

  // ---------- Orientation, prerequisite check and catch-up (orientation.ts) ----------

  /** Linked courses: the course this one prepares for, and the catch-up course built for this one. */
  private async courseLinks(learnerId: string, course: Course, o: SavedOrientation | null) {
    const statusOf = async (id: string) => {
      const c = await this.storage.getCourse(learnerId, id);
      if (!c) return null;
      const cur = await this.storage.getCurriculum(learnerId, id);
      const prog = await this.storage.getProgress(learnerId, id);
      return { courseId: id, title: cur?.title ?? c.request.topic, status: c.status, percent: cur && prog ? courseStats(cur, prog).percent : 0 };
    };
    return {
      prepFor: course.prepFor ? await statusOf(course.prepFor.courseId) : null,
      prepCourse: o?.catchUp?.kind === "course" ? await statusOf(o.catchUp.courseId) : null,
    };
  }

  /**
   * Write the course orientation and find its prerequisites (once, then
   * cached). New courses get it right after planning; existing courses the
   * first time their dashboard asks.
   */
  async ensureOrientation(learnerId: string, courseId: string) {
    const existing = await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC);
    if (existing) return publicOrientation(existing)!;
    return this.withLock(`${learnerId}/${courseId}/orientation`, async () => {
      const again = await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC);
      if (again) return publicOrientation(again)!;
      const course = await this.mustCourse(learnerId, courseId);
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      const pipeline = await this.storage.getDoc<PipelineState>(learnerId, courseId, PIPELINE_DOC);
      const raw = await this.llm.structured({
        system: ORIENTATION_SYSTEM,
        user: orientationUser(course.request, curriculum, pipeline?.analysis),
        schema: OrientationSchema,
        effort: "medium",
        onUsage: await this.meter(learnerId, courseId, "orientation"),
      });
      const o = repairOrientation(raw, curriculum);
      // Diagnostic questions go through the same quality gate as every quiz.
      const items = o.prerequisites.flatMap((p) => p.questions);
      if (items.length) {
        const kept = new Map((await this.checkedItems(learnerId, courseId, course.request.topic, items, Math.min(items.length, o.prerequisites.length))).map((q) => [q.id, q]));
        for (const p of o.prerequisites) p.questions = p.questions.flatMap((q) => (kept.has(q.id) ? [kept.get(q.id)!] : []));
      }
      const saved: SavedOrientation = { ...o, createdAt: new Date().toISOString() };
      await this.storage.saveDoc(learnerId, courseId, ORIENTATION_DOC, saved);
      return publicOrientation(saved)!;
    });
  }

  /** Grade the prerequisite check, note it in the learner profile, and say what catch-up (if any) is advised. */
  submitPrereqCheck(learnerId: string, courseId: string, ratings: Record<string, PrereqRating>, answers: PlacementAnswer[]) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const o = await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC);
      if (!o) throw new NotFoundError("No prerequisite check for this course yet");
      const results = gradePrereqCheck(o, ratings, answers);
      const saved: SavedOrientation = { ...o, check: { results, at: new Date().toISOString() } };
      delete saved.catchUp;
      await this.storage.saveDoc(learnerId, courseId, ORIENTATION_DOC, saved);
      const note = prereqProfileNote(o, results);
      if (note) {
        const profile = (await this.storage.getProfile(learnerId, courseId)) ?? "";
        const kept = profile.split("\n").filter((l) => !l.startsWith("- Prerequisite check:")).join("\n").trimEnd();
        await this.storage.saveProfile(learnerId, courseId, `${kept}\n${note}\n`);
      }
      return { orientation: publicOrientation(saved)!, recommended: recommendCatchUp(o, results) };
    });
  }

  /**
   * Act on the check: "bridge" inserts catch-up units at the start of this
   * course, "course" builds a separate linked prerequisite course, "skip"
   * carries on as is.
   */
  async catchUp(learnerId: string, courseId: string, kind: "bridge" | "course" | "skip"): Promise<{ orientation: ReturnType<typeof publicOrientation>; courseId?: string }> {
    const o = await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC);
    if (!o?.check) throw new ConflictError("Take the prerequisite check first.");
    const at = new Date().toISOString();
    if (o.catchUp && o.catchUp.kind !== "skip") return { orientation: publicOrientation(o), ...(o.catchUp.kind === "course" ? { courseId: o.catchUp.courseId } : {}) };
    const todo = needsCatchUp(o, o.check.results).map((p) => ({ p, status: o.check!.results[p.id].status }));
    if (kind === "skip" || !todo.length) {
      const saved: SavedOrientation = { ...o, catchUp: { kind: "skip", at } };
      await this.storage.saveDoc(learnerId, courseId, ORIENTATION_DOC, saved);
      return { orientation: publicOrientation(saved) };
    }
    const course = await this.mustCourse(learnerId, courseId);
    if (kind === "course") {
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      const prep = await this.createCourse(learnerId, prepCourseRequest(course.request, curriculum.title, todo), false, { demo: course.demo });
      await this.storage.saveCourse({ ...prep, prepFor: { courseId, title: curriculum.title } });
      return this.withLock(`${learnerId}/${courseId}`, async () => {
        const latest = (await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC)) ?? o;
        const saved: SavedOrientation = { ...latest, catchUp: { kind: "course", courseId: prep.id, prerequisiteIds: todo.map((t) => t.p.id), at } };
        await this.storage.saveDoc(learnerId, courseId, ORIENTATION_DOC, saved);
        return { orientation: publicOrientation(saved), courseId: prep.id };
      });
    }
    // Write the bridge outside the course lock (a long model call), then splice it in under the lock.
    const before = await this.mustCurriculum(learnerId, courseId);
    const moduleId = nextBridgeId(before);
    const bridge = await this.llm.structured({
      system: BRIDGE_SYSTEM,
      user: bridgeUser(course.request, before, todo, moduleId),
      schema: BridgeSchema,
      effort: "high",
      onUsage: await this.meter(learnerId, courseId, "orientation"),
    });
    if (!bridge.units.length) throw new Error("The catch-up module came back empty. Please try again.");
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      const latest = (await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC)) ?? o;
      if (latest.catchUp && latest.catchUp.kind !== "skip") return { orientation: publicOrientation(latest) };
      const next = repairCurriculum(insertBridge(curriculum, bridge, moduleId, latest)).curriculum;
      const progress = await this.storage.getProgress(learnerId, courseId);
      await this.storage.saveCurriculum(learnerId, courseId, next);
      await this.storage.saveProgress(learnerId, courseId, progress ? migrateProgress(progress, next) : initialProgress(next));
      if (course.status === "completed") await this.storage.saveCourse({ ...course, status: "active", updatedAt: at });
      const saved: SavedOrientation = { ...orientBridge(latest, moduleId, bridge, next), catchUp: { kind: "bridge", moduleId, prerequisiteIds: todo.map((t) => t.p.id), at } };
      await this.storage.saveDoc(learnerId, courseId, ORIENTATION_DOC, saved);
      return { orientation: publicOrientation(saved) };
    });
  }

  /** A unit's place in the course story, for the lesson page and the lesson writer. */
  private async unitWhy(learnerId: string, courseId: string, unitId: string) {
    const o = await this.storage.getDoc<SavedOrientation>(learnerId, courseId, ORIENTATION_DOC);
    if (!o) return null;
    const m = o.modules.find((x) => x.units.some((u) => u.unitId === unitId));
    const unit = m?.units.find((u) => u.unitId === unitId);
    if (!m || !unit) return null;
    return { unit: unit.why, module: m.why, course: o.whatThisIs };
  }

  async startSession(learnerId: string, courseId: string, unitId: string, kind: SessionKind, opts: { assessmentId?: string } = {}): Promise<Session> {
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const progress = await this.storage.getProgress(learnerId, courseId);
    if (kind === "practice") unitId = PRACTICE_UNIT_ID;
    if (kind === "drill") unitId = DRILL_UNIT_ID;
    const mixed = kind === "practice" || kind === "drill";
    const module = kind === "project" ? curriculum.modules.find((m) => m.id === unitId) : undefined;
    if (kind === "project" && !module?.project) throw new NotFoundError("This module has no project");
    const unit = mixed || kind === "project" ? null : findUnit(curriculum, unitId);
    if ((!mixed && kind !== "project" && !unit) || !progress) throw new NotFoundError("Unit not found");
    // Resume an unfinished session on the same unit instead of starting over.
    // Exam prep: practice only what one quiz or exam covers (class courses).
    const focusUnits = kind === "practice" && opts.assessmentId ? unitsFor(curriculum, opts.assessmentId) : null;
    const open = (await this.storage.listSessions(learnerId, courseId)).filter((s) => !s.endedAt && s.unitId === unitId && s.kind === kind).pop();
    const openFits = !focusUnits || (open && open.objectiveIds.every((id) => focusUnits.some((u) => u.objectives.some((o) => o.id === id))));
    if (open && openFits && Date.now() - lastActivity(open) < STALE_MS) return publicSession(open);
    let objectiveIds = unit
      ? unit.objectives.map((o) => o.id)
      : module
        ? module.units.flatMap((u) => u.objectives.map((o) => o.id))
        : kind === "drill"
          ? pickDrill(curriculum, progress)
          : focusUnits
            ? pickPractice({ ...curriculum, modules: [{ ...curriculum.modules[0], units: focusUnits }] }, progress)
            : pickPractice(curriculum, progress);
    if (focusUnits && objectiveIds.length === 0) throw new NotFoundError("Start at least one unit for this assessment, then practise for it.");
    if (kind === "practice" && objectiveIds.length === 0) throw new NotFoundError("Finish at least one unit before practising.");
    if (kind === "drill" && objectiveIds.length === 0) throw new NotFoundError("No weak spots right now. Nice work.");
    if (kind === "review") {
      const due = dueReviews(curriculum, progress).find((d) => d.unit.id === unitId);
      if (due) objectiveIds = due.objectiveIds;
    }
    const course = await this.mustCourse(learnerId, courseId);
    const log = (await this.storage.getDoc<EventLog>(learnerId, courseId, "events")) ?? [];
    const spinning = wheelSpinning(log, objectiveIds);
    // Wheel-spinning on this unit: retrieve more of the foundations underneath it.
    // In a drill, an objective that keeps failing often rests on a shaky prerequisite: retrieve those first.
    const spinUnit = kind === "drill" && spinning.length ? allUnits(curriculum).find((u) => u.objectives.some((o) => o.id === spinning[0])) : undefined;
    const warmupObjectiveIds =
      kind === "learn" && unit
        ? pickWarmup(curriculum, progress, unit, new Date(), spinning.length ? 3 : 2)
        : spinUnit
          ? pickWarmup(curriculum, progress, spinUnit, new Date(), 2).filter((id) => !objectiveIds.includes(id))
          : [];
    const strategyState = (await this.storage.getDoc<StrategyState>(learnerId, courseId, "strategy")) ?? emptyStrategyState();
    const masteries = objectiveIds.map((id) => progress.objectives[id]?.mastery ?? 0).filter((m) => m > 0);
    const strategy =
      kind === "project"
        ? undefined
        : chooseStrategy(
            strategyState,
            strategySignals({
              log,
              objectiveIds,
              meanMastery: masteries.length ? masteries.reduce((a, b) => a + b, 0) / masteries.length : null,
              selfReported: course.request.currentLevel,
              wheelSpinning: spinning,
              lastAffect: strategyState.lastAffect ?? null,
            }),
          );
    // The answer key is prepared before the first tutor turn. Practice reuses
    // existing plans only, so starting a mixed session stays fast.
    if (unit && (kind === "learn" || kind === "review")) await this.ensureLessonPlan(learnerId, courseId, course.request, unit);
    const session: Session = {
      id: shortId(),
      courseId,
      unitId,
      kind,
      objectiveIds,
      ...(warmupObjectiveIds.length ? { warmupObjectiveIds } : {}),
      ...(strategy ? { strategy } : {}),
      turns: [],
      startedAt: new Date().toISOString(),
      endedAt: null,
    };
    await this.storage.saveSession(learnerId, session);
    if (unit && progress.units[unitId]?.status === "not_started") {
      progress.units[unitId].status = "in_progress";
      await this.storage.saveProgress(learnerId, courseId, progress);
    }
    return publicSession(session);
  }

  /**
   * Generate and independently check the hidden lesson plan for a unit, once.
   * Failures never block learning: the tutor falls back to working without a key.
   */
  async ensureLessonPlan(learnerId: string, courseId: string, request: CourseRequest, unit: Unit): Promise<LessonPlan | null> {
    const name = `lesson-plans/${unit.id}`;
    const existing = await this.storage.getDoc<LessonPlan>(learnerId, courseId, name);
    const wanted = unit.objectives.map((o) => o.id);
    if (existing && wanted.every((id) => existing.objectives.some((o) => o.id === id))) return existing;
    try {
      const draft = await this.llm.structured({
        system: LESSON_PLAN_SYSTEM,
        user: lessonPlanUser(request, unit, wanted) + (await this.classGrounding(learnerId, courseId, unitQuery(unit), unit)),
        schema: LessonPlanSchema,
        effort: "medium",
        onUsage: await this.meter(learnerId, courseId, "lesson-plan"),
      });
      draft.objectives = draft.objectives.filter((o) => wanted.includes(o.id));
      let plan: LessonPlan = { ...draft, verified: false };
      try {
        const check = await this.llm.structured({ system: VERIFY_SYSTEM, user: verifyUser(plan), schema: VerificationSchema, effort: "medium", onUsage: await this.meter(learnerId, courseId, "lesson-plan") });
        const { plan: checked, corrected, dropped } = applyVerification(plan, check);
        if (corrected || dropped) console.warn(`[nexed] lesson plan ${unit.id}: ${corrected} corrected, ${dropped} dropped by verification`);
        plan = checked;
      } catch (e) {
        console.error(`[nexed] lesson plan ${unit.id} not verified`, e);
      }
      plan.createdAt = new Date().toISOString();
      await this.storage.saveDoc(learnerId, courseId, name, plan);
      return plan;
    } catch (e) {
      console.error(`[nexed] could not prepare lesson plan for ${unit.id}`, e);
      return existing;
    }
  }

  // ---------- Lessons: read, watch, answer as you go, then a quiz ----------

  /** The unit's lesson (written once, then cached) and the learner's progress through it. */
  async lesson(learnerId: string, courseId: string, unitId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const unit = findUnit(curriculum, unitId);
    if (!unit) throw new NotFoundError("Unit not found");
    const lesson = await this.ensureLesson(learnerId, courseId, course.request, unit);
    const progress = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, `lesson-progress/${unitId}`)) ?? emptyLessonProgress();
    // Feedback already earned stays visible when the learner comes back.
    const feedback = Object.fromEntries(
      lesson.sections.filter((s) => s.check && progress.checks[s.id]).map((s) => [s.id, checkFeedback(s)!]),
    );
    return {
      unit: { id: unit.id, title: unit.title, summary: unit.summary, estimatedMinutes: unit.estimatedMinutes, objectives: unit.objectives },
      demo: !!course.demo,
      why: await this.unitWhy(learnerId, courseId, unitId),
      lesson: publicLesson(lesson),
      progress,
      feedback,
      takeaways: progress.recall ? lesson.takeaways : null,
      quizFeedback: progress.quiz ? gradeLessonQuiz(lesson, progress.quiz.answers).feedback : null,
    };
  }

  /** Throw away this unit's lesson (and the learner's answers in it) and write it again in the current format. Mastery already earned stays. */
  async rewriteLesson(learnerId: string, courseId: string, unitId: string) {
    await this.withLock(`${learnerId}/${courseId}/lesson/${unitId}`, async () => {
      const lesson = await this.storage.getDoc<Lesson>(learnerId, courseId, `lessons/${unitId}`);
      if (lesson) await this.storage.saveDoc(learnerId, courseId, `lessons/${unitId}`, { ...lesson, format: 0 });
    });
    return this.lesson(learnerId, courseId, unitId);
  }

  private async ensureLesson(learnerId: string, courseId: string, request: CourseRequest, unit: Unit): Promise<Lesson> {
    const name = `lessons/${unit.id}`;
    // A lesson written in an older, thinner format is rewritten in the current one.
    const current = (l: Lesson | null): l is Lesson => !!l && (l.format ?? 1) >= LESSON_MIN_FORMAT;
    const existing = await this.storage.getDoc<Lesson>(learnerId, courseId, name);
    if (current(existing)) return existing;
    return this.withLock(`${learnerId}/${courseId}/lesson/${unit.id}`, async () => {
      const again = await this.storage.getDoc<Lesson>(learnerId, courseId, name);
      if (current(again)) return again;
      if (again) {
        // Part ids and questions change with the rewrite, so earlier answers no longer line up. Mastery already earned stays.
        const old = await this.storage.getDoc<LessonProgress>(learnerId, courseId, `lesson-progress/${unit.id}`);
        if (old) await this.storage.saveDoc(learnerId, courseId, `lesson-progress/${unit.id}`, emptyLessonProgress());
      }
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      // The lesson is built on the verified answer key so the two agree.
      const plan = await this.ensureLessonPlan(learnerId, courseId, request, unit);
      const raw = await this.llm.structured({
        system: LESSON_SYSTEM,
        user: lessonUser(request, unit, plan ? lessonPlanBrief(plan, unit.objectives.map((o) => o.id)) : null, { ...coursePlace(curriculum, unit.id), why: (await this.unitWhy(learnerId, courseId, unit.id))?.unit }) + (await this.classGrounding(learnerId, courseId, unitQuery(unit), unit)),
        schema: LessonSchema,
        effort: "medium",
        onUsage: await this.meter(learnerId, courseId, "lesson"),
      });
      let lesson = repairLesson(raw, unit);
      lesson = await this.gateLessonItems(learnerId, courseId, request.topic, lesson, unit);
      lesson.createdAt = new Date().toISOString();
      await this.storage.saveDoc(learnerId, courseId, name, lesson);
      return lesson;
    });
  }

  /**
   * Run the lesson's multiple-choice items through the same quality gate as
   * quizzes (independent solve, cue checks, shuffled positions). A section check
   * that fails becomes an explain-in-your-own-words check instead of vanishing.
   */
  private async gateLessonItems(learnerId: string, courseId: string, topic: string, lesson: Lesson, unit: Unit): Promise<Lesson> {
    const checks = lesson.sections.flatMap((s) => (s.check?.kind === "choice" ? [{ id: `check-${s.id}`, prompt: s.check.prompt, options: s.check.options, correctIndex: s.check.correctIndex }] : []));
    let verdicts: ItemCheck | null = null;
    try {
      verdicts = await this.llm.structured({ system: ITEM_CHECK_SYSTEM, user: itemCheckUser(topic, [...lesson.quiz, ...checks]), schema: ItemCheckSchema, effort: "medium", onUsage: await this.meter(learnerId, courseId, "check") });
    } catch (e) {
      console.warn(`[nexed] lesson item check failed for ${unit.id}; using unchecked items:`, e);
    }
    const seed = `${courseId}:${unit.id}:lesson`;
    const quiz = finalizeItems(lesson.quiz, verdicts, unit.objectives.length, seed);
    const gatedChecks = finalizeItems(checks, verdicts, checks.length, seed);
    const dropped = [...quiz.dropped, ...gatedChecks.dropped];
    if (dropped.length) console.warn(`[nexed] lesson ${unit.id}: dropped or converted ${dropped.length} item(s):`, dropped);
    const byId = new Map(gatedChecks.items.map((c) => [c.id, c]));
    const sections = lesson.sections.map((s) => {
      if (s.check?.kind !== "choice") return s;
      const kept = byId.get(`check-${s.id}`);
      if (kept) return { ...s, check: { ...s.check, options: kept.options, correctIndex: kept.correctIndex } };
      return { ...s, check: { ...s.check, kind: "recall" as const, options: [], correctIndex: 0, keyPoints: s.check.keyPoints.length ? s.check.keyPoints : [s.check.explanation] } };
    });
    return { ...lesson, sections, quiz: quiz.items };
  }

  private async mustLesson(learnerId: string, courseId: string, unitId: string) {
    const lesson = await this.storage.getDoc<Lesson>(learnerId, courseId, `lessons/${unitId}`);
    if (!lesson) throw new NotFoundError("Open the lesson first");
    return lesson;
  }

  /**
   * Answer a section check. Multiple choice is graded here; an own-words answer
   * gets the key points back, and the learner then rates their answer against them.
   */
  answerLessonCheck(learnerId: string, courseId: string, unitId: string, sectionId: string, answer: { choice?: number; text?: string; selfRating?: SelfRating }) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const lesson = await this.mustLesson(learnerId, courseId, unitId);
      const section = lesson.sections.find((s) => s.id === sectionId);
      if (!section) throw new NotFoundError("Section not found");
      if (!section.check) throw new Error("This part has no check");
      const name = `lesson-progress/${unitId}`;
      const progress = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, name)) ?? emptyLessonProgress();
      const prev = progress.checks[sectionId];
      const at = new Date().toISOString();
      if (section.check.kind === "choice") {
        if (answer.choice == null) throw new Error("Pick an option");
        // The first answer is the one that counts; later clicks only show feedback.
        if (!prev) progress.checks[sectionId] = { choice: answer.choice, correct: answer.choice === section.check.correctIndex, at };
      } else if (answer.selfRating) {
        progress.checks[sectionId] = { ...(prev ?? { at }), selfRating: answer.selfRating };
      } else {
        if (!answer.text?.trim()) throw new Error("Write your answer first");
        if (!prev) progress.checks[sectionId] = { text: answer.text.trim().slice(0, 4000), at };
      }
      await this.storage.saveDoc(learnerId, courseId, name, progress);
      return { feedback: checkFeedback(section)!, answer: progress.checks[sectionId] };
    });
  }

  /** Mark a part without a check as read, so the next part opens. */
  markLessonRead(learnerId: string, courseId: string, unitId: string, sectionId: string) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const lesson = await this.mustLesson(learnerId, courseId, unitId);
      if (!lesson.sections.some((s) => s.id === sectionId)) throw new NotFoundError("Section not found");
      const name = `lesson-progress/${unitId}`;
      const progress = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, name)) ?? emptyLessonProgress();
      progress.read = { ...(progress.read ?? {}), [sectionId]: progress.read?.[sectionId] ?? new Date().toISOString() };
      await this.storage.saveDoc(learnerId, courseId, name, progress);
      return { read: progress.read };
    });
  }

  /**
   * Answer a question the learner asks while reading a part of the lesson
   * ("explain it another way", "why does this work?"). The answer is saved so
   * the tutor later knows what the learner wondered about.
   */
  async askAboutLesson(learnerId: string, courseId: string, unitId: string, sectionId: string | null, question: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const unit = findUnit(curriculum, unitId);
    if (!unit) throw new NotFoundError("Unit not found");
    const lesson = await this.mustLesson(learnerId, courseId, unitId);
    if (sectionId && !lesson.sections.some((s) => s.id === sectionId)) throw new NotFoundError("Section not found");
    const name = `lesson-progress/${unitId}`;
    const before = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, name)) ?? emptyLessonProgress();
    const answer = (
      await this.llm.text({
        system: LESSON_QA_SYSTEM,
        user: lessonQaUser(course.request, unit, lesson, sectionId, question, before.questions ?? []) + (await this.classGrounding(learnerId, courseId, `${unit.title} ${question}`, unit)),
        effort: "low",
        onUsage: await this.meter(learnerId, courseId, "lesson"),
      })
    ).trim();
    const entry = { sectionId, question: question.trim().slice(0, 1000), answer: answer.slice(0, 6000), at: new Date().toISOString() };
    await this.withLock(`${learnerId}/${courseId}`, async () => {
      const progress = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, name)) ?? emptyLessonProgress();
      progress.questions = [...(progress.questions ?? []), entry].slice(-40);
      await this.storage.saveDoc(learnerId, courseId, name, progress);
    });
    return entry;
  }

  /** Save the end-of-lesson free recall, then reveal the takeaways to compare against. */
  saveLessonRecall(learnerId: string, courseId: string, unitId: string, text: string) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const lesson = await this.mustLesson(learnerId, courseId, unitId);
      const name = `lesson-progress/${unitId}`;
      const progress = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, name)) ?? emptyLessonProgress();
      progress.recall = { text: text.trim().slice(0, 8000), at: new Date().toISOString() };
      await this.storage.saveDoc(learnerId, courseId, name, progress);
      return { takeaways: lesson.takeaways };
    });
  }

  /**
   * Grade the end-of-lesson quiz and nudge the learner model. A quiz minutes
   * after reading measures short-term recognition, so it never completes a unit
   * on its own: correct objectives rise to just under "held" and wait for the
   * tutor's unaided transfer check; missed ones are marked for repair.
   */
  submitLessonQuiz(learnerId: string, courseId: string, unitId: string, answers: PlacementAnswer[]) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const curriculum = await this.mustCurriculum(learnerId, courseId);
      const unit = findUnit(curriculum, unitId);
      if (!unit) throw new NotFoundError("Unit not found");
      const lesson = await this.mustLesson(learnerId, courseId, unitId);
      const name = `lesson-progress/${unitId}`;
      const lp = (await this.storage.getDoc<LessonProgress>(learnerId, courseId, name)) ?? emptyLessonProgress();
      const graded = gradeLessonQuiz(lesson, answers);
      const firstTry = !lp.quiz;
      lp.quiz = { score: graded.score, missed: graded.missed, answers: graded.answers, at: new Date().toISOString() };
      await this.storage.saveDoc(learnerId, courseId, name, lp);

      if (firstTry) {
        const progress = (await this.storage.getProgress(learnerId, courseId))!;
        const next: Progress = structuredClone(progress);
        const now = new Date();
        for (const id of graded.objectives) {
          const prev = next.objectives[id] ?? { mastery: 0, lastReviewed: null, nextReview: null, intervalDays: 1 };
          if (graded.missed.includes(id)) next.objectives[id] = scheduleObjective(prev, Math.min(prev.mastery || LESSON_MISSED, LESSON_MISSED), now);
          else if (prev.mastery < HELD) next.objectives[id] = scheduleObjective(prev, Math.max(prev.mastery, LESSON_CORRECT), now);
        }
        if (next.units[unitId]?.status === "not_started") next.units[unitId].status = "in_progress";
        next.updatedAt = now.toISOString();
        await this.storage.saveProgress(learnerId, courseId, next);
        await this.storage.appendJournal(
          learnerId,
          courseId,
          `## ${now.toISOString().slice(0, 10)} · Lesson: ${unit.title}\n\nRead the lesson and answered ${Object.keys(lp.checks).length}/${lesson.sections.filter((s) => s.check).length} section checks${lp.questions?.length ? `, asked ${lp.questions.length} question(s)` : ""}. Quiz ${Math.round(graded.score * 100)}%.${graded.missed.length ? ` Missed: ${graded.missed.join(", ")}.` : ""}`,
        );
      }
      return { score: graded.score, missed: graded.missed, missedText: unit.objectives.filter((o) => graded.missed.includes(o.id)).map((o) => o.text), answers: graded.answers, feedback: graded.feedback };
    });
  }

  private async lessonResultFor(learnerId: string, courseId: string, curriculum: Curriculum, session: Session): Promise<string | null> {
    if (session.kind !== "learn") return null;
    const unit = findUnit(curriculum, session.unitId);
    const lesson = await this.storage.getDoc<Lesson>(learnerId, courseId, `lessons/${session.unitId}`);
    const progress = await this.storage.getDoc<LessonProgress>(learnerId, courseId, `lesson-progress/${session.unitId}`);
    return unit && lesson && progress ? lessonResultBrief(lesson, progress, unit) : null;
  }

  /** What the learner model and strategy policy know, for the memory page and debugging. */
  async learnerModel(learnerId: string, courseId: string) {
    await this.mustCourse(learnerId, courseId);
    const log = (await this.storage.getDoc<EventLog>(learnerId, courseId, "events")) ?? [];
    const state = (await this.storage.getDoc<StrategyState>(learnerId, courseId, "strategy")) ?? emptyStrategyState();
    return { events: log.length, whatWorks: evidenceSummary(state), pendingRewards: state.pending.length, rewards: state.rewards, prediction: predictionQuality(log) };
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
      planning: await this.storage.getDoc<PipelineState>(learnerId, courseId, PIPELINE_DOC).then((p) => (p ? pipelineMarkdown(p) : "")),
      teaching: teachingMarkdown(await this.learnerModel(learnerId, courseId)),
    };
  }

  /**
   * Quality-gate model-written multiple-choice items: an independent solve pass
   * drops wrong-key and ambiguous items, guessing cues are removed, and option
   * order is shuffled in code (quiz-quality.ts). If the check call fails, the
   * items still get the deterministic checks and shuffle.
   */
  private async checkedItems<T extends ChoiceItem>(learnerId: string, courseId: string, topic: string, items: T[], min: number): Promise<T[]> {
    let verdicts: ItemCheck | null = null;
    try {
      verdicts = await this.llm.structured({ system: ITEM_CHECK_SYSTEM, user: itemCheckUser(topic, items), schema: ItemCheckSchema, effort: "medium", onUsage: await this.meter(learnerId, courseId, "check") });
    } catch (e) {
      console.warn(`[nexed] item check failed for ${courseId}; using unchecked items:`, e);
    }
    const { items: kept, dropped } = finalizeItems(items, verdicts, min, `${courseId}:${items.map((q) => q.id).join(",")}`);
    if (dropped.length) console.warn(`[nexed] dropped ${dropped.length} quiz item(s) for ${courseId}:`, dropped);
    return kept;
  }

  /** Write a quick check the learner can pass to skip a unit they already know. */
  async startTestOut(learnerId: string, courseId: string, unitId: string) {
    const course = await this.mustCourse(learnerId, courseId);
    const curriculum = await this.mustCurriculum(learnerId, courseId);
    const unit = findUnit(curriculum, unitId);
    if (!unit) throw new NotFoundError("Unit not found");
    const raw = await this.llm.structured({ system: CHECK_SYSTEM, user: checkUser(course.request, unit) + (await this.classGrounding(learnerId, courseId, unitQuery(unit), unit)), schema: UnitCheckSchema, effort: "medium", onUsage: await this.meter(learnerId, courseId, "check") });
    const check = { questions: await this.checkedItems(learnerId, courseId, course.request.topic, raw.questions, unit.objectives.length) };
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
        user: reviseUser(course.request, curriculum, progressSummary(curriculum, progress), feedback) + (course.class ? `\n\n${await this.classPlanningBrief(learnerId, courseId, course.class)}` : ""),
        schema: CurriculumSchema,
        effort: "high",
        onUsage: await this.meter(learnerId, courseId, "revision"),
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
      session: publicSession(session),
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

  /** The hidden lesson-plan text for a session's objectives, from every unit plan that exists. */
  private async lessonPlanFor(learnerId: string, courseId: string, curriculum: Curriculum, session: Session): Promise<string | null> {
    if (session.kind === "project") return null;
    const unitIds = [...new Set(allUnits(curriculum).filter((u) => u.objectives.some((o) => session.objectiveIds.includes(o.id))).map((u) => u.id))];
    const parts: string[] = [];
    for (const id of unitIds) {
      const plan = await this.storage.getDoc<LessonPlan>(learnerId, courseId, `lesson-plans/${id}`);
      if (plan) parts.push(lessonPlanBrief(plan, session.objectiveIds));
    }
    return parts.filter(Boolean).join("\n\n") || null;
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

    const context = tutorContext({
      request: course.request,
      curriculum,
      progress,
      unit,
      session,
      profile,
      journalTail: journal.slice(-3000),
      warmup: objectiveTexts(curriculum, session.warmupObjectiveIds ?? []),
      project: session.kind === "project" ? curriculum.modules.find((m) => m.id === session.unitId)?.project : null,
      lessonPlan: await this.lessonPlanFor(learnerId, courseId, curriculum, session),
      lessonResult: await this.lessonResultFor(learnerId, courseId, curriculum, session),
      strategy: session.strategy
        ? strategyBrief(session.strategy, evidenceSummary((await this.storage.getDoc<StrategyState>(learnerId, courseId, "strategy")) ?? emptyStrategyState()))
        : null,
      history: learnerHistory(
        curriculum,
        progress,
        (await this.storage.getDoc<EventLog>(learnerId, courseId, "events")) ?? [],
        [...session.objectiveIds, ...(session.warmupObjectiveIds ?? [])],
        new Date(session.startedAt),
      ),
      domains: sessionDomains(curriculum, session),
      timeSensitive: sessionTimeSensitive(curriculum, session),
      daysAway: daysSinceLastSession(await this.storage.listSessions(learnerId, courseId), session.id, new Date(session.startedAt)),
    });
    // Class courses: the passages of class material on this session's objectives.
    const sessionObjectives = allUnits(curriculum).flatMap((u) => u.objectives).filter((o) => session.objectiveIds.includes(o.id));
    const grounding = course.class
      ? await this.classGrounding(learnerId, courseId, `${unit.title} ${sessionObjectives.map((o) => o.text).join(" ")}`, session.kind === "learn" || session.kind === "review" ? unit : undefined)
      : "";
    // The first user message carries the course state; the conversation follows.
    const messages = [{ role: "user" as const, content: context + grounding }, ...session.turns.map((t) => ({ role: t.role, content: t.content }))];
    // The API requires alternating roles; merge the context with the first learner turn if needed.
    const merged = mergeConsecutive(messages);

    const key = `${learnerId}/${courseId}/${sessionId}`;
    if (this.activeReplies.has(key)) throw new ConflictError("The tutor is still answering your last message.");
    const onUsage = await this.meter(learnerId, courseId, "tutor");
    this.activeReplies.add(key);
    let reply = "";
    const filter = new DiagnosisFilter();
    try {
      for await (const chunk of this.llm.stream({ system: TUTOR_SYSTEM, messages: merged, onUsage })) {
        const visible = filter.push(chunk);
        if (visible) {
          reply += visible;
          yield visible;
        }
      }
      const rest = filter.end();
      if (rest) {
        reply += rest;
        yield rest;
      }
    } finally {
      // Save even a partial reply (browser closed mid-stream, network error) so
      // the learner's message and whatever the tutor said are never lost.
      this.activeReplies.delete(key);
      if (reply.trim()) session.turns.push({ role: "assistant", content: reply, at: new Date().toISOString(), ...(filter.note ? { note: filter.note } : {}) });
      if (reply.trim() || learnerMessage?.trim()) await this.storage.saveSession(learnerId, session);
    }
  }

  /** Review the transcript, update mastery + schedule, profile and journal. */
  endSession(learnerId: string, courseId: string, sessionId: string) {
    return this.withLock(`${learnerId}/${courseId}`, async () => {
      const r = await this.endSessionLocked(learnerId, courseId, sessionId);
      return { ...r, session: publicSession(r.session) };
    });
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

    const warmup = objectiveTexts(curriculum, session.warmupObjectiveIds ?? []);
    const answerKey = await this.lessonPlanFor(learnerId, courseId, curriculum, session);
    const graded = await this.llm.structured({ system: REVIEW_SYSTEM, user: reviewUser(unit, session, warmup, answerKey), schema: SessionReviewSchema, effort: "high", onUsage: await this.meter(learnerId, courseId, "review") });
    const { review, changes } = verifyReviewEvidence(graded, session.turns);
    if (changes.length) console.warn(`[nexed] review credit without learner quotes downgraded for ${session.id}:`, changes);
    const now = new Date();
    const assessedIds = review.objectives.filter((o) => attemptsOf(o) > 0).map((o) => o.id);
    let updated =
      session.kind === "practice" || session.kind === "project" || session.kind === "drill"
        ? applyPractice(progress, [...session.objectiveIds, ...warmup.map((w) => w.id)], review, sessionMinutes(session), now)
        : applyReview(progress, curriculum, unit.id, review, sessionMinutes(session), now, warmup.map((w) => w.id));
    if (session.kind === "learn" || session.kind === "review") updated = applyImplicitCredit(updated, curriculum, unit.id, review, assessedIds, now);
    await this.storage.saveProgress(learnerId, courseId, updated);
    await this.recordLearning(learnerId, courseId, session, review, progress, updated, warmup.map((w) => w.id), now);

    const profile = await this.storage.getProfile(learnerId, courseId);
    const newProfile = await this.llm.text({ system: PROFILE_SYSTEM, user: profileUser(profile, review.summary, review.strengths, review.misconceptions), onUsage: await this.meter(learnerId, courseId, "profile") });
    if (newProfile.trim()) await this.storage.saveProfile(learnerId, courseId, newProfile.trim() + "\n");

    await this.storage.appendJournal(
      learnerId,
      courseId,
      [
        `## ${session.endedAt.slice(0, 10)} · ${{ review: "Review", practice: "Practice", learn: "Lesson", project: "Project", drill: "Weak-spot drill" }[session.kind]}: ${unit.title}`,
        "",
        review.summary,
        "",
        ...review.objectives.map(
          (o) =>
            `- ${o.id}: mastery ${(updated.objectives[o.id]?.mastery ?? o.mastery).toFixed(2)} · ${o.correctUnaided} unaided, ${o.correctWithHelp} with help, ${o.incorrect} wrong${o.transfer ? ", transferred" : ""} (${o.evidence})`,
        ),
        review.calibration && !/not observed/i.test(review.calibration) ? `\nConfidence: ${review.calibration}` : "",
        review.misconceptions.length ? `\nOpen misconceptions: ${review.misconceptions.join("; ")}` : "",
        `\nNext: ${review.nextFocus}`,
        session.strategy
          ? `Teaching strategy: ${Object.entries(session.strategy.strategy).map(([k, v]) => `${k} ${v.replace(/_/g, " ")}`).join(", ")}${Object.values(session.strategy.source).includes("explore") ? " (trying a variation)" : ""}`
          : "",
      ].join("\n"),
    );
    await this.storage.saveSession(learnerId, session);
    const course = await this.mustCourse(learnerId, courseId);
    const allDone = Object.values(updated.units).every((u) => u.status === "completed" || u.status === "skipped");
    await this.storage.saveCourse({ ...course, status: allDone ? "completed" : "active", updatedAt: new Date().toISOString() });
    // Where each assessed skill now stands in the weak-spot loop, for the learner.
    const skills = assessedIds
      .filter((id) => updated.objectives[id])
      .map((id) => {
        const p = updated.objectives[id];
        const state = skillState(p);
        return { id, text: objectiveTexts(curriculum, [id])[0]?.text ?? id, state, status: skillStatusLine(state, confirmationsOf(p)), nextCheck: p.nextReview };
      });
    return { session, review, skills, drillAvailable: pickDrill(curriculum, updated).length > 0 };
  }

  /**
   * Append the session's attempt-level events and update the teaching-strategy
   * policy: reward strategies whose objectives were just retrieved after a
   * delay, then remember this session's strategy for the objectives it taught.
   */
  private async recordLearning(
    learnerId: string,
    courseId: string,
    session: Session,
    review: SessionReview,
    before: Progress,
    after: Progress,
    warmupIds: string[],
    now: Date,
  ) {
    const log = (await this.storage.getDoc<EventLog>(learnerId, courseId, "events")) ?? [];
    const startedAt = new Date(session.startedAt);
    const valid = new Set([...session.objectiveIds, ...warmupIds]);
    const events: LearningEvent[] = review.objectives
      .filter((o) => valid.has(o.id) && attemptsOf(o) > 0)
      .map((o) => {
        const prev = before.objectives[o.id];
        return {
          at: now.toISOString(),
          sessionId: session.id,
          sessionKind: session.kind,
          unitId: session.unitId,
          objectiveId: o.id,
          role: warmupIds.includes(o.id) ? "warmup" : "core",
          correctUnaided: Math.max(0, o.correctUnaided),
          correctWithHelp: Math.max(0, o.correctWithHelp),
          incorrect: Math.max(0, o.incorrect),
          hintsUsed: Math.max(0, o.hintsUsed ?? 0),
          confidentErrors: Math.max(0, o.confidentErrors ?? 0),
          transfer: !!o.transfer,
          firstAttempt: o.firstAttempt,
          graderConfidence: Math.max(0, Math.min(1, o.graderConfidence ?? 0.5)),
          judged: o.mastery,
          masteryBefore: prev?.mastery ?? 0,
          masteryAfter: after.objectives[o.id]?.mastery ?? prev?.mastery ?? 0,
          predictedRecall: prev?.lastReviewed ? Math.round(currentRecall(prev, startedAt) * 1000) / 1000 : null,
          daysSinceLast: prev?.lastReviewed ? Math.round(((startedAt.getTime() - new Date(prev.lastReviewed).getTime()) / 86400000) * 100) / 100 : null,
          ...(session.strategy ? { strategy: session.strategy } : {}),
        };
      });
    if (events.length) await this.storage.saveDoc(learnerId, courseId, "events", [...log, ...events]);

    let state = (await this.storage.getDoc<StrategyState>(learnerId, courseId, "strategy")) ?? emptyStrategyState();
    // Any retrieval of earlier material is a delayed outcome for the strategy that taught it.
    state = applyRewards(state, events, session.id, now);
    // Objectives first taught or re-taught this session wait for their own delayed test.
    if (session.strategy && session.kind === "learn") {
      const taught = events.filter((e) => e.role === "core").map((e) => e.objectiveId);
      state = recordChoice(state, session.id, session.strategy, taught, now);
    }
    await this.storage.saveDoc(learnerId, courseId, "strategy", { ...state, lastAffect: review.affect ?? null });
  }
}

/** The "how NexEd teaches you" memory tab: what the strategy policy and learner model have learned. */
function teachingMarkdown(m: { events: number; whatWorks: string[]; pendingRewards: number; rewards: number; prediction: ReturnType<typeof predictionQuality> }) {
  const lines = [
    "# How NexEd adapts to you",
    "",
    "Each session uses a teaching strategy picked for you: how new ideas are introduced (worked example, partly worked, or try it first), when hints start, how hard problems are, and who does the explaining. It starts from what research says works for someone at your level, occasionally tries a variation, and keeps what helps you *remember later without help*, which is measured the next time each idea comes back in a warm-up or review.",
    "",
    `- Learning events recorded: ${m.events}`,
    `- Delayed recall checks so far: ${m.rewards} (${m.pendingRewards} sessions still waiting for theirs)`,
  ];
  if (m.whatWorks.length) lines.push("", "## What has worked for you", "", ...m.whatWorks.map((w) => `- ${w}`));
  else lines.push("", "_Not enough evidence yet to say which strategies work best for you. It takes a few sessions plus their follow-up reviews._");
  if (m.prediction && m.prediction.n >= 10)
    lines.push("", "## How well NexEd predicts your recall", "", `Over ${m.prediction.n} checks: log loss ${m.prediction.logLoss} (lower is better), actual recall rate ${Math.round(m.prediction.baseRate * 100)}%.`);
  return lines.join("\n");
}

/** A session as the learner's browser may see it: without the tutor's private notes. */
function publicSession(session: Session): Session {
  return { ...session, turns: session.turns.map(({ note: _n, ...t }) => t) };
}

/** The unit a session teaches; for practice, a mixed pseudo unit of the chosen objectives. */
function sessionUnit(curriculum: Curriculum, session: Session): Unit | undefined {
  if (session.kind === "project") {
    const m = curriculum.modules.find((x) => x.id === session.unitId);
    if (!m?.project) return undefined;
    return {
      id: m.id,
      title: m.project.title,
      summary: m.project.brief,
      objectives: m.units.flatMap((u) => u.objectives).filter((o) => session.objectiveIds.includes(o.id)),
      prerequisites: [],
      estimatedMinutes: 60,
      priority: "core",
      alreadyKnown: false,
    };
  }
  if (session.kind !== "practice" && session.kind !== "drill") return findUnit(curriculum, session.unitId);
  const byId = new Map(allUnits(curriculum).flatMap((u) => u.objectives.map((o) => [o.id, { ...o, text: `${o.text} (from: ${u.title})` }] as const)));
  const drill = session.kind === "drill";
  return {
    id: drill ? DRILL_UNIT_ID : PRACTICE_UNIT_ID,
    title: drill ? "Weak-spot drill" : "Mixed practice",
    summary: drill ? "Fresh problems on what you haven't nailed yet, until you get them" : "Varied problems across units you have studied",
    objectives: session.objectiveIds.map((id) => byId.get(id)).filter((o): o is NonNullable<typeof o> => !!o),
    prerequisites: [],
    estimatedMinutes: 30,
    priority: "core",
    alreadyKnown: false,
  };
}

function objectiveTexts(curriculum: Curriculum, ids: string[]) {
  const byId = new Map(allUnits(curriculum).flatMap((u) => u.objectives.map((o) => [o.id, `${o.text} (from: ${u.title})`] as const)));
  return ids.filter((id) => byId.has(id)).map((id) => ({ id, text: byId.get(id)! }));
}

/** A module's project opens once its core and important units are done. */
export function projectAvailable(module: Curriculum["modules"][number], progress: { units: Record<string, { status: string }> }) {
  return module.units.filter((u) => u.priority !== "optional").every((u) => ["completed", "skipped"].includes(progress.units[u.id]?.status ?? ""));
}

/** Sessions idle this long are considered abandoned. */
/** Mastery after the end-of-lesson quiz: below HELD so the tutor's transfer check still decides. */
const LESSON_CORRECT = 0.6;
const LESSON_MISSED = 0.3;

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
