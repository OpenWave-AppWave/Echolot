import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, createSite, expect, menu, newUserPage, primaries, signIn, sql, test, toast, unfold, wcagViolations } from "./fixtures";

const newHost = (label: string) => `e2e-${label}-${randomBytes(4).toString("hex")}.example`;
const remove = (id: string) => sql(`delete from site where id = '${id}'`);
/** A run that read 120 of 309 answers and stopped at its limit. Of a kind without a queue, so that no worker takes it up. */
function stopped(siteId: string) {
  const [runId, stepId] = [crypto.randomUUID(), crypto.randomUUID()];
  sql(`insert into run (id, site_id, kind, status, started_at, reading_limit) values ('${runId}', '${siteId}', 'monthly', 'waiting', now(), 1);
    insert into run_step (id, run_id, position, key, platform, provider, status, done, total, started_at) values (gen_random_uuid(), '${runId}', 0, 'ask_chatgpt', 'ChatGPT', 'dataforseo', 'done', 309, 309, now());
    insert into run_step (id, run_id, position, key, provider, status, done, total, error_code, started_at) values ('${stepId}', '${runId}', 1, 'read_answers', 'openrouter', 'waiting', 120, 309, 'reading_limit', now());
    insert into provider_call (site_id, run_step_id, unit, endpoint, mode, shared, state, cost, read_at, settled_at) select '${siteId}', id, '1', 'chat_gpt/llm_scraper/live', 'live', false, 'done', 0.62, now(), now() from run_step where run_id = '${runId}' and position = 0;
    insert into model_call (site_id, run_step_id, unit, job, prompt_version, model_asked, model_returned, state, tokens_in, tokens_out, tokens_cached, cost, settled_at) values
      ('${siteId}', '${stepId}', '1', 'read_answer', 2, 'example/reader', 'example/reader', 'done', 412000, 91000, 120000, 0.91, now()), ('${siteId}', '${stepId}', '2', 'confirm_statement', 2, 'example/reader', null, 'unknown', null, null, null, null, now());`);
  return { runId, stepId };
}
type Moves = { moves: number };
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("@screen:cost [U.5] a stopped reading leads to the page of the cost, opens into its jobs and goes on after an admin raises its limit", async ({ browser }) => {
  const page = await newUserPage(browser);
  const id = createSite(newHost("cost"));
  try {
    const { runId } = stopped(id);
    await signIn(page, createMember("cost"), { path: `/sites/${id}` });
    await page.getByTestId("site-status").getByRole("link", { name: "See the cost and the limit" }).click();
    const stop = page.getByRole("region", { name: "Stopped at the limit" });
    await expect(stop).toContainText("Reading the answers: 120 of 309 done, 189 left");
    // Asked, but at a cost nobody knows: the sum of everything says that it is too low.
    await expect(page.getByTestId("conclusion")).toHaveText(/^So far: at least .*1\.53\.$/);

    // Whether phrases are read on their own is chosen here too. The next step is a link, beside the one button of the stopped work.
    await expect(page.getByTestId("readings-card")).toBeVisible();
    await expect(page.getByTestId("next-step").getByRole("link", { name: "See the next step" })).toHaveAttribute("href", `/sites/${id}`);
    const main = await primaries(page);
    expect(main.length, `${main}`).toBeLessThanOrEqual(1);

    // How often each thing is read, and that what is spent on everything stands in the settings of the app, is one press away.
    await unfold(page, "Where these numbers come from");
    await expect(page.getByTestId("rhythm").getByRole("row")).toHaveCount(5);
    await expect(page.getByRole("main").getByRole("link", { name: "App settings", exact: true })).toHaveAttribute("href", "/settings/tools");

    // The sheet of a run, by keyboard, and the focus back on its link.
    const link = page.getByTestId("costs").getByRole("link", { name: /^monthly measurement/i });
    await link.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("row", { name: /^Reading the answers/ })).toContainText("412,000");
    await expect(sheet.getByRole("row", { name: /^Checking statements/ })).toContainText("no data");
    await expect(sheet.getByRole("row", { name: /^Asking ChatGPT/ })).toContainText("0.62");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(link).toBeFocused();

    const amount = stop.getByLabel("New limit for this work, in US dollars");
    await amount.fill("0.5");
    await stop.getByRole("button", { name: /^Raise the limit to .*0\.50 and finish$/ }).click();
    await expect(stop).toContainText("This is not above the present limit of the run.");
    await amount.fill("2,5");
    // A button that showed its progress keeps showing it for half a second and takes no press until then.
    await expect(stop.getByRole("button", { name: /2\.50 and finish$/ })).not.toHaveAttribute("aria-disabled");
    await amount.press("Enter");
    await expect(toast(page, "The limit is raised")).toBeVisible();
    await expect(page.getByRole("region", { name: "The limit is raised" })).toContainText("within a minute");
    expect(sql(`select r.reading_limit || ' ' || s.error_code from run r join run_step s on s.run_id = r.id and s.position = 1 where r.id = '${runId}'`)).toBe("2.5 limit_raised");
    await expect(page.getByTestId("site-status").getByRole("link", { name: "See the cost and the limit" })).toBeHidden();
  } finally {
    remove(id);
  }
});

