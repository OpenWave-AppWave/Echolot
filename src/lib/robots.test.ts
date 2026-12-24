import { expect, it } from "vitest";
import { accessOf, parseRobots, robotsState } from "./robots";

const may = (text: string, token: string, path: string) => accessOf(parseRobots(text), token, path);

it("[W2.5] [C7] a bot with a group of its own reads only that group", () => {
  const text = "User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /cennik\n\nuser-agent: gptbot/1.2\nDisallow: /o-nas";
  expect(may(text, "GPTBot", "/")).toEqual({ allowed: true, own: true, rule: null });
  expect(may(text, "GPTBot", "/cennik")).toMatchObject({ allowed: false, rule: "Disallow: /cennik" });
  expect(may(text, "GPTBot", "/o-nas")).toMatchObject({ allowed: false });
  expect(may(text, "OAI-SearchBot", "/")).toEqual({ allowed: false, own: false, rule: "Disallow: /" });
  expect(may("User-agent: GPTBot\nDisallow: /\nUser-agent: *\nAllow: /", "ClaudeBot", "/")).toMatchObject({ allowed: true, own: false });
});

it("[W2.5] names that follow each other share their rules, and other lines do not part them", () => {
  const text = "User-agent: ClaudeBot\nSitemap: https://a.example/s.xml\nUser-agent: PerplexityBot # both\nCrawl-delay: 5\nDisallow: /a\nDisallow:\n";
  for (const token of ["ClaudeBot", "PerplexityBot"]) expect(may(text, token, "/a/b")).toMatchObject({ allowed: false, own: true });
  expect(parseRobots(text).sitemaps).toEqual(["https://a.example/s.xml"]);
  expect(may("Disallow: /", "GPTBot", "/")).toMatchObject({ allowed: true });
});

it("[W2.5] the longest rule wins, a tie allows, and signs mean what they mean", () => {
  const rules = (text: string, path: string) => may(`User-agent: *\n${text}`, "x", path).allowed;
  expect(rules("Disallow: /oferta\nAllow: /oferta/naprawa", "/oferta/naprawa")).toBe(true);
  expect(rules("Disallow: /a\nAllow: /a", "/a")).toBe(true);
  expect(rules("Disallow: /*.pdf$", "/x/cennik.pdf")).toBe(false);
  expect(rules("Disallow: /*.pdf$", "/x/cennik.pdf?a=1")).toBe(true);
  expect(rules("Disallow: /*?sort=", "/x?sort=1")).toBe(false);
  expect(rules("Disallow: /a$", "/ab")).toBe(true);
  expect(rules("Disallow: /ab*b$", "/ab")).toBe(true);
  expect(rules("Disallow: /Cennik", "/cennik")).toBe(true);
  expect(rules("Disallow: /usługi", "/us%c5%82ugi/x")).toBe(false);
});

it("[W2.5] an error stops crawlers, a missing file lets them in, and a page in its place is no file", () => {
  expect([robotsState(200, "User-agent: *"), robotsState(404, ""), robotsState(503, ""), robotsState(429, ""), robotsState(null, ""), robotsState(200, "\n<!DOCTYPE html><html>")]).toEqual(["read", "none", "stops", "stops", "stops", "html"]);
});

it("a hostile file takes no time", () => {
  const started = performance.now();
  const path = `/${"a".repeat(2000)}`;
  may(`User-agent: *\n${`Disallow: /${"*a".repeat(200)}b$\n`.repeat(1000)}`, "GPTBot", path);
  may(`User-agent: *\nDisallow: /${"*a".repeat(200_000)}b`, "GPTBot", path);
  may("User-agent: a\n".repeat(30_000), "GPTBot", path);
  expect(performance.now() - started).toBeLessThan(2000);
});
