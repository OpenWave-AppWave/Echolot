import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (pattern: string) => globSync(pattern).map((file) => ({ file, text: readFileSync(file, "utf8") }));

/** Actions open to visitors, each with the reason in its comment ("Public: ..."). */
const PUBLIC = ["acceptInviteAction", "requestResetAction", "resetPasswordAction", "setLocaleAction"];

it("every server action checks the member first, or is one of the few public ones", () => {
  const actions = read("src/**/*.{ts,tsx}")
    .filter(({ text }) => /^"use server";/.test(text))
    .flatMap(({ file, text }) => {
      expect(text, `${file} exports an action that this test cannot read`).not.toMatch(/export (const|default|\{|\*)/);
      return [...text.matchAll(/((?:\/\*\*(?:(?!\*\/)[^])*\*\/\n)?)export async function (\w+)[^]*?\n\}/g)].map(([source, comment, name]) => ({ source, comment, name }));
    });
  expect(actions.length).toBeGreaterThan(15);
  const open = actions.filter(({ source }) => !/^ {2}(?:const [^=]+ = )?await require(?:Member|Admin|MemberChoosingPassword)\(\)|= signedIn\(await require(?:Member|Admin|MemberChoosingPassword)\(\)\)/m.test(source));
  expect(open.map(({ name }) => name).sort()).toEqual(PUBLIC);
  for (const { name, comment } of open) expect(comment, name).toMatch(/Public:/);
});

it("every page inside the frame checks the member itself: a layout does not run again on navigation", () => {
  const pages = read("src/app/(app)/**/page.tsx");
  expect(pages.length).toBeGreaterThan(3);
  for (const { file, text } of pages) expect(text, file).toMatch(/await require(Member|Admin)\(\)/);
});
