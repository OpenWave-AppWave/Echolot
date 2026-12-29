import type { Own } from "@/lib/own-address";
import { botOf } from "./bots";
import { cleanAgent, cleanPath, kindOf } from "./clean";
import { isIp, type Line } from "./parse";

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
export const SKIPS = ["elsewhere", "future", "old", "nameless", "unreadable"] as const;
/** Why a line is not kept. Only `person` is as it should be; the rest is told to whoever gave the file. `nameless`: it does not say who asked. */
export type Skip = "person" | (typeof SKIPS)[number];

const bare = (host: string) => host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");

/** `covers`: the log was written on this website at that time and would show a bot. */
export function sift(line: Line, own: Own, now: Date): { covers: boolean; skip: Skip } | { covers: true; hit: Hit } {
  const mine = own.filter(({ host }) => line.host === null || bare(line.host) === bare(host));
  if (!mine.length) return { covers: false, skip: "elsewhere" };
  if (line.at > now.getTime() + DAY) return { covers: false, skip: "future" };
  if (line.at < oldest(now).getTime()) return { covers: false, skip: "old" };
  if (!line.agent) return { covers: false, skip: "nameless" };
  // The app's own visits under the name of a bot are no visits of one.
  const bot = line.agent.includes("EcholotMonitor") ? null : botOf(line.agent);
  if (!bot) return { covers: true, skip: "person" };
  const target = cleanPath(line.target);
  if (!target || !/^[A-Z]{1,20}$/.test(line.method)) return { covers: true, skip: "unreadable" };
  const kind = kindOf(target);
  const [path] = target.split("?");
  // A website under a path shares its host with others, and with them the files for robots.
  if (!mine.some(({ basePath }) => !basePath || path === basePath || path.startsWith(`${basePath}/`)) && kind !== "robots" && kind !== "llms") return { covers: true, skip: "elsewhere" };
  // What stands in the place of an address may be anything, also a cookie.
  // Some proxies add the port. Without this the last address, the only one to trust, would be thrown away.
  const forwarded = line.forwarded?.split(",").map((one) => one.trim().replace(/^(\d+(?:\.\d+){3}):\d+$|^\[([^\]]+)\](?::\d+)?$/, "$1$2")).filter(isIp).join(", ") || null;
  return { covers: true, hit: { ...line, host: line.host && bare(line.host).slice(0, 255), ip: line.ip && isIp(line.ip) ? line.ip : null, forwarded, target, agent: cleanAgent(line.agent), bot, kind } };
}
