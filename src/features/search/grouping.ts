import type { Purpose } from "@/platform/db/schema";
import { questionKey } from "@/lib/phrases";

// Which phrases mean the same, and what to do about each group. Pure: the same stored data gives the same groups and decisions.

/** How many addresses of the first ten two phrases have in common when they mean the same. */
export const SHARED = 3;

/** `urls`: the first ten of Google, none when they were not read. `median`: null when nobody knows its demand. */
export type Candidate = { text: string; core: string | null; urls: string[]; median: number | null };
const byDemand = (a: { median: number | null; text: string }, b: { median: number | null; text: string }) => (b.median ?? -1) - (a.median ?? -1) || a.text.localeCompare(b.text);

/**
 * The phrases of each group under its main one, the most searched. A phrase joins by what it shares with the main phrase and
 * never with another member, so a chain of near meanings does not become one group.
 */
export function groupPhrases(all: Candidate[]): Map<string, string[]> {
  const heads: { text: string; core: string; key: string; urls: Set<string>; members: string[] }[] = [];
  for (const one of all.toSorted(byDemand)) {
    const [core, key] = [one.core ?? one.text, questionKey(one.text)];
    const head = heads.find((other) => other.core === core || (key !== "" && other.key === key) || one.urls.filter((url) => other.urls.has(url)).length >= SHARED);
    if (head) head.members.push(one.text);
    else heads.push({ text: one.text, core, key, urls: new Set(one.urls), members: [one.text] });
  }
  return new Map(heads.map(({ text, members }) => [text, members]));
}

/** Where the website stands for a phrase. `none`: in no place that was read. Null: the results were not read whole. */
export type Place = { rank: number; url: string } | "none" | null;
export type Member = { text: string; place: Place; /** The page Google showed most for it in 90 days, by Search Console. */ shown: { url: string; impressions: number } | null; /** A page of ours that a daily reading of the last month found, also when the usual place is none. */ seen?: string | null };
export type Group = {
  /** The main phrase first. */
  members: Member[];
  purpose: Purpose;
  /** What the audit of pages said about the question of the group. Null: it did not ask. */
  audit: { isAnswered: true; url: string } | { isAnswered: false } | null;
  /** Whether Search Console saw the website for any of the phrases, however rarely. Null: it is not connected. */
  isShown: boolean | null;
};
export const DECISIONS = ["follow", "improve", "article", "offer_page", "unknown"] as const;
export type Decision = { kind: (typeof DECISIONS)[number]; url: string | null };
const FIRST = 3;

/** One decision for a group, the first that applies. That there is no page of our own is said only when two readings agree. */
export function decide({ members, purpose, audit, isShown }: Group): Decision {
  const placed = members.flatMap(({ place }) => (place && place !== "none" ? [place] : [])).sort((a, b) => a.rank - b.rank);
  if (members.length && placed.length === members.length && placed.every(({ rank }) => rank <= FIRST)) return { kind: "follow", url: placed[0].url };
  const shown = members.flatMap(({ shown }) => shown ?? []).sort((a, b) => b.impressions - a.impressions)[0];
  const url = placed[0]?.url ?? shown?.url ?? members.find(({ seen }) => seen)?.seen ?? (audit?.isAnswered ? audit.url : null);
  if (url) return { kind: "improve", url };
  const [main, ...rest] = members;
  const isAgreed = rest.some(({ place }) => place === "none") || audit?.isAnswered === false || isShown === false;
  return { kind: main?.place === "none" && isAgreed && !isShown ? (purpose === "advice" ? "article" : "offer_page") : "unknown", url: null };
}

/** The offer first, then what people search for most, then what is easier. */
export const inOrder = <T extends { head: string; purpose: Purpose; median: number | null; difficulty: number | null }>(groups: T[]) =>
  groups.toSorted((a, b) => Number(b.purpose === "offer") - Number(a.purpose === "offer") || (b.median ?? -1) - (a.median ?? -1) || (a.difficulty ?? 101) - (b.difficulty ?? 101) || a.head.localeCompare(b.head));

/** A group stays skipped while its main phrase was, or most of its phrases were: next month it may stand under another one. */
export const isSkipped = (members: { isSkipped: boolean }[]) => !!members[0]?.isSkipped || members.filter((one) => one.isSkipped).length * 2 > members.length;
