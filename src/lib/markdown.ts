// A small Markdown: headings, paragraphs, lists, bold, italics and links. Whatever else stands there is text, so nothing of it
// can become a tag. shortcut: no tables, pictures or nested lists, a library when a person asks for them.

export type Inline = { text: string; href?: string; isStrong?: boolean; isEm?: boolean };
export type Block = { type: "h2" | "h3" | "p"; content: Inline[] } | { type: "ul" | "ol"; items: Inline[][] };

/** Links that a page may hold: whole web addresses and paths of the website. */
export const isLink = (href: string) => /^\/(?!\/)/.test(href) || /^https?:$/.test(URL.parse(href)?.protocol ?? "");
/** An address with a sign that another reader may take for a mark is no link. */
const INLINE = /\[([^\]\n]{1,300})\]\(([^()\s\\<>`\x00-\x1f\x7f]{1,2000})\)|\*\*([^*\n]{1,1000})\*\*|\*([^*\n]{1,1000})\*/g;

function inlineOf(text: string): Inline[] {
  const found: Inline[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, label, href, strong, em] = match;
    if (label && !isLink(href)) continue;
    if (match.index > from) found.push({ text: text.slice(from, match.index) });
    found.push(label ? { text: label, href } : strong ? { text: strong, isStrong: true } : { text: em, isEm: true });
    from = match.index + whole.length;
  }
  if (from < text.length) found.push({ text: text.slice(from) });
  return found;
}

const [UL, OL, HEADING] = [/^[-*] +(.*)$/, /^\d{1,3}[.)] +(.*)$/, /^(#{1,3}) +(.*)$/];
export function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  let words: string[] = [];
  const end = () => {
    if (words.length) blocks.push({ type: "p", content: inlineOf(words.join(" ")) });
    words = [];
  };
  for (const row of markdown.split(/\r?\n/)) {
    const line = row.trim();
    const heading = HEADING.exec(line);
    const [type, item] = UL.test(line) ? (["ul", UL.exec(line)![1]] as const) : OL.test(line) ? (["ol", OL.exec(line)![1]] as const) : [null, ""];
    if (!line) end();
    else if (heading) {
      end();
      // The title of the page is its only heading of the first level.
      blocks.push({ type: heading[1].length === 3 ? "h3" : "h2", content: inlineOf(heading[2]) });
    } else if (type) {
      end();
      const last = blocks.at(-1);
      if (last?.type === type) last.items.push(inlineOf(item));
      else blocks.push({ type, items: [inlineOf(item)] });
    } else words.push(line);
  }
  end();
  return blocks;
}

const rowsOf = (block: Block) => ("items" in block ? block.items : [block.content]);
/** What a reader sees, one line for each paragraph, heading and item. */
export const plainOf = (markdown: string) => blocksOf(markdown).flatMap(rowsOf).map((row) => row.map(({ text }) => text).join("")).join("\n");
export const linksOf = (markdown: string) => blocksOf(markdown).flatMap(rowsOf).flat().flatMap(({ href }) => href ?? []);

/** Nothing in plain words may become a mark, a tag or a link in another reader of Markdown. */
export const plainMarkdown = (text: string) =>
  text.replace(/[\\`*_[\]<>&~|@]/g, "\\$&").replace(/(https?|ftp):\/\//gi, "$1\\://").replace(/(www)\./gi, "$1\\.").replace(/^[-+=#]/, "\\$&").replace(/^(\d+)([.)])/, "$1\\$2");
const inlineMarkdown = (row: Inline[]) => row.map(({ text, href, isStrong, isEm }) => (href ? `[${plainMarkdown(text)}](${href.replaceAll("&", "&amp;")})` : isStrong ? `**${plainMarkdown(text)}**` : isEm ? `*${plainMarkdown(text)}*` : plainMarkdown(text))).join("");
/** The text written again from what was read in it, so another reader sees no link that `linksOf` does not name. */
export const markdownOf = (markdown: string) =>
  blocksOf(markdown).map((block) => ("items" in block ? block.items.map((item, i) => `${block.type === "ul" ? "-" : `${i + 1}.`} ${inlineMarkdown(item)}`).join("\n") : `${{ h2: "## ", h3: "### ", p: "" }[block.type]}${inlineMarkdown(block.content)}`)).join("\n\n");

export const escaped = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
const inlineHtml = (row: Inline[]) => row.map(({ text, href, isStrong, isEm }) => (href ? `<a href="${escaped(href)}">${escaped(text)}</a>` : isStrong ? `<strong>${escaped(text)}</strong>` : isEm ? `<em>${escaped(text)}</em>` : escaped(text))).join("");
export const htmlOf = (markdown: string) =>
  blocksOf(markdown).map((block) => ("items" in block ? `<${block.type}>\n${block.items.map((item) => `  <li>${inlineHtml(item)}</li>`).join("\n")}\n</${block.type}>` : `<${block.type}>${inlineHtml(block.content)}</${block.type}>`)).join("\n");
