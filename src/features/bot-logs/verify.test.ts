import { expect, it } from "vitest";
import { insideOf } from "@/platform/net/net-guard";
import { judge, type Lists, visitorOf } from "./verify";

const now = new Date("2026-12-20T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
const lists = (readAt = ago(0.5)): Lists => new Map(["gptbot", "bing"].map((name) => [name, { holds: insideOf(["192.0.2.0/24", "2001:db8:b07::/48"]), readAt }]));

it.each([
  ["GPTBot", "192.0.2.77", 1, "verified"], ["GPTBot", "2001:db8:b07::1", 1, "verified"], ["GPTBot", "192.0.2.77", 300, "verified"],
  ["GPTBot", "198.51.100.7", 1, "spoofed"], ["GPTBot", "198.51.100.7", 31, "unverified"],
  ["GPTBot", null, 1, "unverified"], ["GPTBot", "172.18.0.2", 1, "unverified"], ["GPTBot", "172.68.1.1", 1, "unverified"], ["GPTBot", "2606:4700::1", 1, "unverified"],
  ["bingbot", "198.51.100.7", 1, "unverified"], ["bingbot", "192.0.2.1", 1, "verified"],
  ["Bytespider", "192.0.2.1", 1, "unverified"], ["ClaudeBot", "192.0.2.1", 1, "unverified"],
])("[W2.6] %s from %s, %i days ago, is %s", (bot, ip, days, verdict) => expect(judge({ bot, ip, at: ago(days) }, lists(), now).verdict).toBe(verdict));

it("[W2.6] an old list still confirms a bot and never calls one false; the verdict says which list it rests on", () => {
  const old = ago(8);
  expect(judge({ bot: "GPTBot", ip: "192.0.2.1", at: ago(1) }, lists(old), now)).toEqual({ verdict: "verified", listAt: old });
  expect(judge({ bot: "GPTBot", ip: "198.51.100.7", at: ago(1) }, lists(old), now)).toEqual({ verdict: "unverified", listAt: old });
});

it.each([
  ["198.51.100.7", "192.0.2.10", "198.51.100.7"],
  ["172.18.0.2", "192.0.2.10", "192.0.2.10"],
  ["172.18.0.2", "192.0.2.10, 198.51.100.7", "198.51.100.7"],
  ["172.18.0.2", "192.0.2.10, 172.68.1.1, 10.0.0.3", "192.0.2.10"],
  ["172.18.0.2", null, "172.18.0.2"], ["172.18.0.2", "unknown", "172.18.0.2"],
  ["::ffff:192.0.2.10", null, "192.0.2.10"], ["bot.example.com", "192.0.2.10", null], [null, "192.0.2.10", null],
])("[W2.6] a connection from %s that forwards %s came from %s", (ip, forwarded, visitor) => expect(visitorOf({ ip, forwarded })).toBe(visitor));
