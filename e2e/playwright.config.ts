import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: "./results",
  workers: 4,
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:3004", locale: "en-GB" },
});
