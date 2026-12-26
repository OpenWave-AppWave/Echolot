import type { Page } from "@playwright/test";
import { createMember, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";
import { anew, approved, connected, ended, forget, studied } from "./invented";

const stage = (page: Page) => page.getByTestId("access-stage");
const NAME = "Can bots read the website?";

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:access [W2.7] [W2.6] [S.8] a trial says whether bots can read the website, with the evidence, and coming in shows what changed since", async ({ page }) => {
  test.setTimeout(300_000);
  await connected(page);
  const siteId = approved("wpis.example");
  studied(siteId, ["/", "/oferta/masaz"], "wordpress");
  measure("wpis.example", "trial");
  await ended(siteId);
  await page.goto(`/sites/${siteId}?stage=3`);
  await expect(stage(page).getByRole("heading", { name: NAME })).toBeVisible();
  await expect(page.getByTestId("verdict")).toHaveText("Gap");
  await expect(stage(page)).toContainText("The main obstacle: “Hidden from search results (noindex)”.");

  await expect(page.getByTestId("gate")).toContainText("Every studied page opens");
  await expect(page.getByTestId("gate")).toContainText("no data");

  // By keyboard: a check opens with what was seen and where from, leads to a page, and gives the focus back.
  const check = stage(page).getByRole("table", { name: "Checks" }).getByRole("link", { name: "Hidden from search results (noindex)" });
  await check.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Our own probe")).toBeVisible();
  await expect(sheet.getByText("https://wpis.example/", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(check).toBeFocused();
  await check.click();
  await sheet.getByRole("link", { name: "/oferta/masaz" }).click();
  await expect(sheet.getByRole("heading", { name: "/oferta/masaz" })).toBeVisible();
  await expect(sheet.getByText("robots: noindex, nofollow")).toBeVisible();
  await expect(sheet.getByText("150 PLN")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // A borrowed name proves nothing, and the list of what was not checked says so.
  await expect(stage(page).getByRole("row", { name: /^GPTBot/ })).toContainText("no block seen");
  await stage(page).getByText(/^Show the list: \d+$/).click();
  await expect(page.getByTestId("not-checked")).toBeVisible();
  await expect(page.getByTestId("not-checked")).toContainText("Visits by real bots. The logs of the server are needed.");

  // The website said something else ten minutes ago: coming in finds it.
  sql(`update site_probe set at = at - interval '10 minutes', facts = case when address = '/' and kind = 'page' and agent = 'browser' then jsonb_set(facts, '{page,title}', '"Dawny tytuł"') else facts end where site_id = '${siteId}'; update run set created_at = created_at - interval '10 minutes' where site_id = '${siteId}'`);
  await page.goto(`/sites/${siteId}?stage=3`);
  const changes = page.getByRole("list", { name: "Changes on the website" });
  await expect(changes).toContainText("The title changed: /", { timeout: 30_000 });
  await expect(changes).toContainText("Dawny tytuł");
  // The measurement stays on the screen: a look is no measurement.
  await expect(page.getByTestId("verdict")).toHaveText("Gap");
  expect(sql(`select count(*) from run where site_id = '${siteId}' and kind = 'drift'`)).toBe("1");
  await page.reload();
  await expect(changes).toBeVisible();
  await page.goto(`/sites/${siteId}/data`);
  await expect(page.getByRole("list", { name: "In the background now" })).toContainText("Website checked, 1 change");
  expect(sql(`select count(*) from run where site_id = '${siteId}' and kind = 'drift'`)).toBe("1");
});

test("whether bots can read passes axe and never scrolls sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(480_000);
  const first = await newUserPage(browser);
  await connected(first);
  const [empty, clean, siteId] = [approved("studio.example"), approved("wzor.example"), approved("wpis.example")];
  studied(clean, ["/", "/oferta/stoly"]);
  studied(siteId, ["/", "/oferta/masaz"], "wordpress");
  for (const host of ["wzor.example", "wpis.example"]) measure(host, "trial");
  await Promise.all([clean, siteId].map((id) => ended(id)));
  const PAGES = { empty: `/sites/${empty}?stage=3`, clean: `/sites/${clean}?all=1`, gap: `/sites/${siteId}?stage=3`, check: `/sites/${siteId}?check=noindex`, page: `/sites/${siteId}?page=%2Foferta%2Fmasaz` };
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("auditscreens"));
      for (const [state, path] of Object.entries(PAGES))
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          await expect(state === "empty" ? page.getByRole("heading", { name: /^(No result yet|Nie ma jeszcze wyniku)$/ }) : state === "clean" || state === "gap" ? page.getByTestId("verdict") : page.getByRole("dialog")).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/access-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: state !== "check" && state !== "page" });
        }
      await page.context().close();
    }
});
