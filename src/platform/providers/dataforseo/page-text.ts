import { z } from "zod";
import type { Answer } from "./calls";
import { EMPTY_WORDS, problemOf } from "@/lib/html";
import { evened, numbersIn, wordCount } from "@/lib/text";

const ITEM = z.looseObject({ status_code: z.int().nullish(), page_content: z.unknown().optional(), page_as_markdown: z.string().nullish() });

/** What the website itself did to the provider's reader; anything else is a trouble of the provider. */
export const OF_THE_WEBSITE = ["page_too_short", "page_not_found", "page_too_slow"];
/** As much of a page as the model takes; no page a person reads is longer. */
const MOST_CHARACTERS = 200_000;
export type PageText = { text: string; statusCode: number | null; words: number; problem: string | null };
export const isEmpty = ({ words, problem }: Pick<PageText, "words" | "problem">) => problem === null && words < EMPTY_WORDS;

/** What a person can read on the page. The two forms of the answer are joined: one leaves out what the other has, such as the footer. */
export function pageText(answer: Answer<"page_text">): PageText {
  const item = answer.state === "empty" ? undefined : ITEM.safeParse((answer.result[0] as { items?: unknown[] } | undefined)?.items?.[0]).data;
  if (!item) return { text: "", statusCode: null, words: 0, problem: "page_broken" };
  const read = [...new Set(unmarked((item.page_as_markdown ?? "").slice(0, MOST_CHARACTERS)).map(evened).filter(Boolean))];
  const joined = read.join("\n");
  const lines = new Set(read);
  const numbers = new Set(numbersIn(joined));
  let left = MOST_CHARACTERS - joined.length;
  for (const line of textsIn(item.page_content).map(evened)) {
    // A part of a longer line is left out, unless it has a number that stands in none: "200" is not in "1 200".
    if (!line || lines.has(line) || (left -= line.length) < 0) continue;
    if (!joined.includes(line) || numbersIn(line).some((number) => !numbers.has(number))) lines.add(line);
  }
  const text = [...lines].join("\n");
  const words = wordCount(text);
  const statusCode = item.status_code ?? null;
  return { text, statusCode, words, problem: problemOf(statusCode, text, words) };
}

/** Markdown without its marks: the words alone. The cells of a table stay apart, or "3" and "500" would be 3500. */
const unmarked = (markdown: string) =>
  markdown
    .replace(/!\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)/g, " ")
    .replace(/\[([^\]\n]{0,1000})\]\([^)\n]{0,2000}\)/g, "$1")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+)/, "").replace(/\*\*|__|`|\\(?=[^\w\s])/g, "").replace(/\s+/g, " ").replace(/^[ :|-]+$/, "").replace(/^ ?\| ?| ?\| ?$/g, "").replace(/ ?\| ?/g, " | "));

const READ = new Set(["text", "h_title", "main_title", "title", "name", "telephones", "emails"]);
function textsIn(value: unknown, key = "", depth = 0): string[] {
  if (depth > 15) return [];
  if (typeof value === "string") return READ.has(key) ? value.split("\n") : [];
  if (Array.isArray(value)) return value.flatMap((one) => textsIn(one, key, depth + 1));
  return typeof value === "object" && value ? Object.entries(value).flatMap(([name, one]) => textsIn(one, name, depth + 1)) : [];
}
