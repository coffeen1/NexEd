import { app, currentLearnerId, errorResponse } from "@/src/server";

export async function GET(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await ctx.params;
    return Response.json(await app().overview(await currentLearnerId(req), courseId));
  } catch (e) {
    return errorResponse(e);
  }
}
