import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { CLIENT_MESSAGES, clientMessages } from "@/i18n/client-messages";
import en from "../../messages/en.json";

const at = (path: string) => path.split(".").reduce<unknown>((tree, key) => (tree && typeof tree === "object" ? (tree as Record<string, unknown>)[key] : undefined), en);
const fileOf = (from: string, name: string) => {
  const base = name.startsWith("@/") ? join("src", name.slice(2)) : name.startsWith(".") ? join(dirname(from), name) : null;
  return base && [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((file) => existsSync(file));
};

/** Every file that runs in the browser: those that say so and what they import, up to the actions of the server. */
function inBrowser() {
  const found = new Map<string, string>();
  const next = globSync("src/**/*.{ts,tsx}", { exclude: ["**/*.test.ts"] }).filter((file) => readFileSync(file, "utf8").startsWith('"use client"'));
  for (let file = next.pop(); file; file = next.pop()) {
    const text = readFileSync(file, "utf8");
    if (found.has(file) || text.startsWith('"use server"')) continue;
    found.set(file, text);
    for (const [, name] of text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)) next.push(...[fileOf(file, name)].filter((one) => !!one).map(String));
  }
  return found;
}

const spacesOf = (text: string) => [...text.matchAll(/useTranslations\("([^"]+)"\)/g)].map(([, name]) => name);

/** What a file may ask for: every text in it that names a message, alone or under one of its namespaces. One with a gap names all that can stand there, one that is a value the whole namespace. */
function asked(text: string, given: string[]) {
  const own = spacesOf(text);
  // A helper is given its translator by a file that imports it.
  const spaces = text.includes("useTranslations(") || !/\bt\(/.test(text) ? own : given;
  const paths = new Set<string>(/\bt\((?:`\$\{|[\w.]+[,)])/.test(text) ? own : []);
  const words = text.replace(/useTranslations\("[^"]+"\)/g, "").matchAll(/"([\w.]+)"|`([\w.]+)\.\w*\$\{/g);
  for (const [, whole, start] of words) for (const name of ["", ...spaces.map((one) => `${one}.`)]) {
    if (whole ? typeof at(name + whole) === "string" : at(name + start)) paths.add(name + (whole ?? start));
  }
  return paths;
}

it("the browser gets every message its code can ask for, and little else", () => {
  const files = inBrowser();
  expect(files.size).toBeGreaterThan(100);
  const given = (helper: string, seen = [helper]): string[] =>
    [...files].filter(([file, text]) => !seen.includes(file) && [...text.matchAll(/from\s+"([^"]+)"/g)].some(([, name]) => fileOf(file, name) === helper)).flatMap(([file, text]) => (text.includes("useTranslations(") ? spacesOf(text) : given(file, [...seen, file])));
  const sent = (path: string) => CLIENT_MESSAGES.some((one) => path === one || path.startsWith(`${one}.`));
  const missing = [...files].flatMap(([file, text]) => [...asked(text, given(file))].filter((path) => !sent(path)).map((path) => `${path} (${file})`));
  expect(missing).toEqual([]);
  expect(CLIENT_MESSAGES.filter((path) => at(path) === undefined)).toEqual([]);
  expect(JSON.stringify(clientMessages(en)).length).toBeLessThan(JSON.stringify(en).length / 3);
});
