import type { Page } from "@playwright/test";
import { createMember, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";
import { anew, approved, connected, ended, forget, studied } from "./invented";

const HOST = "ogrody.example";
/** A firm whose price in the data differs from its page, with one competitor that answers name and one that asks to be left alone. */
function firm() {
  const siteId = approved(HOST);
  studied(siteId, ["/", "/oferta/projekt", "/oferta/nasadzenia"]);
  sql(`update site set business_type = 'local_service', services = '{Projekt ogrodu,Nasadzenia}' where id = '${siteId}';
    insert into firm (site_id, name, host, reason) values ('${siteId}', 'Zieleń', 'zielen.example', 'seen'), ('${siteId}', 'Trzeci', 'trzeci.example', 'seen');
    insert into fact (site_id, type, subject, value, source, reference, source_date) values ('${siteId}', 'price', 'Projekt ogrodu', '1 500 zł brutto', 'owner', 'rozmowa', '2026-12-01');`);
  return siteId;
}
const stage = (page: Page, name: "understanding" | "citation") => page.getByTestId(`${name}-stage`);

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:content [W6.G] [R.6] [W7.2] a trial says whether the content can be cited, with the sentences behind it", async ({ page }) => {
  test.setTimeout(420_000);
  await connected(page);
  const siteId = firm();
  measure(HOST, "trial");
  await ended(siteId);
  await page.goto(`/sites/${siteId}`);

  const understanding = stage(page, "understanding");
  await expect(page.getByTestId("understanding-verdict")).toHaveText("Partial");
  await expect(page.getByTestId("understanding-not-checked")).toContainText("Whether the Tab key stops inside a closed menu.");
  await expect(understanding.getByRole("group", { name: "Broken addresses" })).toContainText("1");
  await expect(understanding.getByRole("group", { name: "Pages without links" })).toContainText("1");
  const picture = understanding.getByRole("img", { name: "Home page (/), phone" });
  await picture.scrollIntoViewIfNeeded();
  await expect.poll(() => picture.evaluate((one: HTMLImageElement) => one.naturalWidth)).toBeGreaterThan(0);

  // By keyboard: the price that differs shows both values and gives the focus back.
  const check = understanding.getByRole("link", { name: "One price in the data, another on the page" });
  await check.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/1,800.* \/ 1,500/)).toBeVisible();
  await expect(sheet.getByText("Projekt ogrodu kosztuje 1 500 zł brutto.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(check).toBeFocused();

  // A card shows the sentences of the page and never the one the model made up. A person changes points and takes them back.
  const row = understanding.getByRole("row", { name: /^\/oferta\/projekt / });
  const points = await row.getByRole("cell").nth(1).innerText();
  await row.getByRole("link", { name: "/oferta/projekt" }).click();
  await expect(sheet.getByTestId("criteria")).toContainText("Nie projektujemy ogrodów mniejszych niż 50 m2.");
  await expect(sheet).not.toContainText("Tego zdania nie ma");
  await sheet.getByRole("combobox", { name: "Change the points: What sets the firm apart" }).click();
  await page.getByRole("option", { name: "2 of 2" }).click();
  await expect(sheet.getByText("Points given by a member of the team.")).toBeVisible();
  await sheet.getByRole("button", { name: "Undo the change: What sets the firm apart" }).click();
  await expect(sheet.getByText("Points given by a member of the team.")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  expect(await row.getByRole("cell").nth(1).innerText()).toBe(points);

  const citation = stage(page, "citation");
  await expect(citation.getByTestId("questions-answered")).toBeVisible();
});

test("the last two stages pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(600_000);
  const first = await newUserPage(browser);
  await connected(first);
  const siteId = firm();
  measure(HOST, "trial");
  await ended(siteId);
  // The invented answers cite nobody here: a page of a competitor is stored as if one had, so that the comparison is shown.
  sql(`insert into site_probe (id, site_id, run_id, kind, address, firm_id, status_code, facts, at)
    select gen_random_uuid(), p.site_id, p.run_id, 'firm_content', 'https://zielen.example/', f.id, 200, p.facts, now() from site_probe p join firm f on f.site_id = p.site_id and f.host = 'zielen.example'
    where p.site_id = '${siteId}' and p.kind = 'content' and p.address = '/oferta/projekt' on conflict do nothing`);
  const PAGES = { stages: "", all: "?all=understanding", questions: "?all=questions", check: "?check=price_in_data", card: `?page=${encodeURIComponent("/oferta/projekt")}` };
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("contentscreens"));
      for (const [state, query] of Object.entries(PAGES))
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${siteId}${query}`);
          await expect(state === "check" || state === "card" ? page.getByRole("dialog") : page.getByTestId("citation-verdict")).toBeVisible();
          if (state === "stages") await expect(page.getByRole("table", { name: /^(Beside the cited competitors|Porównanie z cytowanymi konkurentami)/ })).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/content-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: !["check", "card"].includes(state) });
        }
      await page.context().close();
    }
});
