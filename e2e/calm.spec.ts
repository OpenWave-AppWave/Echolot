import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, expect, isShort, menu, newUserPage, primaries, signIn, sql, test, unfoldAll, wcagViolations } from "./fixtures";
import { furnished } from "./measured";

// Everything here is put in the database, so that it runs beside the other specs.
const newPrefix = () => `e2e-calm-${randomBytes(4).toString("hex")}`;
const remove = (prefix: string) => sql(`delete from site where host like '${prefix}%'`);

/** Every page that says one thing first: its address, what shows that it is drawn, and the words and height it may take. Rows are no words. */
const LIST = { words: 350, height: 1800 };
const PAGES: [name: string, path: string, shown: string, most: typeof LIST | null][] = [
  ["ai", "/ai", "assistants", LIST],
  ["ai-said", "/ai/said", "fact-bar", LIST],
  ["ai-cited", "/ai/cited", "top-sources", LIST],
  ["ai-answers", "/ai/answers", "platforms", LIST],
  ["google", "/google", "positions", LIST],
  ["google-maps", "/google?surface=maps", "conclusion", LIST],
  ["round", "/round", "round-chart", LIST],
  ["changes", "/changes", "changes-by-day", LIST],
  ["task", "/tasks/:task", "task", { words: 300, height: 1200 }],
  ["questions", "/questions", "question-map", LIST],
  ["questions-set", "/questions?part=set", "approved", LIST],
  ["questions-bank", "/questions?part=bank", "bank", LIST],
  ["questions-articles", "/questions/articles", "articles", LIST],
  ["traffic-google", "/traffic?part=google", "traffic-search", LIST],
  ["traffic-analytics", "/traffic?part=analytics", "traffic-analytics", LIST],
  ["traffic-bing", "/traffic?part=bing", "traffic-bing", LIST],
  ["traffic-bots", "/traffic?part=bots", "traffic-bots", LIST],
  ["facts", "/facts", "conclusion", LIST],
  ["connect", "/connect", "source-gsc", { words: 600, height: 1800 }],
  ["cost", "/cost", "costs", LIST],
  ["data", "/data", "sources-said", LIST],
  ["guides", "/guides", "guides-site", LIST],
  ["report", "/runs/:run", "report-first", null],
  ["sites", "sites", "conclusion", null],
];
/** Rows of tables and lists are data to look through. */
const ROWS = 'tr, main li, [role="row"]';
/** The map of the data leads its page itself, and the task and the report begin with their own name. */
const WITHOUT_CONCLUSION = ["data", "task", "report"];

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
}

