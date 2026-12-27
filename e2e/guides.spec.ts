import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { CATALOG } from "../src/features/guides/catalog";
import { GUIDES, INSTANCE_GUIDES } from "../src/features/guides/types";
import { createMember, createSite, expect, hydrated, isShort, newUserPage, signIn, sql, test, wcagViolations, toast } from "./fixtures";
import { approved, FAKE } from "./invented";

// The fake Bing and Google of compose.dev.yaml. Their settings are of the whole instance, so this runs with the tools.
const KEY = "invented-bing-key";
const ADDRESS = "echolot-e2e@example.iam.gserviceaccount.com";
const control = (tool: "bing" | "google", behaviour: object) => fetch(`${FAKE}/${tool}/control`, { method: "POST", body: JSON.stringify(behaviour) });
const newHost = () => `e2e-guides-${randomBytes(4).toString("hex")}.example`;
const forget = () => sql("delete from app_setting where name in ('google_account', 'google_oauth'); delete from guide_step where site_id is null; delete from site where host like 'e2e-guides-%'");
const reset = async () => {
  forget();
  await control("bing", { reset: true });
  await control("google", { reset: true });
};
test.beforeEach(reset);
test.afterAll(reset);

/** Reached by Tab alone, as somebody with no mouse does it. */
async function tabTo(page: Page, control: Locator) {
  for (let press = 0; press < 80 && !(await control.evaluate((element) => element === document.activeElement)); press++) await page.keyboard.press("Tab");
  await expect(control).toBeFocused();
}

/** Neither the page nor the sheet over it scrolls sideways. */
async function fits(page: Page, at: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
  // The first region is the sheet's own body; a control in it may have more.
  const sheet = page.getByRole("dialog").getByRole("region").first();
  if (await sheet.count()) expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth), `${at}, sheet`).toBe(0);
}

/** `isShort` reads the page only, and a tutorial stands in a sheet over it: the words and height of what is seen there. */
async function isShortTutorial(page: Page, at: string) {
  const guide = page.getByTestId("guide");
  const words = (await guide.innerText()).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  expect(words.length, `${at}: ${words.join(" ")}`).toBeLessThanOrEqual(100);
  expect((await guide.boundingBox())!.height, `${at}, height in px`).toBeLessThanOrEqual(900);
}

/** At both widths: axe, and nothing to scroll sideways. */
async function look(page: Page, state: string, also?: (width: number) => Promise<void>) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const at = `${state} at ${width} px`;
    await fits(page, at);
    expect(await wcagViolations(page), at).toEqual([]);
    await also?.(width);
  }
}

