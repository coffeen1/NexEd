import { app, currentLearnerId, errorResponse } from "@/src/server";

// Planning a large curriculum can take a few minutes.
export const maxDuration = 600;

export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await ctx.params;
    const curriculum = await app().buildCurriculum(await currentLearnerId(req), courseId);
    return Response.json({ curriculum });
  } catch (e) {
    return errorResponse(e);
  }
}
