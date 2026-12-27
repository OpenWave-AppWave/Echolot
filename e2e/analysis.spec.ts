import type { Page } from "@playwright/test";
import { choose, createMember, expect, measure, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { anew, approved, chooseModel, connected, ended, FAKE, forget } from "./invented";

const HOST = "kowalski.example";
const RIGHT = "W Krakowie polecam Serwis Kowalski. Przegląd ekspresu kosztuje tam 199 zł. Drugi wybór to Serwis Nowak.";
const says = (of: string, markdown: string) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify({ of, result: { markdown } }) });
/** A trial with answers to read, and the firm's price in the register. */
async function measured() {
  const siteId = approved(HOST);
  sql(`insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at, confirmed_by) select '${siteId}', 'price', 'Przegląd ekspresu', '250 zł', 'owner', 'Cennik', '2026-12-01', now(), id from "user" limit 1`);
  await says("chat_gpt/llm_scraper/task_get", RIGHT);
  measure(HOST, "trial");
  await ended(siteId);
  return siteId;
}
/** One of the three pages about what the assistants say, by its name in their row. */
const view = (page: Page, name: "Whom they recommend" | "What they say about the firm" | "Whom they cite") => page.getByRole("main").getByRole("link", { name, exact: true }).click();
/** What is closed under its name. */
const open = (page: Page, name: string) => page.getByRole("main").locator("summary").filter({ hasText: name }).click();
const figure = (page: Page, name: string) => page.getByTestId("figures").getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${name}`) }) }).first();
/** The one closed block that explains the numbers. */
const NUMBERS = "Where these numbers come from";
// The ten figures stand in a closed section.
const allFigures = (page: Page) => page.locator("summary", { hasText: "All figures" }).click();

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:analysis [R.7] [W5b] [W5d] [X.4] what was read stands with its count, a person corrects it and the figures follow", async ({ page }) => {
  test.setTimeout(360_000);
  await connected(page);
  const siteId = approved("studio.example");
  await page.goto(`/sites/${siteId}/ai`);
  await expect(page.getByRole("heading", { name: "There is nothing to read yet" })).toBeVisible();
  const site = await measured();
  await page.goto(`/sites/${site}/ai`);
  // The conclusion stands before everything else, and what explains it is closed.
  await expect(page.getByTestId("assistants")).toBeVisible();
  await open(page, NUMBERS);
  await expect(page.getByTestId("read")).toContainText(/\d+ of \d+ read/);
  await expect(page.getByTestId("read")).toContainText("Read by anthropic/claude-sonnet-5.6, instructions 2.");
  await expect(page.getByTestId("read")).toContainText("This is a single measurement.");
  const shot = async (state: string) => {
    expect(await wcagViolations(page), state).toEqual([]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/analysis-${state}.png`, fullPage: true });
  };
  await allFigures(page);
  await expect(figure(page, "Firm described")).toContainText(/\d+ of \d+/);
  await expect(figure(page, "Firm in buying answers")).toContainText(/\d+ of \d+/);
  await shot("read");
  await view(page, "Whom they cite");
  await expect(page.getByTestId("domains")).toContainText("poradnik.example");

  // A price the register does not bear out: a person says that it is right after all, by keyboard, for every answer at once.
  const said = `/sites/${site}/ai/said?verdict=all`;
  await page.goto(said);
  const sheet = page.getByRole("dialog");
  const claim = page.getByTestId("claims").getByRole("row").filter({ hasText: "199 zł" });
  await expect(claim).toContainText("Out of date");
  await expect(claim).toContainText("250 zł");
  await claim.getByRole("link", { name: "Settle: Przegląd ekspresu: 199 zł" }).press("Enter");
  await expect(sheet).toContainText("Proposed by the app");
  await expect(sheet).toContainText("In the register: Przegląd ekspresu: 250 zł");
  await shot("claim");
  await choose(sheet.getByRole("combobox", { name: "Change verdict: 199 zł" }), "Correct");
  await expect(sheet).toContainText("Decided by");
  await expect(sheet.locator("[data-row]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  const judged = claim.getByRole("link", { name: "Change verdict: Przegląd ekspresu: 199 zł" });
  await expect(judged).toBeFocused();
  await view(page, "Whom they recommend");
  await allFigures(page);
  await expect(figure(page, "Correct facts")).toContainText("of these confirmed by a person");
  await page.goto(said);
  await judged.press("Enter");
  await sheet.getByRole("button", { name: "Undo the decision: 199 zł" }).press("Enter");
  await expect(sheet).toContainText("Proposed by the app");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  // What the conclusion is counted from opens over this page and closes to the same tab.
  await open(page, NUMBERS);
  await page.locator("#read-figure-facts_correct").press("Enter");
  await expect(sheet.getByTestId("figure-rows")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/ai/said\\?verdict=all$`));

  // A field of the table opens what was read in each of its answers, and gives the focus back.
  await view(page, "Whom they recommend");
  const cell = page.getByRole("link", { name: /^P02, ChatGPT: 3 of 3/ });
  await cell.focus();
  await page.keyboard.press("Enter");
  await expect(sheet.getByText("Speaks of your firm")).toHaveCount(3);
  await sheet.locator("summary").filter({ hasText: "answer 1," }).press("Enter");
  await expect(sheet.getByRole("link", { name: "The whole answer and its sources" })).toHaveAttribute("href", /\/ai\/answers\?answer=/);
  await expect(sheet.getByText(/Place 1 of 2\./).first()).toBeVisible();
  await sheet.getByRole("button", { name: "This is another firm: ChatGPT, answer 1" }).click();
  await expect(sheet.getByText("A person confirmed that this is another firm.")).toBeVisible();
  await expect(sheet.getByText("Speaks of your firm")).toHaveCount(2);
  await shot("sheet");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("link", { name: /^P02, ChatGPT: 2 of 3/ })).toBeFocused();

  // A list of others changes every stored answer at once.
  await view(page, "What they say about the firm");
  await open(page, "Where the name appears");
  await expect(page.getByTestId("names").getByRole("listitem").first()).toContainText(/Serwis(?:ie)? Kowalski/);
  await page.getByLabel("Full name of the other firm").fill("Serwis Kowalski");
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page.getByText("This is your own name or website. Only others belong on this list.")).toBeVisible();
  await page.getByLabel("Full name of the other firm").fill("Polecam Serwis Kowalski");
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page.getByTestId("lookalikes")).toContainText("Polecam Serwis Kowalski");
  await expect(page.getByTestId("names")).toContainText("Left out: it is on the list");
  await shot("names");
  await page.getByRole("button", { name: "Remove from the list: Polecam Serwis Kowalski" }).click();
  await expect(page.getByTestId("lookalikes")).toBeHidden();

  // The kind of a source is corrected in place.
  await view(page, "Whom they cite");
  await page.getByRole("link", { name: /Kind of source: poradnik\.example$/ }).press("Enter");
  await choose(sheet.getByRole("combobox", { name: "Kind of source: poradnik.example" }), "Forum");
  await expect(sheet.getByRole("combobox", { name: "Kind of source: poradnik.example" })).toContainText("Forum");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  // The address drops the sheet a moment after it closes, and a reload before that would open it again.
  await expect(page).not.toHaveURL(/host=/);
  await page.reload();
  await expect(page.getByRole("link", { name: "Forum. Kind of source: poradnik.example" })).toBeVisible();

  await open(page, NUMBERS);
  await page.getByRole("button", { name: "Read again" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Estimated cost of the language model: about $");
  await dialog.getByRole("button", { name: "Read again" }).click();
  await expect(toast(page, "The reading has started")).toBeVisible();
  await ended(site);
  // The same reading stands in the list of answers.
  await page.goto(`/sites/${site}/ai/answers?platform=chatgpt`);
  await page.getByRole("link", { name: /^P02 .*, ChatGPT/ }).first().click();
  await expect(page.getByRole("dialog").getByText("What it says about the firm and prices")).toBeVisible();
});

test("what the assistants say passes axe and never scrolls sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(420_000);
  const first = await newUserPage(browser);
  await connected(first);
  const siteId = await measured();
  const question = sql(`select q.id from question q join question_set s on s.id = q.question_set_id where s.site_id = '${siteId}' and q.position = 2`);
  const PAGES = { screen: `/sites/${siteId}/ai`, figures: `/sites/${siteId}/ai?open=figures`, names: `/sites/${siteId}/ai/said?names=1`, cited: `/sites/${siteId}/ai/cited`, sheet: `/sites/${siteId}/ai?question=${question}&platform=chatgpt` };
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("analysisscreens"));
      for (const [state, path] of Object.entries(PAGES))
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          await expect(state === "sheet" ? page.getByRole("dialog") : page.getByTestId(state === "screen" ? "totals" : state === "cited" ? "domains" : state).filter({ visible: true })).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/analysis-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: state !== "sheet" });
        }
      await page.context().close();
    }
});

test("[L.2] after a change of the model point zero is read again on request, and both readings stand side by side without a difference", async ({ page, browser }) => {
  test.setTimeout(420_000);
  await connected(page);
  const siteId = await measured();
  sql(`update run set kind = 'point_zero' where site_id = '${siteId}' and kind = 'trial'`);
  await page.goto(`/sites/${siteId}/ai`);
  await expect(page.getByTestId("conclusion")).toBeVisible();
  await expect(page.getByTestId("zero-waits")).toBeHidden();
  // The same model could not read half of them: that blocks nothing, and what is missing can be read.
  sql(`update answer_reading set problem = 'content_blocked', treatment = null where id in (select id from answer_reading where site_id = '${siteId}' order by id limit (select count(*) / 2 from answer_reading where site_id = '${siteId}'))`);
  await page.reload();
  await expect(page.getByTestId("zero-waits")).toBeVisible();
  await open(page, NUMBERS);
  await expect(page.getByTestId("zero-why")).toContainText(/\d+ of \d+ answers of point zero have no reading by the current model/);
  for (const name of ["Read again", "Read point zero again"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  chooseModel("example/reader-small", "example/reader-small");
  await page.reload();
  await expect(page.getByTestId("zero-waits")).toBeVisible();
  await expect(page.getByTestId("zero-why")).toContainText(/The current ones have read 0 of \d+ answers of point zero/);
  await expect(page.getByRole("button", { name: "Read again", exact: true })).toBeHidden();
  // Each of the three pages says so.
  for (const part of ["said", "cited"]) {
    await page.goto(`/sites/${siteId}/ai/${part}`);
    await expect(page.getByTestId("zero-waits")).toBeVisible();
    await expect(page.getByRole("button", { name: "Read point zero again" })).toBeVisible();
  }
  await page.goto(`/sites/${siteId}/ai`);
  await expect(page.getByTestId("zero-waits")).toBeVisible();
  expect(await wcagViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "Read point zero again" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("against the facts of that day");
  await expect(dialog).toContainText("Estimated cost of the language model: about $");
  await dialog.getByRole("button", { name: "Read point zero again" }).press("Enter");
  await expect(toast(page, "The reading has started")).toBeVisible();
  await ended(siteId);

  await page.goto(`/sites/${siteId}?figure=site_score`);
  await expect(page.getByRole("dialog").getByTestId("read-with")).toHaveText("Counted after a new reading: example/reader-small, instructions 2.");
  for (const locale of ["en-GB", "pl-PL"]) {
    const other = await newUserPage(browser, { locale, colorScheme: locale === "pl-PL" ? "dark" : "light", reducedMotion: "reduce" });
    await signIn(other, createMember("zeroversions"));
    for (const width of [320, 390, 1440]) {
      await other.setViewportSize({ width, height: 900 });
      await other.goto(`/sites/${siteId}/ai`);
      await other.getByTestId("read").locator("summary").first().click();
      const table = other.getByTestId("zero-versions");
      await expect(table.getByRole("columnheader")).toHaveCount(3);
      await expect(table.getByRole("columnheader").nth(1)).toContainText("anthropic/claude-sonnet-5.6");
      await expect(table.getByRole("columnheader").nth(2)).toContainText("example/reader-small");
      await expect(table.locator("tbody")).not.toContainText(/[↑↓▲▼]|[+−-]\d/);
      expect(await other.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width} px`).toBe(0);
      if (width !== 320) expect(await wcagViolations(other), `${locale}, ${width} px`).toEqual([]);
      if (process.env.SHOTS) await other.screenshot({ path: `${process.env.SHOTS}/zero-${width}-${locale}.png`, fullPage: true });
    }
    await other.context().close();
  }
});
