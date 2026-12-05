import { z } from "zod";
import { ASSESSMENT_KINDS } from "@/src/class/types";
import { canvasBlockedReason, canvasErrorResponse, savedCanvas } from "@/src/class/server";
import { app, currentLearnerId, errorResponse } from "@/src/server";

export const maxDuration = 300;

type Ctx = { params: Promise<{ courseId: string }> };

/** The class's material, dates and study guide. */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const { courseId } = await ctx.params;
    return Response.json(await app().classView(await currentLearnerId(req), courseId));
  } catch (e) {
    return errorResponse(e);
  }
}

const Assessments = z.object({
  assessments: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        title: z.string().trim().min(1).max(200),
        kind: z.enum(ASSESSMENT_KINDS),
        dueAt: z.string().max(40).nullable(),
        points: z.number().nullable().optional(),
        description: z.string().max(4000).optional(),
        origin: z.enum(["canvas", "user", "guide"]),
      }),
    )
    .max(300),
});

/** Save the learner's corrected quiz and exam dates. */
export async function PUT(req: Request, ctx: Ctx) {
  const parsed = Assessments.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Each quiz or exam needs a name." }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    await app().saveClassAssessments(await currentLearnerId(req), courseId, parsed.data.assessments);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

const Action = z.object({ action: z.enum(["ready", "resync", "guide"]) });

/**
 * ready: material is in, start planning.
 * resync: pull the latest from Canvas, keeping uploads and edits.
 * guide: rewrite the study guide from all current material.
 */
export async function POST(req: Request, ctx: Ctx) {
  const parsed = Action.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Unknown action" }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    const learnerId = await currentLearnerId(req);
    if (parsed.data.action === "ready") {
      await app().setClassReady(learnerId, courseId);
      return Response.json({ ok: true });
    }
    if (parsed.data.action === "guide") return Response.json({ guide: await app().rewriteStudyGuide(learnerId, courseId) });
    const blocked = canvasBlockedReason();
    if (blocked) return Response.json({ error: blocked }, { status: 403 });
    const view = await app().classView(learnerId, courseId);
    if (!view.info.canvas) return Response.json({ error: "This class wasn't imported from Canvas." }, { status: 400 });
    const canvas = await savedCanvas();
    if (canvas.baseUrl !== view.info.canvas.baseUrl) return Response.json({ error: `Connect the Canvas this class came from (${view.info.canvas.baseUrl}) first.` }, { status: 400 });
    const fresh = await canvas.importCourse(view.info.canvas.courseId);
    const counts = await app().replaceCanvasImport(learnerId, courseId, fresh);
    return Response.json({ ...counts, warnings: fresh.warnings });
  } catch (e) {
    return canvasErrorResponse(e) ?? errorResponse(e);
  }
}
