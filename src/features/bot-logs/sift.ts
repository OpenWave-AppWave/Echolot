import type { Own } from "@/lib/own-address";
import { botOf } from "./bots";
import { cleanAgent, cleanPath, kindOf } from "./clean";
import type { Line } from "./parse";

// Which lines are kept. The browser asks it before it sends anything, and the server asks it again.

const DAY = 86_400_000;
/** Visits are kept this long; an older line is not taken. */
export const KEPT_MONTHS = 24;
export function oldest(now: Date) {
  const first = new Date(now);
  first.setUTCMonth(first.getUTCMonth() - KEPT_MONTHS);
  return first;
}

export type Hit = Line & { bot: string; kind: ReturnType<typeof kindOf>; agent: string };
/** Why a line is not kept. Only `person` is as it should be; the rest is told to whoever gave the file. */
export type Skip = "person" | "elsewhere" | "future" | "old" | "unreadable";
export const SKIPS = ["elsewhere", "future", "old", "unreadable"] as const;

const bare = (host: string) => host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");

/** `covers`: the log was written on this website at that time, whoever asked. */
export function sift(line: Line, own: Own, now: Date): { covers: boolean; skip: Skip } | { covers: true; hit: Hit } {
  const mine = own.filter(({ host }) => line.host === null || bare(line.host) === bare(host));
  if (!mine.length) return { covers: false, skip: "elsewhere" };
  if (line.at > now.getTime() + DAY) return { covers: false, skip: "future" };
  if (line.at < oldest(now).getTime()) return { covers: false, skip: "old" };
  const bot = line.agent && botOf(line.agent);
  if (!bot) return { covers: true, skip: "person" };
  const target = cleanPath(line.target);
  if (!target || !/^[A-Z]{1,20}$/.test(line.method)) return { covers: true, skip: "unreadable" };
  const kind = kindOf(target);
  const [path] = target.split("?");
  // A website under a path shares its host with others, and with them the files for robots.
  if (!mine.some(({ basePath }) => !basePath || path === basePath || path.startsWith(`${basePath}/`)) && kind !== "robots" && kind !== "llms") return { covers: true, skip: "elsewhere" };
  return { covers: true, hit: { ...line, host: line.host && bare(line.host).slice(0, 255), target, agent: cleanAgent(line.agent!), bot, kind } };
}
