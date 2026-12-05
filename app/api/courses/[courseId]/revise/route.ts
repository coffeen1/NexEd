import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

// 300 s is the most Vercel's Hobby plan allows; curriculum calls stream, so this is ample.
export const maxDuration = 300;

const Body = z.object({ feedback: z.string().trim().min(3).max(2000) });

export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Tell NexEd what to change (a sentence or two)." }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    return Response.json({ curriculum: await app().revisePlan(await currentLearnerId(req), courseId, parsed.data.feedback) });
  } catch (e) {
    return errorResponse(e);
  }
}
