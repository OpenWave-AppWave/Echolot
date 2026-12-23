import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, createSite, expect, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";

// The fake provider of compose.dev.yaml, with the login its source gives (src/test/dataforseo/server.ts).
const FAKE = "http://127.0.0.1:3009";
const LOGIN = { login: "tests@example.com", password: "invented-password-1" };
const control = (behaviour: object) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify(behaviour) });
const forget = () => sql("delete from app_setting where name in ('dataforseo', 'dataforseo_balance', 'tools_skipped'); delete from provider_error where provider = 'dataforseo'");
const card = (page: Page) => page.getByRole("region", { name: "DataForSEO", exact: true });

async function connect(page: Page, own: string, password = LOGIN.password) {
  await card(page).getByLabel("API login").fill(LOGIN.login);
  await card(page).getByLabel("API password").fill(password);
  await card(page).getByLabel("Your Echolot password").fill(own);
  await card(page).getByRole("button", { name: "Check and save" }).click();
}

test.beforeEach(async () => {
  forget();
  // A run that was cut off leaves its site, and the table would show it twice.
  sql("delete from site where host like 'e2e-balance-%' or host like 'e2e-no-cost-%'");
  await control({ reset: true });
});
test.afterAll(async () => {
  forget();
  sql("insert into app_setting (name, value) values ('tools_skipped', '{}') on conflict do nothing");
  await control({ reset: true });
});

