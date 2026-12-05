import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

const Body = z.object({ unitId: z.string(), kind: z.enum(["learn", "review", "practice", "project", "drill"]).default("learn"), assessmentId: z.string().max(40).optional() });

export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    const session = await app().startSession(await currentLearnerId(req), courseId, parsed.data.unitId, parsed.data.kind, { assessmentId: parsed.data.assessmentId });
    return Response.json({ session });
  } catch (e) {
    return errorResponse(e);
  }
}
