import { strFromU8, unzipSync } from "fflate";
import { MAX_MATERIAL_CHARS } from "./types";

/**
 * Turn class files into plain text the AI can read: PDFs (lecture slides,
 * readings, past exams), PowerPoint and Word files, HTML pages and plain text.
 * Nothing is sent anywhere; extraction runs on this server.
 */

export type Extracted = { text: string; warning?: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", times: "×", divide: "÷", minus: "−", le: "≤", ge: "≥", ne: "≠", plusmn: "±", deg: "°", sup2: "²", sup3: "³", frac12: "½" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Canvas pages, syllabi and descriptions are HTML. Keep the structure readable: headings, lists, table cells. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  let s = html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<img[^>]*alt="([^"]+)"[^>]*>/gi, " [image: $1] ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<h([1-6])[^>]*>/gi, (_m, n: string) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/(p|div|h[1-6]|tr|table|section|article|blockquote|pre|ul|ol)>/gi, "\n")
    .replace(/<(td|th)[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  return tidy(s);
}

export function tidy(s: string): string {
  return s
    .replace(/\r/g, "")
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function cap(text: string, max = MAX_MATERIAL_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}\n\n[…truncated: the rest of this document was too long to keep]` : text;
}

function extOf(name: string) {
  return name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
}

/** Text runs inside Office Open XML parts, one paragraph per line. */
function xmlRuns(xml: string, para: RegExp, run: RegExp): string {
  return xml
    .split(para)
    .map((p) => [...p.matchAll(run)].map((m) => decodeEntities(m[1])).join(""))
    .filter((l) => l.trim())
    .join("\n");
}

function pptxText(buf: Uint8Array): string {
  const files = unzipSync(buf, { filter: (f) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(f.name) });
  const num = (n: string) => Number(n.match(/(\d+)\.xml$/)?.[1] ?? 0);
  const slides = Object.keys(files).filter((n) => n.includes("/slides/")).sort((a, b) => num(a) - num(b));
  return slides
    .map((name) => {
      const body = xmlRuns(strFromU8(files[name]), /<\/a:p>/, /<a:t>([^<]*)<\/a:t>/g);
      const notesName = `ppt/notesSlides/notesSlide${num(name)}.xml`;
      const notes = files[notesName] ? xmlRuns(strFromU8(files[notesName]), /<\/a:p>/, /<a:t>([^<]*)<\/a:t>/g).replace(/^\d+$/gm, "").trim() : "";
      return `## Slide ${num(name)}\n${body}${notes ? `\nSpeaker notes: ${notes}` : ""}`;
    })
    .join("\n\n");
}

function docxText(buf: Uint8Array): string {
  const files = unzipSync(buf, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  return xml ? xmlRuns(strFromU8(xml), /<\/w:p>/, /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g) : "";
}

async function pdfText(buf: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(buf);
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map((t, i) => `## Page ${i + 1}\n${t}`).join("\n\n");
}

const TEXT_EXT = new Set(["txt", "md", "markdown", "csv", "tsv", "json", "tex", "py", "r", "m", "sql", "js", "ts", "java", "c", "cpp", "rtf"]);

/** Extract readable text from a file's bytes. Never throws: failures come back as a warning. */
export async function extractText(bytes: Uint8Array, filename: string, mime = ""): Promise<Extracted> {
  const ext = extOf(filename);
  try {
    let text = "";
    if (ext === "pdf" || mime === "application/pdf") text = await pdfText(bytes);
    else if (ext === "pptx" || mime.includes("presentationml")) text = pptxText(bytes);
    else if (ext === "docx" || mime.includes("wordprocessingml")) text = docxText(bytes);
    else if (ext === "html" || ext === "htm" || mime.includes("html")) text = htmlToText(new TextDecoder().decode(bytes));
    else if (TEXT_EXT.has(ext) || mime.startsWith("text/")) text = new TextDecoder().decode(bytes);
    else if (ext === "ppt" || ext === "doc" || ext === "key" || ext === "pages")
      return { text: "", warning: `Old or Apple ${ext.toUpperCase()} files can't be read. Save it as PDF (or .pptx/.docx) and add it again.` };
    else return { text: "", warning: `NexEd can't read .${ext || "unknown"} files yet. PDF, PowerPoint (.pptx), Word (.docx) and text files work.` };
    text = tidy(text);
    // Scanned PDFs have pages but no text layer.
    if (text.replace(/## (Page|Slide) \d+/g, "").trim().length < 40)
      return { text, warning: "Almost no text found. If this is a scanned PDF or images of slides, export a text PDF instead." };
    return { text: cap(text) };
  } catch (e) {
    return { text: "", warning: `Couldn't read this file (${e instanceof Error ? e.message.slice(0, 120) : "unknown error"}).` };
  }
}

export const READABLE_TYPES = ".pdf,.pptx,.docx,.txt,.md,.csv,.html,.htm,.tex";