test("[U.14] [U.15] Bing is connected from its tutorial by keyboard, goes on in another browser, and the list says so", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = createMember("guides");
  await signIn(page, admin);
  const host = newHost();
  const id = approved(host);
  // A local business, so that the list is at its longest.
  sql(`update site set business_type = 'local_service' where id = '${id}'`);
  await control("bing", { keys: { [KEY]: [{ url: `https://${host}/`, verified: true }] } });

  await page.goto(`/sites/${id}/guides`);
  await look(page, "list", (width) => isShort(page, { words: 230, height: width === 390 ? 1800 : 1300 }));
  const row = page.getByTestId("guide-row-bing");
  const link = row.getByRole("link", { name: "Connect Bing" });
  await tabTo(page, link);
  await page.keyboard.press("Enter");

  const sheet = page.getByRole("dialog", { name: "Connect Bing" });
  await expect(sheet.getByText("Step 1 of 4", { exact: true })).toBeVisible();
  await look(page, "first step", () => isShortTutorial(page, "first step"));
  const next = sheet.getByRole("button", { name: "Next", exact: true });
  await hydrated(next);
  for (const step of [2, 3]) {
    await tabTo(page, next);
    await page.keyboard.press("Enter");
    await expect(sheet.getByRole("group", { name: `Step ${step} of 4` })).toBeFocused();
  }

  // The step is kept for the website, not in the browser.
  await expect.poll(() => sql(`select step from guide_step where site_id = '${id}' and guide = 'bing'`)).toBe("3");
  const other = await newUserPage(browser);
  await signIn(other, admin);
  await other.goto(`/sites/${id}/guides?guide=bing`);
  await expect(other.getByRole("dialog").getByText("Step 3 of 4", { exact: true })).toBeVisible();

  await tabTo(page, next);
  await page.keyboard.press("Enter");
  const key = sheet.getByLabel("API key from Bing");
  await tabTo(page, key);
  await page.keyboard.type(KEY);
  // Looking again keeps what is half done.
  const refreshed = page.waitForResponse((response) => response.url().includes(`/sites/${id}/guides`) && response.request().headers().rsc === "1");
  await tabTo(page, sheet.getByRole("button", { name: "Check now" }));
  await page.keyboard.press("Enter");
  await refreshed;
  await expect(key).toHaveValue(KEY);
  await look(page, "last step", () => isShortTutorial(page, "last step"));
  await tabTo(page, key);
  await page.keyboard.press("Enter");
  await expect(sheet.getByRole("status").filter({ hasText: "Connected" })).toBeVisible({ timeout: 30_000 });

  // The message of the saved key lies on top and takes the first Escape.
  await expect(toast(page, "Bing is connected")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toast(page, "Bing is connected")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(link).toBeFocused();
  await expect(row).toContainText("Connected");
  // What is done goes after what is not.
  await expect(page.getByTestId("guides-site").getByRole("listitem").last()).toHaveAttribute("data-testid", "guide-row-bing");
});

test("[U.14] every tutorial links where the catalog says, in a new tab, and fits a telephone", async ({ page }) => {
  test.setTimeout(180_000);
  const admin = createMember("guideslinks");
  await signIn(page, admin, { path: "/settings/tools" });
  // With a service account the Google tutorials have all their steps, not only the sign-in.
  const google = page.getByRole("region", { name: "Google", exact: true });
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
  await google.getByLabel("Contents of the JSON key file").fill(JSON.stringify({ type: "service_account", client_email: ADDRESS, private_key: privateKey }));
  await google.getByLabel("Your Echolot password").first().fill(admin.password);
  await google.getByRole("button", { name: "Check and save" }).first().click();
  await expect(google.getByLabel("Address of the service account")).toHaveValue(ADDRESS);

  const id = createSite(newHost()).split("\n")[0];
  await page.setViewportSize({ width: 390, height: 900 });
  for (const key of GUIDES) {
    await page.goto(`/sites/${id}/guides?guide=${key}`);
    const steps = page.getByTestId("guide").getByRole("group", { name: /^Step /, includeHidden: true });
    const { actions } = CATALOG[key];
    await expect(steps, key).toHaveCount(actions.length);
    // The last step holds the app's own control, not a link of the tutorial.
    for (const [i, action] of actions.slice(0, -1).entries()) {
      const links = steps.nth(i).locator("a[target=_blank]");
      await expect(links, `${key}, step ${i + 1}`).toHaveCount(action.kind === "open" ? 1 : 0);
      if (action.kind !== "open") continue;
      // No address of the catalog depends on the website.
      await expect(links).toHaveAttribute("href", action.url({} as never));
      await expect(links).toHaveAttribute("rel", /noreferrer/);
    }
    await fits(page, key);
    await isShortTutorial(page, key);
  }
});

test("[U.14] a member is not offered the tutorials of the app, and their address opens none", async ({ page }) => {
  await signIn(page, createMember("guidesmember", "member"));
  const id = createSite(newHost()).split("\n")[0];
  await page.goto(`/sites/${id}/guides`);
  await expect(page.getByTestId("guides-site")).toBeVisible();
  await expect(page.getByTestId("guides-instance")).toHaveCount(0);
  for (const guide of INSTANCE_GUIDES)
    for (const path of [`/sites/${id}/guides`, "/settings/tools"]) {
      await page.goto(`${path}?guide=${guide}`);
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("dialog"), `${path} ${guide}`).toHaveCount(0);
    }
});
