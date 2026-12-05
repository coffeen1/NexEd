import { app, currentLearnerId, errorResponse } from "@/src/server";

// Curriculum planning runs as a pipeline of deliberate stages (evidence, research, map,
// draft, critique, refine). Each POST runs one stage, so each request stays
// inside Vercel Hobby's 300 s limit and the page can show progress between them.
export const maxDuration = 300;

/** Run the next planning stage. Returns the pipeline's progress, and the curriculum once it is finished. */
export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await ctx.params;
    return Response.json(await app().buildCurriculumStep(await currentLearnerId(req), courseId));
  } catch (e) {
    return errorResponse(e);
  }
}

/** Where planning is up to. */
export async function GET(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await ctx.params;
    return Response.json({ pipeline: await app().planningStatus(await currentLearnerId(req), courseId) });
  } catch (e) {
    return errorResponse(e);
  }
}
