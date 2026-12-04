import { z } from "zod";
import { CourseRequestSchema } from "@/src/engine/types";
import { app, currentLearnerId, errorResponse } from "@/src/server";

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
  try {
    const { placement, ...request } = parsed.data;
    const course = await app().createCourse(await currentLearnerId(req), request, placement);
    return Response.json({ course });
  } catch (e) {
    return errorResponse(e);
  }
}
