import { app, currentLearnerId, errorResponse } from "@/src/server";

export async function GET(req: Request, ctx: { params: Promise<{ courseId: string; sessionId: string }> }) {
  try {
    const { courseId, sessionId } = await ctx.params;
    return Response.json({ session: await app().getSession(await currentLearnerId(req), courseId, sessionId) });
  } catch (e) {
    return errorResponse(e);
  }
}
