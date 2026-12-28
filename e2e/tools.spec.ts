import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, createSite, expect, expectSignedIn, HOME, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { chooseModel, FAKE } from "./invented";

// The fake provider of compose.dev.yaml, with the login its source gives (src/test/dataforseo/server.ts).
const LOGIN = { login: "tests@example.com", password: "invented-password-1" };
const control = (behaviour: object) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify(behaviour) });
const forget = () => sql("delete from app_setting where name in ('dataforseo', 'dataforseo_balance', 'openrouter', 'tools_skipped'); delete from provider_error where provider in ('dataforseo', 'openrouter'); delete from model_check");
// The fake OpenRouter at the same address (src/test/openrouter/server.ts).
const KEY = "invented-key-1";
const controlModels = (behaviour: object) => fetch(`${FAKE}/openrouter/control`, { method: "POST", body: JSON.stringify(behaviour) });
const HAIKU = ["anthropic/claude-haiku-5.5", "anthropic/claude-haiku-5.5-20261201"] as const;
/** A check that has ended, without its paid questions. */
const checked = ([id, canonical]: readonly [string, string], enough = true) =>
  sql(`insert into model_check (model, canonical, prompt_version, state, enough, result, cost, ended_at) values ('${id}', '${canonical}', 2, 'done', ${enough}, '${JSON.stringify({ scores: [["recommended", 32, 33], ["facts", enough ? 15 : 12, 16], ["firm", 33, 33], ["refusal", 33, 33]].map(([job, agreed, of]) => ({ job, agreed, of, enough: enough || job !== "facts" })), differences: [] })}', 0.0123, now())`);
const check = (page: Page) => page.getByRole("region", { name: "Check of the reading model" });
const model = (page: Page) => page.getByRole("region", { name: "OpenRouter", exact: true });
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
  await controlModels({ reset: true });
});
test.afterAll(async () => {
  forget();
  sql("insert into app_setting (name, value) values ('tools_skipped', '{}') on conflict do nothing");
  await control({ reset: true });
  await controlModels({ reset: true });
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
  await expect(page).toHaveURL(HOME);
  await expectSignedIn(page, admin.name);

  await page.goto("/settings/tools");
  await expect(page.getByRole("region", { name: "Cost of DataForSEO" })).toBeVisible();
  await card(page).getByRole("button", { name: "Disconnect: DataForSEO" }).click();
  await page.getByRole("alertdialog").getByLabel("Your Echolot password").fill(admin.password);
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(toast(page, "DataForSEO disconnected")).toBeVisible();
  await expect(card(page).getByLabel("API login")).toBeVisible();
});

