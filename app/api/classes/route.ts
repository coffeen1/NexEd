import { z } from "zod";
import { sampleAssessments, sampleMaterials, SAMPLE_CLASS_NAME } from "@/src/class/sample";
import { canvasBlockedReason, canvasErrorResponse, savedCanvas } from "@/src/class/server";
import { NoAIAccountError } from "@/src/providers/status";
import { aiStatus, app, currentLearnerId, errorResponse } from "@/src/server";

// Importing a big Canvas course downloads and reads many files.
export const maxDuration = 300;

const Body = z.discriminatedUnion("source", [
  z.object({ source: z.literal("canvas"), courseId: z.number().int().positive(), hoursPerWeek: z.number().min(0.5).max(80).default(5) }),
  z.object({ source: z.literal("manual"), name: z.string().trim().min(2).max(200), hoursPerWeek: z.number().min(0.5).max(80).default(5) }),
  z.object({ source: z.literal("sample"), hoursPerWeek: z.number().min(0.5).max(80).default(5) }),
]);

/** Start a "study for my class" course from Canvas, from scratch (uploads to follow), or from the sample class. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pick a class to study for." }, { status: 400 });
  try {
    const status = await aiStatus();
    if (!status.ready) throw new NoAIAccountError(status.problem ?? undefined);
    const learnerId = await currentLearnerId(req);
    const body = parsed.data;
    if (body.source === "sample") {
      const course = await app().createClassCourse(learnerId, {
        info: { name: SAMPLE_CLASS_NAME, source: "sample" },
        materials: sampleMaterials(),
        assessments: sampleAssessments(),
        hoursPerWeek: body.hoursPerWeek,
        demo: status.demo,
      });
      return Response.json({ course, warnings: [] });
    }
    if (body.source === "manual") {
      const course = await app().createClassCourse(learnerId, { info: { name: body.name, source: "manual" }, materials: [], assessments: [], hoursPerWeek: body.hoursPerWeek, demo: status.demo });
      return Response.json({ course, warnings: [] });
    }
    const blocked = canvasBlockedReason();
    if (blocked) return Response.json({ error: blocked }, { status: 403 });
    const canvas = await savedCanvas();
    const imported = await canvas.importCourse(body.courseId);
    const course = await app().createClassCourse(learnerId, {
      info: { name: imported.courseCode && !imported.name.includes(imported.courseCode) ? `${imported.courseCode}: ${imported.name}` : imported.name, source: "canvas", canvas: { baseUrl: canvas.baseUrl, courseId: body.courseId, courseCode: imported.courseCode } },
      materials: imported.materials,
      assessments: imported.assessments,
      hoursPerWeek: body.hoursPerWeek,
      demo: status.demo,
    });
    return Response.json({ course, warnings: imported.warnings });
  } catch (e) {
    return canvasErrorResponse(e) ?? errorResponse(e);
  }
}
