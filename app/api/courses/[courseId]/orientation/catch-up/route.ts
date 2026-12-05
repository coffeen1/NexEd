import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

/** Writing the orientation or a catch-up module is one long model call. */
export const maxDuration = 300;

const Body = z.object({ kind: z.enum(["bridge", "course", "skip"]) });

/** Catch up on missing prerequisites: bridge units in this course, a separate linked course, or carry on. */
export async function POST(req: Request, ctx: { params: Promise<{ courseId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid choice" }, { status: 400 });
  try {
    const { courseId } = await ctx.params;
    return Response.json(await app().catchUp(await currentLearnerId(req), courseId, parsed.data.kind));
  } catch (e) {
    return errorResponse(e);
  }
}