test("[K.2] a member is not led there, sees the state and cannot change it; an admin may skip", async ({ page, browser }) => {
  const reader = createMember("reader", "member");
  await signIn(page, reader);
  await expect(page).toHaveURL(HOME);
  await expectSignedIn(page, reader.name);
  await page.goto("/settings/tools");
  await expect(card(page).getByText("An admin can connect it.")).toBeVisible();
  await expect(card(page).getByRole("button")).toHaveCount(0);
  await page.goto("/connect");
  await expect(page).toHaveURL(/\/settings$/);

  const [admin, later] = [await newUserPage(browser), createMember("later")];
  await signIn(admin, later);
  await admin.getByRole("button", { name: "Skip for now" }).click();
  await expect(admin).toHaveURL(HOME);
  await expectSignedIn(admin, later.name);
  await admin.goto("/");
  await expect(admin).toHaveURL(HOME);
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
    await page.getByTestId("site-status").getByRole("link", { name: "Where the data comes from" }).click();
    await expect(page.getByText(/^Cost of DataForSEO, test run \(.*\): \$0\.0312\.$/)).toBeVisible();
    await page.getByTestId("site-status").getByRole("link", { name: "See the tools" }).click();
    await expect(card(page).getByText(/^Work with this tool has been stopped since .* no money left at the provider\.$/)).toBeVisible();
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

async function connectModel(page: Page, own: string, key = KEY) {
  await model(page).getByLabel("API key").fill(key);
  await model(page).getByLabel("Your Echolot password").fill(own);
  await model(page).getByRole("button", { name: "Check and save" }).click();
}

test("@screen:connect [K.1] the model: a refused key stores nothing, a good one is saved by keyboard, then a model that was checked, without the key", async ({ page }) => {
  const admin = createMember("reader-admin");
  await signIn(page, admin);
  await expect(page).toHaveURL(/\/connect$/);
  await expect(model(page).getByText(/^Not connected\. Without it/)).toBeVisible();
  await expect(model(page).getByRole("link", { name: "API Keys at OpenRouter" })).toHaveAttribute("href", "https://openrouter.ai/settings/keys");
  await expect(model(page).getByText("Save the key first. Then check and choose a model.")).toBeVisible();
  await expect(model(page).getByLabel("Model for reading")).toHaveCount(0);
  await expect(check(page)).toHaveCount(0);
  await connectModel(page, admin.password, "invented-wrong");
  await expect(model(page).getByRole("alert")).toHaveText("Not saved: the provider refused the key.");
  expect(sql("select count(*) from app_setting where name = 'openrouter'")).toBe("0");

  await model(page).getByLabel("API key").fill(KEY);
  await model(page).getByLabel("Your Echolot password").focus();
  await page.keyboard.type(admin.password);
  await page.keyboard.press("Enter");
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  await expect(model(page).getByRole("button", { name: "Change: OpenRouter" })).toBeFocused();
  await expect(model(page).getByText("$12.50")).toBeVisible();
  expect(await page.content()).not.toContain(KEY);
  await expect(page.getByRole("link", { name: "Go to the app" })).toBeVisible();

  // The model is already proposed, and it is saved only once it was checked.
  await expect(check(page).getByLabel("Model")).toHaveText("Anthropic: Claude Haiku 5.5");
  await model(page).getByRole("button", { name: "Change: OpenRouter" }).click();
  await expect(model(page).getByLabel("Model for reading")).toHaveText("Anthropic: Claude Haiku 5.5");
  await model(page).getByRole("button", { name: "Check and save" }).click();
  await expect(model(page).getByRole("alert")).toContainText("check this model first");
  checked(HAIKU);
  await model(page).getByRole("button", { name: "Check and save" }).click();
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  await expect(model(page).getByText("Works.", { exact: true })).toBeVisible();
  await expect(model(page).getByText("Anthropic: Claude Haiku 5.5. Per million tokens, up to $0.10 for reading and $0.50 for writing.")).toBeVisible();
  await expect(check(page).getByText("The model may read answers.")).toBeVisible();
  await expect(check(page).getByText("32 of 33 (96%), at least 90% is needed")).toBeVisible();

  await model(page).getByRole("button", { name: "Change: OpenRouter" }).click();
  await expect(model(page).getByLabel("Your Echolot password")).toHaveCount(0);
  await model(page).getByLabel("Model for writing").click();
  await page.getByPlaceholder("Search models").fill("small");
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option")).toContainText("0.30 / $1.20");
  await page.keyboard.press("Enter");
  await model(page).getByRole("button", { name: "Check and save" }).click();
  await expect(model(page).getByText(/^Example: Reader Small\. Per million tokens/)).toBeVisible();

  await page.goto("/settings/tools");
  // Three tiny questions so far: none for the key, one on the first saving of a model, two on the second. A page view pays nothing.
  expect((await (await fetch(`${FAKE}/openrouter/log`)).json() as { asked: unknown[] }).asked).toHaveLength(3);
  await expect(page.getByRole("region", { name: "Cost of OpenRouter" }).getByRole("row", { name: /^No site or a removed site/ })).toBeVisible();
  await model(page).getByRole("button", { name: "Disconnect: OpenRouter" }).click();
  await page.getByRole("alertdialog").getByLabel("Your Echolot password").fill(admin.password);
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(toast(page, "OpenRouter disconnected")).toBeVisible();
  await expect(model(page).getByLabel("API key")).toBeVisible();
});

test("[K.1] another key is saved alone, also while no model is saved and when the saved one has left the list", async ({ page }) => {
  const admin = createMember("new-key");
  await signIn(page, admin, { path: "/settings/tools" });
  await connectModel(page, admin.password);
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  const saved = () => sql("select value::jsonb->>'sealed' || ' ' || coalesce(value::jsonb->'reading'->>'id', 'none') from app_setting where name = 'openrouter'").split(" ");
  for (const reading of ["none", "example/left"]) {
    if (reading !== "none") chooseModel(reading, reading);
    await page.reload();
    const [before] = saved();
    await model(page).getByRole("button", { name: "Change: OpenRouter" }).click();
    await expect(model(page).getByLabel("Model for reading")).toBeVisible();
    await model(page).getByLabel("API key").fill(KEY);
    await expect(model(page).getByLabel("Model for reading")).toHaveCount(0);
    await model(page).getByLabel("Your Echolot password").fill(admin.password);
    await model(page).getByRole("button", { name: "Check and save" }).click();
    await expect(model(page).getByRole("button", { name: "Change: OpenRouter" })).toBeVisible();
    const [sealed, id] = saved();
    expect(id).toBe(reading);
    expect(sealed).not.toBe(before);
  }
});

test("[L.3] an admin starts the check of a model after a question about its cost, sees since when it runs and then its result; a member only reads it", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const admin = createMember("checker");
  await signIn(page, admin, { path: "/settings/tools" });
  await connectModel(page, admin.password);
  await expect(check(page).getByLabel("Model")).toHaveText("Anthropic: Claude Haiku 5.5");
  await controlModels({ always: { slowMs: 700 } });
  await check(page).getByRole("button", { name: "Check the model" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("about 40 requests");
  await dialog.getByRole("button", { name: "Check the model" }).press("Enter");
  await expect(check(page).getByText(/^Checking since /)).toBeVisible();
  await expect(check(page).getByRole("button")).toHaveCount(0);
  // The fake reads other things than a person does.
  await expect(check(page).getByText("Too little agreement: it cannot be saved for reading.")).toBeVisible({ timeout: 60_000 });
  await expect(check(page).getByRole("button", { name: "Check the model" })).toBeVisible();
  await model(page).getByRole("button", { name: "Change: OpenRouter" }).click();
  await model(page).getByRole("button", { name: "Check and save" }).click();
  await expect(model(page).getByRole("alert")).toContainText("it agreed on less than 90% in the check");

  const reader = await newUserPage(browser);
  await signIn(reader, createMember("check-reader", "member"), { path: "/settings/tools" });
  await expect(check(reader).getByText("Too little agreement: it cannot be saved for reading.")).toBeVisible();
  await expect(check(reader).getByRole("button")).toHaveCount(0);
});

test("[S.3] a used-up limit of the key: the page says what to do, and resuming asks first; a key without a limit gets advice", async ({ page }) => {
  const admin = createMember("limit");
  await signIn(page, admin);
  await connectModel(page, admin.password);
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  chooseModel(...HAIKU);
  await controlModels({ left: 0 });
  sql("insert into provider_error (provider, code, at, paused_at) values ('openrouter', 'key_limit', now(), now())");
  await page.goto("/settings/tools");
  await expect(model(page).getByText("Raise the limit of the key at OpenRouter.")).toBeVisible();
  await model(page).getByRole("button", { name: "Resume work: OpenRouter" }).click();
  await expect(toast(page, "Not resumed: the spending limit of the key is used up.")).toBeVisible();
  await controlModels({ left: null });
  await model(page).getByRole("button", { name: "Resume work: OpenRouter" }).click();
  await expect(toast(page, "Work resumed")).toBeVisible();
  await expect(model(page).getByText("This key may spend everything on the account. Set a limit on it at OpenRouter.")).toBeVisible();
  await expect(model(page).getByText("Works.", { exact: true })).toBeVisible();
});

test("the page does not wait for a provider that is silent", async ({ page }) => {
  const admin = createMember("patient");
  await signIn(page, admin);
  await connect(page, admin.password);
  await expect(toast(page, "Saved. The connection works")).toBeVisible();
  await connectModel(page, admin.password);
  await expect(model(page).getByRole("button", { name: "Change: OpenRouter" })).toBeVisible();
  sql("delete from app_setting where name = 'dataforseo_balance'");
  await control({ slowFreeMs: 20_000 });
  await controlModels({ slowKeyMs: 20_000 });
  const start = Date.now();
  await page.goto("/settings/tools", { waitUntil: "commit" });
  await expect(card(page).getByText(/^Connected by/)).toBeVisible();
  await expect(card(page).getByText("Checking the connection…")).toBeVisible();
  expect(Date.now() - start).toBeLessThan(2000);
  for (const row of [card(page), model(page)]) await expect(row.getByText("The check failed just now: the provider does not answer.")).toBeVisible({ timeout: 10_000 });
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
      await page.locator("#openrouter-key").fill(KEY);
      await page.locator("#openrouter-own").fill(admin.password);
      await page.locator("#openrouter-own").press("Enter");
      await expect(page.locator("#openrouter-key")).toHaveCount(0);
      await look("only-key");
      chooseModel(...HAIKU);
      checked(HAIKU);
      await look("works");
      checked(HAIKU, false);
      sql("insert into model_check (model, canonical, prompt_version) values ('example/reader-small', 'example/reader-small', 2)");
      await look("checking");
      sql("update model_check set state = 'failed', code = 'interrupted', ended_at = now() where state = 'running'");
      // Everything the model can say at once: no limit, one model that leaves, one that is gone.
      await controlModels({ left: null });
      const chosen = (reading: string | null, writing: string | null) => sql(`update app_setting set value = jsonb_set(jsonb_set(value::jsonb, '{reading}', '${reading ? JSON.stringify({ id: reading, canonical: reading, reasoning: false, expires: null }) : "null"}'), '{writing}', '${writing ? JSON.stringify({ id: writing, canonical: writing, reasoning: false, expires: null }) : "null"}')::text where name = 'openrouter'`);
      chosen("example/reader-leaving", "example/keeps-data");
      await look("leaving");
      chosen(null, null);
      await controlModels({ left: 0 });
      await look("no-model");
      const row = page.getByRole("region", { name: "OpenRouter", exact: true });
      await row.getByRole("button", { name: /^(Change|Zmień): / }).click();
      await row.locator("#openrouter-writing").click();
      await expect(page.getByRole("option").nth(1)).toBeVisible();
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await wcagViolations(page), `open list at ${width} px`).toEqual([]);
        await page.screenshot({ path: `e2e/results/tools/${locale}-${colorScheme}-${width}-open-list.png` });
      }
      await page.keyboard.press("Escape");
      chosen("anthropic/claude-sonnet-5.6", null);
      await controlModels({});
      const site = createSite(`e2e-no-cost-${randomBytes(4).toString("hex")}.example`);
      try {
        sql(`insert into provider_call (endpoint, mode, site_id, ask_key, shared, parameters, state, settled_at) values ('google_results', 'live', '${site}', 'u', false, '{}', 'unknown', now());
          insert into provider_error (provider, code, at, paused_at) values ('dataforseo', 'credentials_refused', now(), now()), ('openrouter', 'no_private_provider', now(), now())`);
        await look("paused");
        // A cost nobody knows is not a cost of nothing.
        await expect(page.getByRole("row", { name: locale === "pl-PL" ? /brak danych/ : /no data/ }).first()).toBeVisible();
      } finally {
        sql(`delete from site where id = '${site}'`);
      }
    });
