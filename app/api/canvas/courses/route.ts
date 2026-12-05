import { canvasBlockedReason, canvasErrorResponse, savedCanvas } from "@/src/class/server";
import { errorResponse } from "@/src/server";

/** The student's Canvas courses, to pick one to study for. */
export async function GET() {
  const blocked = canvasBlockedReason();
  if (blocked) return Response.json({ error: blocked }, { status: 403 });
  try {
    return Response.json({ courses: await (await savedCanvas()).listCourses() });
  } catch (e) {
    return canvasErrorResponse(e) ?? errorResponse(e);
  }
}
