import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

const Body = z.object({
  ratings: z.record(z.string(), z.enum(["know", "rusty", "new"])),
  answers: z.array(z.object({ questionId: z.string(), choice: z.number().int().nullable() })),
});

/** Grade the prerequisite check. */
export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid answers" }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    return Response.json(await app().submitPrereqCheck(await currentLearnerId(req), courseId, parsed.data.ratings, parsed.data.answers));
  } catch (e) {
    return errorResponse(e);
  }
}
