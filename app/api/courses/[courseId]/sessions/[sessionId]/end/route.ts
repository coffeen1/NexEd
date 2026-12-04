import { app, currentLearnerId, errorResponse } from "@/src/server";

export async function POST(req: Request, ctx: { params: Promise<{ courseId: string; sessionId: string }> }) {
  try {
    const { courseId, sessionId } = await ctx.params;
    return Response.json(await app().endSession(await currentLearnerId(req), courseId, sessionId));
  } catch (e) {
    return errorResponse(e);
  }
}
