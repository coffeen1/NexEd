import { app, currentLearnerId, errorResponse } from "@/src/server";

export async function GET(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await ctx.params;
    const learnerId = await currentLearnerId(req);
    await app().finalizeStaleSessions(learnerId, courseId);
    return Response.json(await app().overview(learnerId, courseId));
  } catch (e) {
    return errorResponse(e);
  }
}
