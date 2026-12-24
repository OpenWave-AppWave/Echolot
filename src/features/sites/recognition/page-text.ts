import { z } from "zod";
import type { Answer } from "@/platform/providers/dataforseo";
import { problemOf } from "./html";
import { evened, wordCount } from "./text";

const ITEM = z.looseObject({ status_code: z.int().nullish(), page_content: z.unknown().optional(), page_as_markdown: z.string().nullish() });

/** Fewer words than this without JavaScript is a page that shows nothing. */
const EMPTY_WORDS = 30;
export type PageText = { text: string; statusCode: number | null; words: number; problem: string | null };
export const isEmpty = ({ words, problem }: Pick<PageText, "words" | "problem">) => problem === null && words < EMPTY_WORDS;

/** What a person can read on the page. The two forms of the answer are joined: one leaves out what the other has, such as the footer. */
export function pageText(answer: Answer<"page_text">): PageText {
  const item = answer.state === "empty" ? undefined : ITEM.safeParse((answer.result[0] as { items?: unknown[] } | undefined)?.items?.[0]).data;
  if (!item) return { text: "", statusCode: null, words: 0, problem: "page_broken" };
  const lines = [...unmarked(item.page_as_markdown ?? ""), ...textsIn(item.page_content)];
  const whole: string[] = [];
  let seen = "";
  for (const line of lines.map(evened)) {
    if (!line || seen.includes(line)) continue;
    whole.push(line);
    seen += `${line}\n`;
  }
  const text = whole.join("\n");
  const words = wordCount(text);
  const statusCode = item.status_code ?? null;
  return { text, statusCode, words, problem: problemOf(statusCode, text, words) };
}

/** Markdown without its marks: the words alone. */
const unmarked = (markdown: string) =>
  markdown
    .replace(/!\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)/g, " ")
    .replace(/\[([^\]\n]{0,1000})\]\([^)\n]{0,2000}\)/g, "$1")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+)/, "").replace(/\*\*|__|`|\\(?=[^\w\s])/g, "").replace(/\s*\|\s*/g, " ").replace(/^[\s:|-]+$/, ""));

const READ = new Set(["text", "h_title", "main_title", "title", "name", "telephones", "emails"]);
function textsIn(value: unknown, key = "", depth = 0): string[] {
  if (depth > 15) return [];
  if (typeof value === "string") return READ.has(key) ? value.split("\n") : [];
  if (Array.isArray(value)) return value.flatMap((one) => textsIn(one, key, depth + 1));
  return typeof value === "object" && value ? Object.entries(value).flatMap(([name, one]) => textsIn(one, name, depth + 1)) : [];
}
