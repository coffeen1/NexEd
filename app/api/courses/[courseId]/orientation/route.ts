import { app, currentLearnerId, errorResponse } from "@/src/server";

/** Writing the orientation or a catch-up module is one long model call. */
export const maxDuration = 300;

/** Write the course orientation and prerequisite check (once; later calls return the saved one). */
export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  try {
    const { courseId } = await ctx.params;
    return Response.json({ orientation: await app().ensureOrientation(await currentLearnerId(req), courseId) });
  } catch (e) {
    return errorResponse(e);
  }
}
