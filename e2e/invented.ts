import type { Page } from "@playwright/test";
import { createMember, expect, signIn, sql } from "./fixtures";

// The websites are invented in src/test/websites/websites.ts; the fake DataForSEO and OpenRouter read the same ones.
export const FAKE = "http://127.0.0.1:3009";
const HOSTS = ["kowalski.example", "skrypt.example", "brama.example", "bezmapy.example", "studio.example", "zgubiona.example"];
export const forget = () => sql(`delete from site where host in (${HOSTS.map((host) => `'${host}'`).join(", ")}); delete from app_setting where name in ('dataforseo', 'dataforseo_balance', 'openrouter'); delete from provider_error where provider in ('dataforseo', 'openrouter')`);

/** Both tools connected, as an admin does it on the screen. */
export async function connected(page: Page) {
  const admin = createMember("recognition");
  await signIn(page, admin, { path: "/settings/tools" });
  await page.getByLabel("API login").fill("tests@example.com");
  await page.getByLabel("API password").fill("invented-password-1");
  const data = page.getByRole("region", { name: "DataForSEO", exact: true });
  await data.getByLabel("Your Echolot password").fill(admin.password);
  await data.getByRole("button", { name: "Check and save" }).click();
  await expect(data.getByText("$32.95")).toBeVisible();
  const model = page.getByRole("region", { name: "OpenRouter", exact: true });
  await model.getByLabel("API key").fill("invented-key-1");
  await model.getByLabel("Your Echolot password").fill(admin.password);
  await model.getByRole("button", { name: "Check and save" }).click();
  await expect(model.getByRole("button", { name: "Change: OpenRouter" })).toBeVisible();
}

/** An address, read until its profile can be saved. */
export async function add(page: Page, address: string) {
  await page.goto("/sites/new");
  await page.getByLabel("Address of the website").fill(address);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Save the profile" })).toBeVisible({ timeout: 60_000 });
}

/** The invented websites, tools and answers as they were. */
export async function anew() {
  forget();
  await fetch(`${FAKE}/control`, { method: "POST", body: '{"reset":true}' });
  await fetch(`${FAKE}/openrouter/control`, { method: "POST", body: '{"reset":true}' });
}
