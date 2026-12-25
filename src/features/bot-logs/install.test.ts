import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { BOTS, botOf, NAMED_FOR_AWK } from "./bots";
import { GPT, PERSON } from "./fixtures";
import { installText } from "./install";

it("[W2.6] the script lets through the same bots as the app counts", () => {
  const inScript = new RegExp(NAMED_FOR_AWK);
  const agents = [...BOTS.flatMap(({ token }) => [`${token}/1.0`, `Mozilla/5.0 (compatible; ${token}/2.1; +https://example.com/${token})`, `x${token}/1.0`, `-${token}/1.0`, token, `${token};`, token.toLowerCase()]), "DuckDuckBot-Https/1.1", "Bytespider; x", "openai.com/gptbot", GPT, PERSON, ""];
  for (const agent of agents) expect(inScript.test(agent), agent).toBe(botOf(agent) !== null);
});

it("[W2.6] the script is whole, names its address and has the form that sh takes", async () => {
  const text = await installText("https://echolot.example.com/api/ingest/logs");
  expect(text).toContain("ECHOLOT='https://echolot.example.com/api/ingest/logs'\n");
  expect(text).toContain(`BOTS='${NAMED_FOR_AWK}'\n`);
  expect(text).not.toMatch(/__[A-Z]+__/);
  execFileSync("sh", ["-n"], { input: text });
});
