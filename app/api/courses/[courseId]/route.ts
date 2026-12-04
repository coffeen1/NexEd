import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

const Patch = z.object({ archived: z.boolean() });

export async function PATCH(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  const parsed = Patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    return Response.json({ course: await app().setArchived(await currentLearnerId(req), courseId, parsed.data.archived) });
  } catch (e) {
    return errorResponse(e);
  }
}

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
