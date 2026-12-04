import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

const Body = z.object({ answers: z.array(z.object({ questionId: z.string(), choice: z.number().int().nullable() })) });

export async function POST(req: Request, ctx: { params: Promise<{ courseId: string; unitId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid answers" }, { status: 400 });
  try {
    const { courseId, unitId } = await ctx.params;
    return Response.json(await app().submitTestOut(await currentLearnerId(req), courseId, unitId, parsed.data.answers));
  } catch (e) {
    return errorResponse(e);
  }
}