test("[U.16] the map stands on its page with the stopped reading, a click opens its evidence and a stored event moves one square", async ({ browser }) => {
  const page = await newUserPage(browser);
  const id = createSite(newHost("map"));
  // Counts the squares that start to move along a line of the map.
  await page.addInitScript(() => {
    const [counted, animate] = [Object.assign(window, { moves: 0 }), Element.prototype.animate];
    Element.prototype.animate = function (...how) {
      if (this.matches("[role=group] > div > span[aria-hidden]")) counted.moves++;
      return animate.apply(this, how);
    };
  });
  try {
    const { runId } = stopped(id);
    // The phrases were read once, and the next reading is planned.
    sql(`with r as (insert into run (site_id, kind, status, started_at) values ('${id}', 'positions', 'done', now()) returning id)
        insert into run_step (run_id, position, key, provider, status, done, total, started_at, finished_at) select id, 0, 'read_positions', 'dataforseo', 'done', 3, 3, now(), now() from r;
      insert into run_plan (site_id, kind, starts_at) values ('${id}', 'positions', now() + interval '2 days')`);
    await signIn(page, createMember("map"), { path: `/sites/${id}` });
    // One click away from any page, in the menu and in the sentence of the site.
    const way = { name: "Where the data comes from", exact: true };
    for (const [from, part] of [[menu(page), ""], [page.getByTestId("site-status"), "/cost"]] as const) {
      await page.goto(`/sites/${id}${part}`);
      await from.getByRole("link", way).click();
      await expect(page).toHaveURL(new RegExp(`/sites/${id}/data$`));
      await expect(page.getByRole("heading", { level: 1, ...way })).toBeVisible();
      await expect(page.getByRole("group", way)).toBeVisible();
    }
    const map = page.getByRole("group", { name: "Where the data comes from" });
    for (const list of ["What we take", "What we do with it", "What it tells us"]) await expect(map.getByRole("list", { name: list }).getByRole("listitem")).not.toHaveCount(0);
    await expect(map.locator("svg path").first()).toBeAttached();
    const compare = map.getByRole("button", { name: /^\s*\d*\s*Compare/ });
    await expect(compare).toContainText("needs you: at the limit");
    await compare.click();
    await expect(page.getByRole("dialog", { name: "Compare" })).toContainText("Needs you: Reading the answers, 120 of 309. Reason: the limit of this run for the language model is used up");
    await page.keyboard.press("Escape");
    await expect(compare).toBeFocused();
    await map.getByRole("button", { name: /^Google and Maps/ }).click();
    await expect(page.getByRole("dialog", { name: "Google and Maps" })).toContainText("Positions are read every day for the first 7 days and for 7 days after a change on the website, otherwise on Monday and Thursday.");
    await page.keyboard.press("Escape");

    // One stored event of a source moves one square along its line.
    expect(await page.evaluate(() => (window as unknown as Moves).moves)).toBe(0);
    sql(`update run_step set done = done + 1, total = total + 1 where run_id = '${runId}' and position = 0;
      insert into run_event (site_id, run_id, run_step_id, type, done, total) select '${id}', run_id, id, 'result_stored', done, total from run_step where run_id = '${runId}' and position = 0`);
    await expect(map.getByRole("button", { name: /^AI assistants/ })).toContainText("310 of 310");
    await expect.poll(() => page.evaluate(() => (window as unknown as Moves).moves)).toBe(1);
  } finally {
    remove(id);
  }
});

test("the page of the cost passes axe and never scrolls sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = createSite(newHost("looks"));
  try {
    const { runId } = stopped(id);
    for (const locale of ["en-GB", "pl-PL"])
      for (const colorScheme of ["light", "dark"] as const) {
        const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
        await signIn(page, createMember("costlooks"));
        for (const [state, path] of [["page", `/sites/${id}/cost`], ["sheet", `/sites/${id}/cost?run=${runId}`], ["map", `/sites/${id}/data`]])
          for (const width of [320, 390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            await page.goto(path);
            await expect(state === "sheet" ? page.getByRole("dialog") : state === "map" ? page.locator("[data-flow-card]") : page.getByTestId("costs")).toBeVisible();
            const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
            expect(await sideways(page), at).toBe(0);
            if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cost-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: state !== "sheet" });
          }
        await page.context().close();
      }
  } finally {
    remove(id);
  }
});