for (const [locale, colorScheme] of [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const)
  test(`[U.10] [U.12] every page says one thing first, keeps to its words, passes axe and never scrolls sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(480_000);
    const prefix = newPrefix();
    try {
      const member = createMember("calm");
      const { siteId, runId, taskId } = furnished(`${prefix}.example`);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, member, { path: `/sites/${siteId}` });
      for (const [name, path, shown, most] of PAGES)
        for (const width of [320, 390, 1440]) {
          const at = `${name}-${width}-${locale}-${colorScheme}`;
          await page.setViewportSize({ width, height: 900 });
          // No account of Google stands behind the two sources, and a look at them would say so.
          if (["connect", "data", "guides"].includes(name)) sql(`update site_source set state = 'connected', last_error_code = null where site_id = '${siteId}' and kind in ('gsc', 'ga4')`);
          await page.goto(path === "sites" ? "/sites" : `/sites/${siteId}${path.replace(":task", taskId).replace(":run", runId)}`);
          // What is streamed in stands hidden in the page first.
          await expect.soft(page.getByTestId(shown).filter({ visible: true }).first(), at).toBeVisible();
          expect.soft(await sideways(page), at).toBe(0);
          if (width === 320) continue;
          // The lines of the map are drawn once the browser has measured its rows.
          if (name === "data") await expect.soft(page.locator("main svg path[data-kind]"), at).not.toHaveCount(0);
          await shot(page, at);
          const main = page.getByRole("main");
          const conclusion = main.getByTestId("conclusion");
          if (!WITHOUT_CONCLUSION.includes(name)) {
            await expect.soft(conclusion, at).toHaveCount(1);
            await expect.soft(conclusion, at).toBeInViewport({ ratio: 1 });
            // No notice, button or field stands before it.
            const before = await main.evaluate((all) => {
              const first = all.querySelector('[data-testid="conclusion"]');
              return first ? [...all.querySelectorAll("[role=alert], button, input, select")].filter((one) => one.checkVisibility() && !one.closest("header") && one.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).map((one) => one.textContent) : [];
            });
            expect.soft(before, `${at}, before the conclusion`).toEqual([]);
          }
          if (name !== "report") expect.soft(await main.locator("[role=group]:not([tabindex])").filter({ visible: true }).count(), `${at}, large figures`).toBeLessThanOrEqual(3);
          expect.soft((await primaries(page)).length, at).toBeLessThanOrEqual(1);
          if (most && width === 1440) await test.step(at, () => isShort(page, most, ROWS)).catch((error: Error) => expect.soft(error.message, at).toBe(""));
          expect.soft(await wcagViolations(page), at).toEqual([]);
          await unfoldAll(page);
          expect.soft(await sideways(page), `${at}, opened`).toBe(0);
          expect.soft(await wcagViolations(page), `${at}, opened`).toEqual([]);
        }
    } finally {
      remove(prefix);
    }
  });

test("[U.11] by keyboard through the parts and the closed blocks of the calm pages, and back from each sheet to where it was opened", async ({ browser }) => {
  test.setTimeout(180_000);
  const prefix = newPrefix();
  try {
    const member = createMember("calmkeys");
    const { siteId } = furnished(`${prefix}.example`);
    const page = await newUserPage(browser, { reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    await signIn(page, member, { path: `/sites/${siteId}` });
    const main = page.getByRole("main");
    for (const [path, tabs] of [["/questions", 4], ["/traffic", 5], ["/google", 3]] as const) {
      await page.goto(`/sites/${siteId}${path}`);
      const parts = main.locator("nav").filter({ has: page.locator('a[href*="part="], a[href*="surface="]') }).first().getByRole("link");
      await expect(parts, path).toHaveCount(tabs);
      for (let i = 0; i < tabs; i++) {
        await parts.nth(i).press("Enter");
        await expect(parts.nth(i), `${path}, part ${i + 1}`).toHaveAttribute("aria-current", "page");
        await expect(main.getByTestId("conclusion").filter({ visible: true }), path).toHaveCount(1);
      }
    }
    for (const path of ["/ai", "/ai/said", "/ai/cited", "/google", "/traffic", "/questions", "/facts"]) {
      await page.goto(`/sites/${siteId}${path}`);
      // What is streamed in stands hidden in the page first.
      await expect(main.getByTestId("conclusion").filter({ visible: true }), path).toHaveCount(1);
      // The block with where the numbers come from opens with a key, and each number in it leads to its sheet and back.
      const closed = main.locator("details:not([open]) > summary").filter({ visible: true });
      for (let left = await closed.count(); left > 0; left = await closed.count()) {
        await closed.first().press("Enter");
        await expect(closed, path).not.toHaveCount(left);
      }
      const number = main.locator('a[id^="read-figure-"]').filter({ visible: true }).first();
      await expect(number, path).toBeVisible();
      const id = await number.getAttribute("id");
      await number.press("Enter");
      const sheet = page.getByRole("dialog");
      await expect(sheet, path).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet, path).toBeHidden();
      await expect(page.locator(`#${id}`), path).toBeFocused();
    }
    await expect(menu(page)).toBeVisible();
  } finally {
    remove(prefix);
  }
});
