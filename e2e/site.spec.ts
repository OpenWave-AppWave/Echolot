import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createMember, createSite, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";

const newHost = (label: string) => `e2e-${label}-${randomBytes(4).toString("hex")}.example`;
const remove = (id: string) => sql(`delete from site where id = '${id}'`);

test("the page of a site shows a run live: the sentence, the strip and the map, then what comes next", async ({ browser }) => {
  test.setTimeout(60_000);
  const [host, page] = [newHost("page"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    await signIn(page, createMember("page"), { path: `/sites/${id}` });
    const status = page.getByTestId("site-status");
    const strip = page.getByRole("list", { name: "In the background now" });
    await expect(page.getByRole("heading", { level: 1, name: host })).toBeVisible();
    await expect(status).toContainText("Nothing is planned now");
    await expect(page.getByText("Nothing has happened yet.")).toBeVisible();
    // [S.6] The mark pulses because the worker reports, also when nothing is measured.
    await expect(status.locator(".animate-live")).toHaveCount(1);

    measure(host);
    const map = page.getByRole("group", { name: "Where the data comes from" });
    await expect(map).toBeVisible();
    await expect(status).toContainText(/Working: Asking ChatGPT, [1-5] of 6/, { timeout: 15_000 });
    await expect(map.getByRole("list", { name: "What we take" }).getByRole("listitem")).toHaveCount(2);
    await expect(map).toContainText("Step 1 of 2");
    // [S.7] What runs now and the last three stored events, nothing else.
    await expect(strip.getByRole("listitem")).toHaveCount(4);
    await expect(strip.getByRole("listitem").first()).toContainText("now");
    // At most two marks pulse on a screen.
    expect(await page.locator(".animate-live").count()).toBeLessThanOrEqual(2);
    await expect(status).toContainText("Nothing is planned now", { timeout: 20_000 });
    await expect(strip.getByRole("listitem").first()).toContainText("Finished: test run");

    // [S.4] Every row opens its evidence, and the focus comes back.
    await page.getByRole("link", { name: "Where the data comes from" }).click();
    const row = page.getByRole("button", { name: /^AI assistants/ });
    await row.click();
    const sheet = page.getByRole("dialog", { name: "AI assistants" });
    await expect(sheet.getByRole("list", { name: "Last events" }).getByRole("listitem")).toHaveCount(8);
    await expect(sheet).toContainText("Asking ChatGPT: stored result 6 of 6");
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
  } finally {
    remove(id);
  }
  await expect(page.getByRole("heading", { level: 1, name: "No such site" })).toBeVisible({ timeout: 25_000 });
});

test("[S.3] a failed run and a cut source say what happened; the run has one button, which starts it again", async ({ browser }) => {
  const [host, page] = [newHost("broken"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    sql(`with r as (insert into run (site_id, kind, status, finished_at) values ('${id}', 'test', 'partial', now()) returning id)
         insert into run_step (run_id, position, key, platform, status, done, total, error_code) select id, 0, 'test_ask', 'ChatGPT', 'failed', 2, 6, 'timeout' from r;
         insert into site_source (site_id, kind, state, last_error_code) values ('${id}', 'gsc', 'needs_attention', 'timeout')`);
    await signIn(page, createMember("broken", "member"), { path: `/sites/${id}/data` });
    await expect(page.getByRole("button", { name: /^Search Console/ })).toContainText("no answer in time");
    // The line of the cut source, and the one to the result it holds back.
    await expect(page.locator("svg path.stroke-destructive")).not.toHaveCount(0);
    sql(`delete from site_source where site_id = '${id}'`);
    await page.goto(`/sites/${id}`);
    const status = page.getByTestId("site-status");
    await expect(status).toContainText("Needs you: Asking ChatGPT: no answer in time");
    await expect(status.getByRole("button")).toHaveCount(1);
    await status.getByRole("button", { name: "Run again" }).click();
    await expect(status).toContainText("Working:", { timeout: 15_000 });
  } finally {
    remove(id);
  }
});

test("[S.6] a silent worker stops the mark and says since when; so does the switch in the account, with the same words", async ({ browser }) => {
  const [host, page] = [newHost("still"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    await signIn(page, createMember("still", "member"), { path: "/settings" });
    await Promise.all([page.waitForResponse((response) => response.request().method() === "POST"), page.getByLabel("Motion while the app works").uncheck()]);
    await page.goto(`/sites/${id}`);
    const status = page.getByTestId("site-status");
    await expect(status).toContainText("Nothing is planned now");
    await expect(page.locator(".animate-live")).toHaveCount(0);
    sql(`update site set worker_seen_at = now() - interval '10 minutes' where id = '${id}'`);
    await page.reload();
    await expect(status).toContainText(/Needs you: Background work stands still, last sign: .*An administrator can repair this/);
    await expect(status.locator(".animate-live")).toHaveCount(0);
  } finally {
    remove(id);
  }
});

test("a member downloads the site's data; only an admin removes the site, by typing its address", async ({ browser }) => {
  const [host, page, colleague] = [newHost("remove"), await newUserPage(browser), await newUserPage(browser)];
  const id = createSite(host);
  try {
    await signIn(colleague, createMember("reader", "member"), { path: `/sites/${id}/settings` });
    const [download] = await Promise.all([colleague.waitForEvent("download"), colleague.getByRole("link", { name: "Download the file" }).click()]);
    expect(JSON.parse(readFileSync(await download.path(), "utf8"))).toMatchObject({ site: { host }, runs: [], events: [] });
    await expect(colleague.getByRole("button", { name: "Remove the site" })).toHaveCount(0);

    await signIn(page, createMember("remover"), { path: `/sites/${id}/settings` });
    await page.getByRole("button", { name: "Remove the site" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("textbox")).toBeFocused();
    await page.keyboard.type("example.com");
    await page.keyboard.press("Enter");
    await expect(dialog).toContainText("This is not the address of this site.");
    await dialog.getByRole("textbox").fill(host);
    await dialog.getByRole("button", { name: "Remove the site" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: host })).toHaveCount(0);
    expect((await colleague.request.get(`/api/sites/${id}/export`)).status()).toBe(404);
  } finally {
    remove(id);
  }
});

for (const [locale, colorScheme, width] of [["pl-PL", "light", 390], ["pl-PL", "dark", 1440], ["en-GB", "dark", 390], ["en-GB", "light", 1440]] as const)
  test(`the pages of a site have no accessibility finding and no sideways scrolling: ${locale}, ${colorScheme}, ${width}`, async ({ browser }) => {
    test.setTimeout(60_000);
    const host = newHost("look");
    const id = createSite(host);
    try {
      sql(`with r as (insert into run (site_id, kind, status, started_at) values ('${id}', 'trial', 'waiting', now()) returning id),
             s as (insert into run_step (run_id, position, key, platform, status, done, total, started_at, error_code) select r.id, v.* from r, (values (0, 'test_read', null, 'done', 3, 3, now(), null), (1, 'test_ask', 'ChatGPT', 'waiting', 4, 6, now(), 'timeout'), (2, 'test_count', null, 'queued', 0, null::int, null::timestamptz, null)) v returning id, run_id, done, total)
           insert into run_event (site_id, run_id, run_step_id, type, done, total) select '${id}', run_id, id, 'result_stored', done, total from s where done > 0;
           insert into site_source (site_id, kind, state, last_success_at) values ('${id}', 'bing', 'connected', now()), ('${id}', 'logs', 'not_connected', null);
           insert into run_plan (site_id, kind, starts_at) values ('${id}', 'cycle', now() + interval '3 days')`);
      const page = await newUserPage(browser, { locale, colorScheme, viewport: { width, height: 1000 } });
      await signIn(page, createMember("look"));
      for (const part of ["", "/data", "/settings"]) {
        await page.goto(`/sites/${id}${part}`);
        await expect(page.getByRole("heading", { level: 1, name: host })).toBeVisible();
        // The lines are drawn from the measured places of the rows.
        if (part !== "/settings") await expect(page.locator("svg path.stroke-destructive")).not.toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath(`site${part.replace("/", "-")}.png`), fullPage: true });
        expect(await wcagViolations(page), part).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), part).toBe(true);
      }
    } finally {
      remove(id);
    }
  });
