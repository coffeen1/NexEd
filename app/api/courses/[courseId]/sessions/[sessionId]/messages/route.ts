import { z } from "zod";
import { app, currentLearnerId, errorResponse } from "@/src/server";

const Body = z.object({ message: z.string().max(20000).nullable().default(null) });

/** Streams the tutor's reply as plain text chunks. */
export async function POST(req: Request, ctx: { params: Promise<{ courseId: string; sessionId: string }> }) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid message" }, { status: 400 });
  const { courseId, sessionId } = await ctx.params;
  const learnerId = await currentLearnerId(req);
  const gen = app().tutorReply(learnerId, courseId, sessionId, parsed.data.message);
  // Pull the first chunk before responding so setup errors become proper HTTP errors.
  let first: IteratorResult<string>;
  try {
    first = await gen.next();
  } catch (e) {
    return errorResponse(e);
  }
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        if (!first.done) controller.enqueue(encoder.encode(first.value));
        for await (const chunk of gen) controller.enqueue(encoder.encode(chunk));
      } catch (e) {
        console.error(e);
        controller.enqueue(encoder.encode("\n\n_(Connection to the tutor failed. Please send your message again.)_"));
      }
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
