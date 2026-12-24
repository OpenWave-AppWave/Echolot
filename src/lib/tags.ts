import { unescaped } from "./html";

// The tags of a page a stranger wrote: walked once, from the first sign to the last.

type Tag = { name: string; closes: boolean; marks: string; /** The text since the tag before. */ before: string };
/** No real tag is longer. */
const TAG = 20_000;

/** The tags of a page with the text before each. What stands in scripts, styles and comments is not text. */
export function* tagsIn(html: string): Generator<Tag> {
  const lower = html.toLowerCase();
  let [at, text] = [0, ""];
  const past = (end: string, from: number) => {
    const found = lower.indexOf(end, from);
    return found < 0 ? html.length : found;
  };
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) break;
    text += html.slice(at, open);
    if (html.startsWith("<!--", open)) {
      at = past("-->", open + 4) + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html[open + 1] ?? "")) {
      text += "<";
      at = open + 1;
      continue;
    }
    let [end, quote] = [open + 1, ""];
    for (; end < html.length && end - open < TAG; end++) {
      const sign = html[end];
      if (quote) quote = sign === quote ? "" : quote;
      else if (sign === ">") break;
      // A quote opens a value only after "=": anywhere else it is a slip of the author.
      else if ((sign === '"' || sign === "'") && /=\s{0,9}$/.test(html.slice(Math.max(open, end - 10), end))) quote = sign;
    }
    const [, slash, name] = /^<(\/?)([a-z][a-z0-9-]{0,40})/i.exec(html.slice(open, open + 50)) ?? [];
    at = end + 1;
    if (!name) continue;
    yield { name: name.toLowerCase(), closes: slash === "/", marks: html.slice(open + 1 + slash.length + name.length, end), before: text };
    text = "";
    if (!slash && /^(?:script|style|template)$/i.test(name)) at = past(`</${name.toLowerCase()}`, at);
  }
  yield { name: "", closes: true, marks: "", before: text + html.slice(at) };
}

/** The attributes of a tag. */
export const marksOf = (marks: string) => new Map([...marks.matchAll(/([^\s=/"'<>]{1,100})(?:\s{0,9}=\s{0,9}(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)].map(([, name, double, single, bare]) => [name.toLowerCase(), unescaped(double ?? single ?? bare ?? "").trim()]));
