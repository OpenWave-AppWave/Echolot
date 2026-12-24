import { siteAddress } from "@/lib/site-address";
import { evened, isTodays, loose, wordsOf } from "@/lib/text";

/**
 * `current`: the title of today. `rewritten`: other words, all of which stand on the page now, as Google writes titles itself.
 * `old`: a word that stands nowhere on the page any more. `unknown`: nothing to compare.
 */
export type TitleState = "current" | "rewritten" | "old" | "unknown";
export type Said = { url: string; /** "google" or an assistant. */ by: string; said: string; today: string | null; state: TitleState; /** The words that are gone. */ gone: string[]; rawId: string | null };
export type Titles = { said: Said[]; named: number };

type Today = { title: string | null; social: string | null; headings: string[] };
/** `isSettled`: the page has not changed since the title was read, as far as the app can know. */
export function compareTitle(said: string, today: Today | null, { names, host, text, isSettled }: { names: string[]; host: string; text: string | null; isSettled: boolean }): { state: TitleState; gone: string[] } {
  const unknown = { state: "unknown" as const, gone: [] };
  // Some assistants give the address in place of a title.
  const address = siteAddress(said)?.host;
  if (!today?.title || !loose(said) || address === host || address?.endsWith(`.${host}`) || /^https?:\/\//i.test(said.trim())) return unknown;
  if (isTodays(said, today.title)) return { state: "current", gone: [] };
  if (!isSettled || text === null) return unknown;
  const now = wordsOf([today.title, today.social, ...today.headings, ...names, host, text].filter(Boolean).join("\n"));
  // A cut title ends in half a word.
  const words = evened(said).replace(/\S*(?:\.{3}|…)$/, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const gone = [...new Set(words)].filter((word) => (word.length > 2 || /\d/.test(word)) && !now(word));
  return gone.length ? { state: "old", gone: gone.slice(0, 10) } : { state: "rewritten", gone: [] };
}
