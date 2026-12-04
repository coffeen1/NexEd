import { app, currentLearnerId, errorResponse } from "@/src/server";

/** Generate a quick check the learner can pass to skip this unit. */
export async function POST(req: Request, ctx: { params: Promise<{ courseId: string; unitId: string }> }) {
  try {
    const { courseId, unitId } = await ctx.params;
    return Response.json(await app().startTestOut(await currentLearnerId(req), courseId, unitId));
  } catch (e) {
    return errorResponse(e);
  }
}
