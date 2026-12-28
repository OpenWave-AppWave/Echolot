import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createMember, createSite, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";

const newHost = (label: string) => `e2e-${label}-${randomBytes(4).toString("hex")}.example`;
const remove = (id: string) => sql(`delete from site where id = '${id}'`);

test("[S.7] the page of a site shows a run live: the sentence, the map, and in the strip under it what runs, what happened and what comes next", async ({ browser }) => {
  test.setTimeout(60_000);
  const [host, page] = [newHost("page"), await newUserPage(browser)];
  const id = createSite(host);
  sql(`update site set measure_since = now() where id = '${id}'; insert into run_plan (site_id, kind, starts_at) values ('${id}', 'cycle', now() + interval '3 days 1 hour')`);
  try {
    // The strip stands under the map: always on the page of the data, and on the overview while a run works.
    await signIn(page, createMember("page"), { path: `/sites/${id}/data` });
    const status = page.getByTestId("site-status");
    const strip = page.getByRole("list", { name: "In the background now" });
    await expect(strip.getByRole("listitem")).toHaveCount(1);
    await expect(strip).toContainText(/Then: repeat measurement.*in 3 days/);
    await page.goto(`/sites/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(page.getByRole("main").getByText(host, { exact: true }).first()).toBeVisible();
    await expect(status).toContainText("Next time:");
    await expect(strip).toHaveCount(0);
    // [S.6] The mark pulses because the worker reports, also when nothing is measured.
    await expect(status.locator(".animate-live")).toHaveCount(1);

    measure(host);
    const map = page.getByRole("group", { name: "Where the data comes from" });
    await expect(map).toBeVisible();
    await expect(status).toContainText(/Working: Asking ChatGPT, [1-5] of 6/, { timeout: 15_000 });
    await expect(map.getByRole("list", { name: "What we take" }).getByRole("listitem")).toHaveCount(2);
    await expect(map).toContainText("Step 1 of 2");
    // What runs now, the last three stored events and the next plan, nothing else.
    await expect(strip.getByRole("listitem")).toHaveCount(5);
    await expect(strip.getByRole("listitem").first()).toContainText("now");
    // At most two marks pulse on a screen.
    expect(await page.locator(".animate-live").count()).toBeLessThanOrEqual(2);
    await expect(status).toContainText("Next time:", { timeout: 20_000 });
    await expect(strip).toHaveCount(0);
    await page.goto(`/sites/${id}/data`);
    await expect(strip.getByRole("listitem").first()).toContainText("Finished: test run");
  } finally {
    remove(id);
  }
  await expect(page.getByRole("heading", { level: 1, name: "No such site" })).toBeVisible({ timeout: 25_000 });
});

test("[S.4] a row of the map opens its last events, how it stands and its next time, and the focus comes back", async ({ browser }) => {
  const [host, page] = [newHost("evidence"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    sql(`with r as (insert into run (site_id, kind, status, started_at, finished_at) values ('${id}', 'cycle', 'done', now(), now()) returning id),
           s as (insert into run_step (run_id, position, key, platform, status, done, total, started_at) select id, 0, 'test_ask', 'ChatGPT', 'done', 30, 30, now() from r returning id, run_id)
         insert into run_event (site_id, run_id, run_step_id, type, done, total) select '${id}', run_id, s.id, 'result_stored', n, 30 from s, generate_series(1, 30) n order by n;
         update site set measure_since = now() where id = '${id}'; insert into run_plan (site_id, kind, starts_at) values ('${id}', 'cycle', now() + interval '3 days');
         insert into site_source (site_id, kind, state, last_success_at) values ('${id}', 'bing', 'connected', now())`);
    await signIn(page, createMember("evidence"), { path: `/sites/${id}/data` });
    const row = page.getByRole("button", { name: /^AI assistants/ });
    await row.click();
    const sheet = page.getByRole("dialog", { name: "AI assistants" });
    const events = sheet.getByRole("list", { name: "Last events" }).getByRole("listitem");
    await expect(events).toHaveCount(20);
    await expect(events.first()).toContainText("Asking ChatGPT: stored result 30 of 30");
    await expect(sheet).toContainText("Done: Asking ChatGPT, 30 of 30");
    await expect(sheet).toContainText("Next time:");
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
    // The next measurement is no promise of this source.
    await page.getByRole("button", { name: /^Bing/ }).click();
    await expect(page.getByRole("dialog", { name: "Bing" })).toContainText("data until");
    await expect(page.getByRole("dialog", { name: "Bing" })).not.toContainText("Next time:");
  } finally {
    remove(id);
  }
});

test("a run that waits in the queue and one that broke in the middle are not shown as empty or finished", async ({ browser }) => {
  const [host, page] = [newHost("cut"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    // Of a kind without a queue, so no worker takes it.
    sql(`insert into run (site_id, kind, status) values ('${id}', 'monthly', 'queued')`);
    await signIn(page, createMember("cut"), { path: `/sites/${id}/data` });
    await expect(page.getByText("The map appears when the first step starts.")).toBeVisible();
    sql(`with r as (update run set status = 'failed', started_at = now(), finished_at = now() where site_id = '${id}' returning id)
         insert into run_step (run_id, position, key, platform, status, done, total, started_at) select r.id, v.* from r, (values (0, 'test_read', null, 'done', 3, 3, now()), (1, 'test_ask', 'ChatGPT', 'queued', 4, 6, now())) v`);
    await page.reload();
    await expect(page.getByTestId("site-status")).toContainText(/Needs you: Asking ChatGPT, 4 of 6. Reason: cut off before the end.*Held back: Choice/);
    await expect(page.getByRole("button", { name: /^AI assistants/ })).toBeVisible();
    await expect(page.getByRole("group", { name: "Where the data comes from" })).toContainText("Sources ready: 1 of 2");
    await expect(page.getByRole("group", { name: "Where the data comes from" })).not.toContainText("Finished");
  } finally {
    remove(id);
  }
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
    await expect(status).toContainText("Needs you: Asking ChatGPT, 2 of 6. Reason: no answer in time");
    await expect(status.getByRole("button")).toHaveCount(1);
    await status.getByRole("button", { name: "Run again" }).click();
    await expect(status).toBeFocused();
    await expect(status).toContainText("Working:", { timeout: 15_000 });
  } finally {
    remove(id);
  }
});

test("[S.6] the switch in the account stops the mark, and the words stay the same", async ({ browser }) => {
  const [host, page] = [newHost("still"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    await signIn(page, createMember("still", "member"), { path: `/sites/${id}` });
    const status = page.getByTestId("site-status");
    await expect(status.locator(".animate-live")).toHaveCount(1);
    const words = (await status.textContent())!;
    await page.goto("/settings");
    await Promise.all([page.waitForResponse((response) => response.request().method() === "POST"), page.getByLabel("Motion while the app works").uncheck()]);
    await page.goto(`/sites/${id}`);
    await expect(status).toHaveText(words);
    await expect(page.locator(".animate-live")).toHaveCount(0);
  } finally {
    remove(id);
  }
});

test("[S.6] a page that lost its connection says since when it shows the past, and its marks stand still until it is back", async ({ browser }) => {
  const [host, page] = [newHost("lost"), await newUserPage(browser)];
  const id = createSite(host);
  try {
    await page.clock.install();
    await signIn(page, createMember("lost"), { path: `/sites/${id}` });
    const mark = page.getByTestId("site-status").locator(".animate-live");
    const moves = () => mark.evaluate((element) => getComputedStyle(element).animationName);
    expect(await moves()).not.toBe("none");
    await page.context().setOffline(true);
    const lost = page.getByText(/^No connection since \w+day/);
    // An open stream may still bring its last word after the connection is cut.
    await expect(async () => {
      await page.clock.fastForward("02:05");
      await expect(lost).toBeVisible({ timeout: 2000 });
      expect(await moves()).toBe("none");
    }).toPass({ timeout: 30_000 });
    await page.context().setOffline(false);
    await expect(async () => {
      await page.clock.fastForward("01:00");
      await expect(lost).toHaveCount(0, { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    expect(await moves()).not.toBe("none");
  } finally {
    remove(id);
  }
});

test("a member downloads the site's data; only an admin removes the site, by typing its address", async ({ browser }) => {
  const [host, page, colleague] = [newHost(`remove-${"longname".repeat(5)}`), await newUserPage(browser, { viewport: { width: 390, height: 800 } }), await newUserPage(browser)];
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
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.keyboard.type("example.com");
    await page.keyboard.press("Enter");
    await expect(dialog).toContainText("This is not the address of this site.");
    await dialog.getByRole("textbox").fill(host);
    await dialog.getByRole("button", { name: "Remove the site" }).click();
    await expect(page).toHaveURL(/\/sites$/);
    await expect(page.getByRole("heading", { level: 1, name: "All sites" })).toBeVisible();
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
      // At its limit, because every other waiting run is started again by the worker while the test looks.
      sql(`with r as (insert into run (site_id, kind, status, started_at) values ('${id}', 'trial', 'waiting', now()) returning id),
             s as (insert into run_step (run_id, position, key, platform, status, done, total, started_at, error_code) select r.id, v.* from r, (values (0, 'test_read', null, 'done', 3, 3, now(), null), (1, 'test_ask', 'ChatGPT', 'waiting', 4, 6, now(), 'reading_limit'), (2, 'test_count', null, 'queued', 0, null::int, null::timestamptz, null)) v returning id, run_id, done, total)
           insert into run_event (site_id, run_id, run_step_id, type, done, total) select '${id}', run_id, id, 'result_stored', done, total from s where done > 0;
           insert into site_source (site_id, kind, state, last_success_at) values ('${id}', 'bing', 'connected', now()), ('${id}', 'logs', 'not_connected', null) on conflict (site_id, kind) do nothing;
           update site set measure_since = now() where id = '${id}'; insert into run_plan (site_id, kind, starts_at) values ('${id}', 'cycle', now() + interval '3 days')`);
      const page = await newUserPage(browser, { locale, colorScheme, viewport: { width, height: 1000 } });
      await signIn(page, createMember("look"));
      for (const [part, title] of locale === "pl-PL" ? [["", "Przegląd"], ["/data", "Skąd są dane"], ["/settings", "Ustawienia"]] : [["", "Overview"], ["/data", "Where the data comes from"], ["/settings", "Settings"]]) {
        await page.goto(`/sites/${id}${part}`);
        await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
        await expect(page.getByRole("main").getByText(host, { exact: true }).first()).toBeVisible();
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
