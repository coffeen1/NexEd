import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

/** Writing a lesson (plus its answer key, the first time) can take a few minutes. */
export const maxDuration = 300;

type Ctx = { params: Promise<{ courseId: string; unitId: string }> };

/** The unit's lesson, written on first open, and the learner's progress through it. */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const { courseId, unitId } = await ctx.params;
    return Response.json(await app().lesson(await currentLearnerId(req), courseId, unitId));
  } catch (e) {
    return errorResponse(e);
  }
}

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("check"),
    sectionId: z.string(),
    choice: z.number().int().min(0).optional(),
    text: z.string().max(4000).optional(),
    selfRating: z.enum(["got_it", "partly", "missed"]).optional(),
  }),
  z.object({ action: z.literal("recall"), text: z.string().trim().max(8000) }),
  z.object({ action: z.literal("read"), sectionId: z.string() }),
  z.object({ action: z.literal("ask"), sectionId: z.string().nullable(), question: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal("rewrite") }),
  z.object({ action: z.literal("quiz"), answers: z.array(z.object({ questionId: z.string(), choice: z.number().int().nullable() })) }),
]);

/** Answer a section check, mark a part read, ask about a part, rewrite the lesson in the current format, save the end-of-lesson recall, or submit the quiz. */
export async function POST(req: Request, ctx: Ctx) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const { courseId, unitId } = await ctx.params;
    const learnerId = await currentLearnerId(req);
    const b = parsed.data;
    const nexed = app();
    if (b.action === "check") return Response.json(await nexed.answerLessonCheck(learnerId, courseId, unitId, b.sectionId, b));
    if (b.action === "read") return Response.json(await nexed.markLessonRead(learnerId, courseId, unitId, b.sectionId));
    if (b.action === "ask") return Response.json(await nexed.askAboutLesson(learnerId, courseId, unitId, b.sectionId, b.question));
    if (b.action === "rewrite") return Response.json(await nexed.rewriteLesson(learnerId, courseId, unitId));
    if (b.action === "recall") return Response.json(await nexed.saveLessonRecall(learnerId, courseId, unitId, b.text));
    return Response.json(await nexed.submitLessonQuiz(learnerId, courseId, unitId, b.answers));
  } catch (e) {
    return errorResponse(e);
  }
}
