import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

const Body = z.object({ answers: z.array(z.object({ questionId: z.string(), choice: z.number().int().nullable() })) });

export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid answers" }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    const results = await app().submitPlacement(await currentLearnerId(req), courseId, parsed.data.answers);
    return Response.json({ results });
  } catch (e) {
    return errorResponse(e);
  }
}
