import { listChatGPTModels } from "@/src/providers/chatgpt-llm";
import { errorResponse, providers } from "@/src/server";

/** Models the connected ChatGPT account can use. */
export async function GET() {
  try {
    return Response.json({ models: await listChatGPTModels(providers().tokens) });
  } catch (e) {
    return errorResponse(e);
  }
}
