import { defineConfig } from "@playwright/test";

// The mail server is one for the whole instance: the spec that sets, stops and removes it runs after the others.
const MAIL = "mail.spec.ts";
// Connect and remove the tools of the whole instance.
const TOOLS = ["tools.spec.ts", "google.spec.ts", "bing.spec.ts", "logs.spec.ts", "positions.spec.ts", "recognition.spec.ts", "questions.spec.ts", "answers.spec.ts", "analysis.spec.ts", "audit.spec.ts", "listing.spec.ts", "keywords.spec.ts", "articles.spec.ts", "outside.spec.ts", "content.spec.ts", "score.spec.ts", "chain.spec.ts", "changes.spec.ts", "rounds.spec.ts", "setup.spec.ts", "guides.spec.ts"];
// Measures time, so nothing runs beside it.
const SPEED = "speed.spec.ts";
// Kills the worker and stops the web app, so nothing else may need them at that time.
const WORKER = "restarts.spec.ts";

export default defineConfig({
  testDir: ".",
  outputDir: "./results",
  globalSetup: "./global-setup.ts",
  workers: 3,
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:3004", locale: "en-GB" },
  projects: [
    { name: "app", testIgnore: [MAIL, ...TOOLS, SPEED, WORKER] },
    { name: "mail", testMatch: MAIL, dependencies: ["app"], workers: 1 },
    { name: "tools", testMatch: TOOLS, dependencies: ["mail"], workers: 1 },
    { name: "restarts", testMatch: WORKER, dependencies: ["tools"], workers: 1 },
    { name: "speed", testMatch: SPEED, dependencies: ["restarts"], workers: 1 },
  ],
});
