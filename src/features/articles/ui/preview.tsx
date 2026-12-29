import type { ReactNode } from "react";
import { blocksOf, type Inline } from "@/lib/markdown";

const row = (content: Inline[]): ReactNode => content.map(({ text, href, isStrong, isEm }, i) => (href ? <a key={i} href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">{text}</a> : isStrong ? <strong key={i} className="font-medium">{text}</strong> : isEm ? <em key={i}>{text}</em> : text));

/** The text as a reader will see it. It is drawn from its parts, so nothing in it can be a tag. */
export function Preview({ title, body, lang }: { title: string; body: string; lang: string | undefined }) {
  return (
    <div lang={lang} className="grid max-w-[68ch] gap-4 leading-7 [overflow-wrap:anywhere]" data-testid="article-preview">
      <p className="text-2xl leading-8 font-medium">{title}</p>
      {blocksOf(body).map((block, i) => {
        if ("items" in block) {
          const items = block.items.map((item, at) => <li key={at}>{row(item)}</li>);
          return block.type === "ul" ? <ul key={i} className="grid list-disc gap-1 pl-5">{items}</ul> : <ol key={i} className="grid list-decimal gap-1 pl-6">{items}</ol>;
        }
        if (block.type === "h2") return <h3 key={i} className="pt-3 text-lg font-medium">{row(block.content)}</h3>;
        if (block.type === "h3") return <h4 key={i} className="pt-1 font-medium">{row(block.content)}</h4>;
        return <p key={i}>{row(block.content)}</p>;
      })}
    </div>
  );
}
