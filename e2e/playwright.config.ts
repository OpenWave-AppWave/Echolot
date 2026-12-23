import { defineConfig } from "@playwright/test";

// The mail server is one for the whole instance: the spec that sets, stops and removes it runs after the others.
const MAIL = "mail.spec.ts";
// Kills the worker, so nothing else may need it at that time.
const WORKER = "worker.spec.ts";

export default defineConfig({
  testDir: ".",
  outputDir: "./results",
  globalSetup: "./global-setup.ts",
  workers: 4,
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:3004", locale: "en-GB" },
  projects: [
    { name: "app", testIgnore: [MAIL, WORKER] },
    { name: "mail", testMatch: MAIL, dependencies: ["app"], workers: 1 },
    { name: "worker", testMatch: WORKER, dependencies: ["mail"], workers: 1 },
  ],
});
