import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";
import { prepareMath } from "@/lib/math-text";

/** Model-written Markdown with tables and properly typeset math ($x$, $$x$$, \(x\), \[x\]); prices like $5 stay plain text. */
export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: "ignore" }]]}>
      {prepareMath(children)}
    </ReactMarkdown>
  );
}
