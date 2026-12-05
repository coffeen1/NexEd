import { z } from "zod";
import { CourseRequestSchema, LEVELS } from "@/src/engine/types";
import { NoAIAccountError } from "@/src/providers/status";
import { aiStatus, app, currentLearnerId, errorResponse } from "@/src/server";

export async function GET(req: Request) {
  try {
    const learnerId = await currentLearnerId(req);
    return Response.json({ courses: await app().listCourses(learnerId) });
  } catch (e) {
    return errorResponse(e);
  }
}

const Body = CourseRequestSchema.extend({ placement: z.boolean().default(true) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please fill in the topic and levels." }, { status: 400 });
  if (parsed.data.targetLevel === parsed.data.currentLevel || LEVELS.indexOf(parsed.data.targetLevel) < LEVELS.indexOf(parsed.data.currentLevel))
    return Response.json({ error: "Pick a target level above your current level." }, { status: 400 });
  try {
    // Refuse up front, even without a placement quiz, so no half-made course is left behind.
    const status = await aiStatus();
    if (!status.ready) throw new NoAIAccountError(status.problem ?? undefined);
    const { placement, ...request } = parsed.data;
    const course = await app().createCourse(await currentLearnerId(req), request, placement, { demo: status.demo });
    return Response.json({ course });
  } catch (e) {
    return errorResponse(e);
  }
}
