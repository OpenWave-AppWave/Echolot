// Words of a website or of an assistant inside Markdown: always one line in a code span, where no heading, link, tag,
// bare address or fence is read as one.
export function code(text: string): string {
  const flat = text.replace(/[\p{Cc}\s]+/gu, " ").replace(/\p{Cf}/gu, "").trim();
  if (!flat) return "–";
  const ticks = "`".repeat(Math.max(0, ...(flat.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
  return `${ticks}${pad}${flat}${pad}${ticks}`;
}
/** A table cuts its cells also inside a code span. */
const cell = (text: string) => text.replace(/\\*\|/g, "\\|");
export const table = (head: string[], rows: string[][]) => [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`);
