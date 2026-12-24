import type { Page } from "@playwright/test";
import { createMember, expect, measure, newUserPage, signIn, test, wcagViolations } from "./fixtures";
import { anew, connected, ended, firm, forget } from "./invented";

const HOST = "ogrody.example";
const primary = (page: Page) => page.locator('[data-slot="button"][data-variant="default"]:visible');

test.beforeEach(anew);
test.afterAll(forget);

/** A site measured once: a score, a queue of tasks and a map of questions. */
async function measured(page: Page) {
  await connected(page);
  const siteId = firm(HOST);
  measure(HOST, "trial");
  await ended(siteId);
  return siteId;
}

test("@screen:score [E.1] [D.6] [T.3] [M.3] the score, the first task, its page and the map of questions, by keyboard", async ({ page }) => {
  test.setTimeout(420_000);
  const siteId = await measured(page);
  await page.goto(`/sites/${siteId}`);
  const sheet = page.getByRole("dialog");

  const counted = page.getByTestId("score").getByRole("link", { name: /How it is counted/ });
  await counted.focus();
  await page.keyboard.press("Enter");
  await expect(sheet.getByRole("table", { name: "What it is counted from" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(counted).toBeFocused();

  const now = page.getByTestId("do-now").getByRole("listitem");
  expect(await now.count()).toBeGreaterThan(0);
  expect(await now.count()).toBeLessThanOrEqual(3);
  await now.first().getByRole("link").press("Enter");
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
});

test("the score, task and map screens pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(600_000);
  const first = await newUserPage(browser);
  const siteId = await measured(first);
  await first.goto(`/sites/${siteId}`);
  const task = await first.getByTestId("do-now").getByRole("link").first().getAttribute("href");
  const SCREENS = {
    result: [`/sites/${siteId}`, "site-result"],
    counted: [`/sites/${siteId}?figure=site_score`, "figure-rows"],
    task: [task!, "task"],
    map: [`/sites/${siteId}/questions`, "question-map"],
  };
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("scorescreens"));
      for (const [state, [address, shown]] of Object.entries(SCREENS))
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(address);
          await expect(page.getByTestId(shown)).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
        }
      await page.context().close();
    }
});