test("@screen:connect [K.1] the first admin is led to the tools, connects one by keyboard and disconnects it", async ({ page }) => {
  const admin = createMember("first");
  await signIn(page, admin);
  await expect(page).toHaveURL(/\/connect$/);
  await expect(page.getByRole("heading", { level: 1, name: "Connect the tools" })).toBeVisible();
  await expect(card(page).getByText(/^Not connected\. Without it/)).toBeVisible();
  await expect(card(page).getByRole("link", { name: "API Access at DataForSEO" })).toHaveAttribute("href", "https://app.dataforseo.com/api-access");

  await connect(page, admin.password, "wrong");
  await expect(card(page).getByRole("alert")).toHaveText("Not saved: the provider refused the login or password.");
  await connect(page, "not-my-password");
  await expect(card(page).getByText("Wrong password.")).toBeVisible();
  await expect(card(page).getByLabel("Your Echolot password")).toBeFocused();
  expect(sql("select count(*) from app_setting where name = 'dataforseo'")).toBe("0");

  await card(page).getByLabel("API password").fill(LOGIN.password);
  await card(page).getByLabel("Your Echolot password").focus();
  await page.keyboard.type(admin.password);
  await page.keyboard.press("Enter");
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Change: DataForSEO" })).toBeFocused();
  await expect(card(page).getByText("$32.95")).toBeVisible();
  await expect(card(page).getByLabel("API password")).toHaveCount(0);
  expect(await page.content()).not.toContain(LOGIN.password);
  await page.getByRole("link", { name: "Go to the app" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();

  await page.goto("/settings/tools");
  await expect(page.getByText("No calls yet this month.").or(page.getByRole("group", { name: "Cost this month" }))).toBeVisible();
  await card(page).getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("alertdialog").getByLabel("Your Echolot password").fill(admin.password);
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(toast(page, "DataForSEO disconnected")).toBeVisible();
  await expect(card(page).getByLabel("API login")).toBeVisible();
});

test("[K.2] a member is not led there, sees the state and cannot change it; an admin may skip", async ({ page, browser }) => {
  await signIn(page, createMember("reader", "member"));
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await page.goto("/settings/tools");
  await expect(card(page).getByText("An admin can connect it.")).toBeVisible();
  await expect(card(page).getByRole("button")).toHaveCount(0);
  await page.goto("/connect");
  await expect(page).toHaveURL(/\/settings$/);

  const admin = await newUserPage(browser);
  await signIn(admin, createMember("later"));
  await admin.getByRole("button", { name: "Skip for now" }).click();
  await expect(admin.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await admin.goto("/");
  await expect(admin.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
});

test("[S.3] an empty balance stops a run, the site says why and leads to the tools, and one button lets it go on", async ({ page }) => {
  // The worker looks for runs to resume every 30 s.
  test.setTimeout(90_000);
  const admin = createMember("payer");
  const host = `e2e-balance-${randomBytes(4).toString("hex")}.example`;
  const site = createSite(host);
  await signIn(page, admin);
  await connect(page, admin.password);
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  await control({ balance: 0 });
  sql(`with r as (insert into run (site_id, kind, status, started_at) values ('${site}', 'test', 'waiting', now()) returning id),
    s as (insert into run_step (run_id, position, key, platform, provider, status, done, total, error_code, started_at) select id, 0, 'test_ask', 'Google', 'dataforseo', 'waiting', 3, 10, 'no_balance', now() from r returning id)
    insert into provider_call (endpoint, mode, site_id, run_step_id, unit, ask_key, shared, parameters, state, cost, read_at, settled_at) select 'google_results', 'live', '${site}', id, 'a', 'a', true, '{}', 'done', 0.0312, now(), now() from s;
    insert into provider_error (provider, code, at, paused_at) values ('dataforseo', 'no_balance', now(), now());
    delete from app_setting where name = 'dataforseo_balance'`);
  try {
    await page.goto(`/sites/${site}`);
    await expect(page.getByTestId("site-status")).toContainText("no money left at the provider");
    await expect(page.getByText(/^Cost of DataForSEO, test run \(.*\): \$0\.0312\.$/)).toBeVisible();
    await page.getByTestId("site-status").getByRole("link", { name: "See the tools" }).click();
    await expect(card(page).getByText(/^Measurements with this tool have been stopped since .* no money left at the provider\.$/)).toBeVisible();
    await expect(card(page).getByText("$0.00")).toBeVisible();
    await expect(page.getByRole("row", { name: /Example.*\$0\.0312/ })).toBeVisible();

    await expect(card(page).getByText("The balance is empty. Top up the account at DataForSEO.")).toBeVisible();
    await card(page).getByRole("button", { name: "Resume work: DataForSEO" }).click();
    await expect(toast(page, "Not resumed: no money left at the provider.")).toBeVisible();

    await control({ balance: 5 });
    await card(page).getByRole("button", { name: "Resume work: DataForSEO" }).click();
    await expect(toast(page, "Work resumed")).toBeVisible();
    await expect(card(page).getByText("Works.", { exact: true })).toBeVisible();
    await expect(card(page).getByText("$5.00")).toBeVisible();
    // The worker takes the run up by itself.
    await expect.poll(() => sql(`select status from run where site_id = '${site}'`), { timeout: 45_000 }).not.toBe("waiting");
  } finally {
    sql(`delete from site where id = '${site}'`);
  }
});

test("the page does not wait for a provider that is silent", async ({ page }) => {
  const admin = createMember("patient");
  await signIn(page, admin);
  await connect(page, admin.password);
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  sql("delete from app_setting where name = 'dataforseo_balance'");
  await control({ slowFreeMs: 20_000 });
  const start = Date.now();
  await page.goto("/settings/tools", { waitUntil: "commit" });
  await expect(card(page).getByText(/^Connected by/)).toBeVisible();
  await expect(card(page).getByText("Checking the connection…")).toBeVisible();
  expect(Date.now() - start).toBeLessThan(2000);
  await expect(card(page).getByText("The check failed just now: the provider does not answer.")).toBeVisible({ timeout: 10_000 });
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`every state of the tools passes axe and fits (${locale}, ${colorScheme})`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      const admin = createMember("states");
      const look = async (state: string) => {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          for (const path of ["/connect", "/settings/tools"]) {
            await page.goto(path);
            await page.waitForLoadState("networkidle");
            const at = `${state}: ${path} at ${width} px`;
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
            const cut = await page.locator("[data-slot=table-container]").evaluateAll((tables) => tables.filter((table) => table.scrollWidth > table.clientWidth).length);
            expect(cut, at).toBe(0);
            expect(await wcagViolations(page), at).toEqual([]);
            await page.screenshot({ path: `e2e/results/tools/${locale}-${colorScheme}-${width}-${state}${path.replaceAll("/", "-")}.png`, fullPage: true });
          }
        }
      };
      await signIn(page, admin);
      await look("missing");
      await page.locator("#dataforseo-login").fill(LOGIN.login);
      await page.locator("#dataforseo-password").fill(LOGIN.password);
      await page.locator("#dataforseo-own").fill(admin.password);
      await page.locator("#dataforseo-own").press("Enter");
      await expect(page.locator("#dataforseo-login")).toHaveCount(0);
      await look("works");
      const site = createSite(`e2e-no-cost-${randomBytes(4).toString("hex")}.example`);
      try {
        sql(`insert into provider_call (endpoint, mode, site_id, ask_key, shared, parameters, state, settled_at) values ('google_results', 'live', '${site}', 'u', false, '{}', 'unknown', now());
          insert into provider_error (provider, code, at, paused_at) values ('dataforseo', 'credentials_refused', now(), now())`);
        await look("paused");
        // A cost nobody knows is not a cost of nothing.
        await expect(page.getByRole("row", { name: locale === "pl-PL" ? /brak danych/ : /no data/ }).first()).toBeVisible();
      } finally {
        sql(`delete from site where id = '${site}'`);
      }
    });
