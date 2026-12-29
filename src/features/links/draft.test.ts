import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { PlaceReason } from "@/platform/db/schema";
import { draftFor } from "./draft";

const at = "2026-12-01T10:00:00.000Z";
const firm = { brand: "Serwis Kowalski", city: "Kraków", services: ["naprawa ekspresów", "przeglądy", "wynajem", "szkolenia"], home: "https://kowalski.example/" };
const reasons: PlaceReason[] = [
  { code: "dead", pages: [{ url: "https://poradnik.example/a", to: "https://kowalski.example/stara" }], at },
  { code: "mention", pages: [{ url: "https://gazeta.example/a", title: null }], at },
  { code: "cited", urls: ["https://portal.example/lista"], answers: 3, of: 9, type: "ranking", at },
  { code: "press", url: "https://gazeta.example/b", title: `Dwie\nfirmy ${"x".repeat(500)}`, firms: 2, at },
  { code: "rivals", firms: 3, at },
];

it("[N.4] every reason has one message in Polish and in English, with a reason for the reader and the firm's own words only", () => {
  for (const reason of reasons)
    for (const language of ["pl", "en"]) {
      const text = draftFor(reason, firm, language);
      expect(text).toContain("https://kowalski.example/");
      expect(text.endsWith("Serwis Kowalski")).toBe(true);
      expect(text).toMatch(language === "pl" ? /^Dzień dobry,/ : /^Hello,/);
      expect(text).not.toMatch(/undefined|null|\d+ (?:z|of) \d+/);
      expect(text.length).toBeLessThan(700);
    }
});

it("[N.4] what a stranger wrote is one short line in it", () => {
  const text = draftFor(reasons[3], firm, "pl");
  expect(text).toContain("„Dwie firmy x");
  expect(text).not.toContain("x".repeat(120));
});

it("[N.4] a firm without a city and services still has a whole sentence", () => {
  expect(draftFor(reasons[4], { ...firm, city: null, services: [] }, "en")).toContain("does the same: Serwis Kowalski. Do you");
});

it("[N.4] nothing here can send a message or looks for an address to send it to", () => {
  const files = readdirSync("src/features/links", { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."));
  for (const name of files) expect(readFileSync(`src/features/links/${name}`, "utf8"), name).not.toMatch(/mailto:|sendMail|platform\/mail|nodemailer/);
});
