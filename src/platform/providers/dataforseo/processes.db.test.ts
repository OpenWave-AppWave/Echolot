import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { afterAll, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";

const fake = await startFake();
// Inside the project, so that the packages left out of the bundle are found.
const folder = await mkdtemp(path.resolve("node_modules/.asker-"));
afterAll(async () => {
  await fake.close();
  await rm(folder, { recursive: true });
  await db.$client.end();
});

it("web and worker together pay once for a question and never open more than 25 calls", async () => {
  const outfile = path.join(folder, "asker.mjs");
  await build({ entryPoints: ["src/test/dataforseo/asker.ts"], bundle: true, platform: "node", format: "esm", packages: "external", outfile });
  const { id } = await newSite("two-processes.example");
  fake.control({ slowMs: 40 });
  const env = { ...process.env, DATAFORSEO_TEST_URL: fake.url, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password };
  const both = await Promise.all(["web", "worker"].map((name) => promisify(execFile)(process.execPath, [outfile, id, name], { env })));
  expect(both.map(({ stdout }) => stdout.trim())).toEqual(["100", "100"]);
  expect(fake.sent).toHaveLength(150);
  expect(fake.mostOpen).toBeLessThanOrEqual(25);
});
