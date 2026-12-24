import { expect, it } from "vitest";
import type { OwnReading } from "@/platform/net/visit-website";
import { factsOf } from "./probe";

const read = (text: string, headers: Record<string, string> = {}, status = 200) => factsOf({ answer: { asked: "https://a.example/x", address: "https://a.example/", hops: [], status, headers: { "content-type": "text/html", ...headers }, text, at: new Date() } } as unknown as OwnReading, "a.example");

it("[W2.1] keeps the headers that matter, the address that was asked and the size", () => {
  const sent = { link: '</x.md>; rel="alternate"', vary: "Accept, User-Agent", "x-robots-tag": "noindex", server: "nginx", "set-cookie": "a=1", "x-powered-by": "PHP" };
  const { headers, asked, bytes, page } = read("<title>A</title>", sent);
  expect(headers).toEqual({ link: sent.link, vary: sent.vary, "x-robots-tag": "noindex", server: "nginx", "content-type": "text/html" });
  expect([asked, bytes, page!.directives]).toEqual(["https://a.example/x", 16, [{ of: "robots", asks: ["noindex"] }]]);
});

it("text cut in the middle of a sign can still be stored", () => {
  const { page } = read(`<title>${"a".repeat(1999)}🪵</title><h1>${"a".repeat(299)}🪵</h1>`);
  expect([page!.title!.isWellFormed(), page!.headings[0].isWellFormed()]).toEqual([true, true]);
});

it("[W2.3] a question is told from a plain refusal", () => {
  expect(read("<title>Just a moment...</title>", {}, 403).challenge).toBe(true);
  expect(read("<h1>Access denied</h1>", {}, 403).challenge).toBe(false);
});
