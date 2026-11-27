import Markdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

export function ChatMarkdown({ text }: { text: string }) {
  return <div className="chat-markdown" dir="auto">
    <Markdown skipHtml remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, { trust: false, strict: "ignore" }]]}
      components={{ a: (props) => <a href={props.href} target="_blank" rel="noopener noreferrer">{props.children}</a>,
        img: ({ alt }) => alt ? <span>{alt}</span> : null }}>{text}</Markdown>
  </div>;
}
