import type { Page } from "@playwright/test";
import { createMember, expect, inEveryLook, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";
import { anew, auditZero, connected, firm, forget } from "./invented";

const HOST = "ogrody.example";
const primary = (page: Page) => page.locator('[data-slot="button"][data-variant="default"]:visible');

test.beforeEach(anew);
test.afterAll(forget);

/** Both Google sources read for the two months before today, as a reading leaves them: the report's "before". */
const readGoogle = (siteId: string) =>
  sql(`
    insert into google_source (site_id, kind, property, data_property, time_zone, data_until, confirmed_at, confirmed_by, sync)
    select '${siteId}', kind, 'properties/111', 'properties/111', 'Europe/Warsaw', current_date - 1, now(), (select id from "user" limit 1), '{"history":true,"keyEvents":["generate_lead"]}' from (values ('gsc'), ('ga4')) as sources (kind)
    on conflict (site_id, kind) do update set property = excluded.property, data_property = excluded.data_property, time_zone = excluded.time_zone, data_until = excluded.data_until, confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by, sync = excluded.sync;
    insert into search_row (site_id, day, scope, grain, keys, clicks, impressions) select '${siteId}', current_date - n, 'all', 'total', '[]', 3, 40 from generate_series(1, 60) n;
    insert into analytics_row (site_id, day, report, sessions) select '${siteId}', current_date - n, 'all', 20 from generate_series(1, 60) n;
    insert into analytics_row (site_id, day, report, source, page, sessions) select '${siteId}', current_date - n, 'ai', 'chatgpt.com', '/cennik', 2 from generate_series(1, 60) n;`);

/** A site after its audit zero: a score, a queue of tasks and a map of questions. */
async function measured(page: Page) {
  await connected(page);
  const siteId = firm(HOST);
  await auditZero(page, siteId);
  return siteId;
}

test("@screen:score [E.1] [D.6] [T.3] [M.3] the score, the first task, its page and the map of questions, by keyboard", async ({ page }) => {
  test.setTimeout(420_000);
  const siteId = await measured(page);
  await page.goto(`/sites/${siteId}`);
  const sheet = page.getByRole("dialog");
  // The conclusion, the five stages and one button that leads on.
  await expect(page.getByTestId("conclusion")).toContainText("Too few answers to say how often assistants recommend the firm.");
  await expect(page.getByTestId("site-result").getByRole("list", { name: "The five stages" })).toBeVisible();
  await expect(page.getByTestId("next-step").getByRole("link")).toHaveText(["Go to task 1"]);
  await expect(primary(page)).toHaveCount(0);

  const counted = page.getByRole("main").getByRole("link", { name: /^Score, .*, where this number comes from$/ });
  await counted.focus();
  await page.keyboard.press("Enter");
  await expect(sheet.getByRole("table", { name: "What it is counted from" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(counted).toBeFocused();

  // The first task and the other current ones, without the links to the rest.
  const now = page.getByTestId("do-now").locator(`a[href^="/sites/${siteId}/tasks/"]`);
  expect(await now.count()).toBeGreaterThan(0);
  expect(await now.count()).toBeLessThanOrEqual(3);
  await now.first().press("Enter");
  await expect(page.getByTestId("task")).toBeVisible();
  expect(await primary(page).count()).toBeLessThanOrEqual(1);

  await page.goto(`/sites/${siteId}?page=${encodeURIComponent("/oferta/projekt")}`);
  await expect(sheet).toContainText("/oferta/projekt");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await page.goto(`/sites/${siteId}/questions`);
  const question = page.getByTestId("question-map").getByRole("row").nth(1).getByRole("link").first();
  await question.focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(question).toBeFocused();

  // The three sentences stand in the report.
  await page.goto(`/sites/${siteId}`);
  await page.getByRole("link", { name: "Get the PDF report" }).press("Enter");
  await expect(page.getByTestId("summary")).toContainText("Assistants recommend the firm in 0 of 6 answers");
  await expect(page.getByTestId("summary")).toContainText("there is nothing to quote");
});

test("[U.4] without a competitor no screen, report or brief speaks of a share, and with one it is there", async ({ page }) => {
  test.setTimeout(420_000);
  await connected(page);
  const siteId = firm(HOST);
  sql(`delete from firm where site_id = '${siteId}'`);
  const runId = await auditZero(page, siteId);
  const [report, brief] = [`/sites/${siteId}/runs/${runId}`, `/api/sites/${siteId}/runs/${runId}/brief`];
  const stages = ["index", "candidate", "access", "understanding", "citation"].map((name, i) => [`/sites/${siteId}?stage=${i + 1}`, `${name}-stage`]);
  const SHARE = /Share of recommendations|Udział w\spoleceniach/;
  for (const [address, shown] of [[`/sites/${siteId}`, "site-result"], ...stages, [`/sites/${siteId}/ai?open=figures`, "figures"], [`/sites/${siteId}/ai/said`, "read"], [`/sites/${siteId}/ai/cited`, "read"], [`/sites/${siteId}/ai?figure=share_of_voice`, "figures"], [`/sites/${siteId}/questions`, "question-map"], [report, "report-answers"]]) {
    await page.goto(address);
    await expect(page.getByTestId(shown)).toBeVisible();
    await expect(page.getByRole("main"), address).not.toContainText(SHARE);
    await expect(page.getByText("Beside the cited competitors"), address).toHaveCount(0);
  }
  const text = async () => (await page.request.get(brief)).text();
  expect(await text()).toContain("ogrody.example");
  expect(await text()).not.toMatch(SHARE);

  // A member chooses one: the same stored answers have a share now.
  sql(`insert into firm (site_id, name, host, reason) values ('${siteId}', 'Zieleń', 'zielen.example', 'seen')`);
  for (const address of [`/sites/${siteId}/ai`, report]) {
    await page.goto(address);
    await expect(page.getByRole("main"), address).toContainText(SHARE);
  }
});

test("[W8c] the report prints on A4 in the light theme, without the frame of the app and with nothing cut", async ({ browser }) => {
  test.setTimeout(420_000);
  const page = await newUserPage(browser, { colorScheme: "dark" });
  const siteId = await measured(page);
  await page.goto(`/sites/${siteId}`);
  await page.getByRole("link", { name: "Get the PDF report" }).press("Enter");
  await expect(page.getByTestId("report")).toBeVisible();
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
  expect(await isDark()).toBe(true);
  await page.evaluate(() => { window.print = () => { document.title = "printed"; }; });
  await page.getByRole("button", { name: "Save as PDF" }).press("Enter");
  await expect(page).toHaveTitle("printed");

  // A4 less its margins, at 96 dots an inch.
  await page.setViewportSize({ width: 688, height: 1000 });
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => { dispatchEvent(new Event("beforeprint")); });
  expect(await isDark()).toBe(false);
  await expect(page.getByTestId("report")).toBeVisible();
  for (const gone of [page.locator("aside"), page.locator("header").filter({ hasText: "Echolot" }), page.getByTestId("site-status"), page.getByRole("navigation"), page.getByRole("button", { name: "Save as PDF" })]) await expect(gone.filter({ visible: true })).toHaveCount(0);
  const wide = await page.getByTestId("report").evaluate((report) => [...report.querySelectorAll<HTMLElement>("*")].filter((one) => !one.closest(".sr-only") && getComputedStyle(one).display !== "inline" && one.scrollWidth > one.clientWidth + 1).map((one) => `${one.tagName} ${one.textContent?.slice(0, 60)}`));
  expect(wide).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const pdf = await page.pdf({ format: "A4", printBackground: true });
  expect(pdf.length).toBeGreaterThan(10_000);
  if (process.env.SHOTS) await page.pdf({ format: "A4", path: `${process.env.SHOTS}/report.pdf` });
  await page.evaluate(() => { dispatchEvent(new Event("afterprint")); });
  expect(await isDark()).toBe(true);
});

test("the score, report, task and map screens pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(600_000);
  const first = await newUserPage(browser);
  const siteId = await measured(first);
  await first.goto(`/sites/${siteId}`);
  const task = await first.getByTestId("do-now").getByRole("link").first().getAttribute("href");
  const runId = sql(`select id from run where site_id = '${siteId}' and kind = 'point_zero'`);
  const SCREENS = {
    report: [`/sites/${siteId}/runs/${runId}`, "report"],
    result: [`/sites/${siteId}`, "site-result"],
    counted: [`/sites/${siteId}?figure=site_score`, "figure-rows"],
    task: [task!, "task"],
    map: [`/sites/${siteId}/questions`, "question-map"],
  };
  readGoogle(siteId);
  const end = (status: string) => sql(`update run set status = '${status}' where id = '${runId}'`);
  const STATES = { partial: "partial", waits: "failed" };
  const open = new Map<string, Page>();
  await inEveryLook(async ({ locale, colorScheme }) => {
    const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
    open.set(`${locale}, ${colorScheme}`, page);
    await signIn(page, createMember("scorescreens"));
    for (const [state, [address, shown]] of Object.entries(SCREENS))
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(address);
        await expect(page.getByTestId(shown)).toBeVisible();
        if (state === "report") await expect(page.getByTestId("report-before")).toBeVisible();
        const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
        expect(await wcagViolations(page), at).toEqual([]);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
      }
  });
  // The state is one for all of them.
  for (const [state, status] of Object.entries(STATES)) {
    end(status);
    await inEveryLook(async ({ locale, colorScheme }) => {
      const page = open.get(`${locale}, ${colorScheme}`)!;
      for (const [name, address, shown] of [["overview", `/sites/${siteId}`, "next-step"], ["report", `/sites/${siteId}/runs/${runId}`, state === "waits" ? "report-waits" : "partial"]]) {
        await page.setViewportSize({ width: 390, height: 900 });
        await page.goto(address);
        await expect(page.getByTestId(shown)).toBeVisible();
        expect(await wcagViolations(page), `${name}, ${state}, ${locale}, ${colorScheme}`).toEqual([]);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${state}-${name}-390-${locale}-${colorScheme}.png`, fullPage: true });
      }
    });
  }
  end("done");
});
