/**
 * Prepare model-written Markdown for math rendering (remark-math + KaTeX).
 *
 * Models write math in several styles: `$...$`, `$$...$$`, `\(...\)` and
 * `\[...\]`. They also write money: "$75,000 a year, or $1.5 million". This
 * turns the LaTeX bracket styles into dollar style and escapes any dollar sign
 * that is money rather than math, so prices never get typeset as formulas.
 *
 * A single `$` pair counts as math only if (like Pandoc's rule) the opening `$`
 * is not followed by a space, the closing `$` is not preceded by a space and is
 * not followed by a digit, and both are in the same paragraph. Code spans and
 * fenced code blocks are left alone.
 */
export function prepareMath(text: string): string {
  if (!text || (!text.includes("$") && !text.includes("\\(") && !text.includes("\\["))) return text;
  // Split out fenced code blocks and inline code so they are never touched.
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  return parts.map((p, i) => (i % 2 === 1 ? p : fixProse(p))).join("");
}

function fixProse(s: string): string {
  // \[ ... \] becomes display math, \( ... \) inline math.
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`);
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
  // A formula alone on its line, written $$...$$, is display math (remark-math needs the $$ on their own lines for that).
  s = s.replace(/^[ \t]*\$\$([^\n$]+?)\$\$[ \t]*$/gm, (_m, inner: string) => `$$\n${inner.trim()}\n$$`);
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length) {
      out += c + s[i + 1];
      i += 2;
      continue;
    }
    if (c !== "$") {
      out += c;
      i++;
      continue;
    }
    // Display math: copy through to the closing $$.
    if (s[i + 1] === "$") {
      const end = s.indexOf("$$", i + 2);
      if (end > i + 2) {
        out += s.slice(i, end + 2);
        i = end + 2;
        continue;
      }
      out += "\\$\\$";
      i += 2;
      continue;
    }
    const close = findInlineClose(s, i);
    if (close > 0) {
      out += s.slice(i, close + 1);
      i = close + 1;
    } else {
      out += "\\$";
      i++;
    }
  }
  return out;
}

/** Index of the `$` closing an inline math span opened at `open`, or -1 if this `$` is money. */
function findInlineClose(s: string, open: number): number {
  const first = s[open + 1];
  if (first === undefined || /\s/.test(first)) return -1;
  for (let j = open + 1; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "\n" && s[j + 1] === "\n") return -1; // paragraph break
    if (c !== "$") continue;
    if (s[j + 1] === "$") return -1;
    if (/\s/.test(s[j - 1]) || /\d/.test(s[j + 1] ?? "")) return -1;
    return j;
  }
  return -1;
}
