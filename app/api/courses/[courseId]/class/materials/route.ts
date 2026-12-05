import { randomUUID } from "node:crypto";
import { cap, extractText, htmlToText, tidy } from "@/src/class/extract";
import type { ClassMaterial } from "@/src/class/types";
import { isOpenToPublic } from "@/src/platform/access-gate";
import { app, currentLearnerId, errorResponse } from "@/src/server";

export const maxDuration = 300;

type Ctx = { params: Promise<{ courseId: string }> };
const mid = () => randomUUID().replace(/-/g, "").slice(0, 10);
const MAX_FILE = 40 * 1024 * 1024;

/** Read a web page or PDF link the learner added. */
async function fetchLink(url: string): Promise<{ title: string; text: string; warning?: string }> {
  const res = await fetch(url, { redirect: "follow", headers: { "User-Agent": "NexEd study-guide reader", Accept: "text/html,application/pdf,text/plain;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return { title: url, text: `Link: ${url}`, warning: `The page returned an error (${res.status}); only the link was saved.` };
  const type = res.headers.get("content-type") ?? "";
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (type.includes("html")) {
    const html = new TextDecoder().decode(bytes);
    const title = htmlToText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || url;
    const main = html.match(/<(main|article)[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
    const text = htmlToText(main);
    return { title, text: cap(text), ...(text.length < 100 ? { warning: "Little text found; the page may need a login or JavaScript. Download it as PDF and upload that instead." } : {}) };
  }
  const name = new URL(url).pathname.split("/").pop() || url;
  const out = await extractText(bytes, name, type);
  return { title: decodeURIComponent(name), ...out };
}

/** Add files (PDF, slides, docs, text), a link, or a typed note to the class. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const { courseId } = await ctx.params;
    const learnerId = await currentLearnerId(req);
    const form = await req.formData().catch(() => null);
    if (!form) return Response.json({ error: "Upload failed. Files over about 4 MB can't be uploaded to a hosted NexEd; run it on your computer for big files." }, { status: 400 });
    const now = new Date().toISOString();
    const items: ClassMaterial[] = [];
    for (const f of form.getAll("file")) {
      if (!(f instanceof File) || !f.size) continue;
      if (f.size > MAX_FILE) {
        items.push({ id: mid(), kind: "upload", title: f.name, text: "", source: f.name, warning: "Over 40 MB, skipped. Split it or export just the pages you need.", addedAt: now });
        continue;
      }
      const { text, warning } = await extractText(new Uint8Array(await f.arrayBuffer()), f.name, f.type);
      items.push({ id: mid(), kind: "upload", title: f.name, text, source: f.name, ...(warning ? { warning } : {}), addedAt: now });
    }
    const link = String(form.get("link") ?? "").trim();
    if (link) {
      let url: URL;
      try {
        url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
      } catch {
        return Response.json({ error: "That link doesn't look like a web address." }, { status: 400 });
      }
      if (isOpenToPublic()) items.push({ id: mid(), kind: "link", title: url.toString(), text: `Link: ${url}`, url: url.toString(), source: "link", warning: "The public demo saves links without reading them.", addedAt: now });
      else {
        const got = await fetchLink(url.toString()).catch(() => ({ title: url.toString(), text: `Link: ${url}`, warning: "Couldn't open the link; only the address was saved." }));
        items.push({ id: mid(), kind: "link", title: got.title.slice(0, 200), text: got.text, url: url.toString(), source: "link", ...(got.warning ? { warning: got.warning } : {}), addedAt: now });
      }
    }
    const note = tidy(String(form.get("note") ?? ""));
    if (note) items.push({ id: mid(), kind: "note", title: String(form.get("noteTitle") ?? "").trim().slice(0, 200) || "My notes", text: cap(note), source: "typed note", addedAt: now });
    if (!items.length) return Response.json({ error: "Choose a file, paste a link or type a note." }, { status: 400 });
    await app().addClassMaterials(learnerId, courseId, items);
    return Response.json({ added: items.map(({ text, ...m }) => ({ ...m, chars: text.length })) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Remove one piece of material. */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const { courseId } = await ctx.params;
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return Response.json({ error: "Missing id" }, { status: 400 });
    await app().removeClassMaterial(await currentLearnerId(req), courseId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
