import type { Page } from "@playwright/test";
import { createMember, expect, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { anew, approved, connected, ended, FAKE, forget } from "./invented";

const HOST = "kowalski.example";
/** A confirmed firm with the phrases its questions were made of. */
function firm() {
  const id = approved(HOST);
  sql(`update site set services = '{naprawa ekspresu}' where id = '${id}';
    insert into phrase (site_id, text, country, language, origin, intent) values ('${id}', 'jak odkamienić ekspres', 'PL', 'pl', 'idea', 'informational'), ('${id}', 'młynek do kawy', 'PL', 'pl', 'suggested', null), ('${id}', 'serwis kowalski opinie', 'PL', 'pl', 'idea', null)`);
  return id;
}
const positions = (page: Page) => page.getByTestId("positions");
const row = (page: Page, text: string) => positions(page).getByRole("row").filter({ has: page.getByRole("rowheader", { name: text }) });

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:positions [G.1] [G.2] phrases are proposed, approved by keyboard, read the same day, added and stopped", async ({ page }) => {
  test.setTimeout(300_000);
  await connected(page);
  const id = firm();
  await page.goto(`/sites/${id}`);
  await page.getByRole("link", { name: "Google", exact: true }).click();
  await expect(positions(page).getByText("No phrase is followed yet")).toBeVisible();
  await positions(page).getByRole("button", { name: "Propose phrases" }).focus();
  await page.keyboard.press("Enter");

  const chooser = page.getByTestId("phrase-chooser");
  await expect(chooser.getByTestId("phrases-offer").getByRole("checkbox")).toHaveCount(4);
  await expect(chooser.getByTestId("phrases-offer")).toContainText("naprawa ekspresu · from the services and the city");
  await expect(chooser.getByTestId("phrases-offer")).toContainText("DataForSEO database");
  await expect(chooser.getByTestId("phrases-advice")).toContainText("jak odkamienić ekspres");
  await expect(chooser).not.toContainText("serwis kowalski opinie");
  await expect(chooser.getByTestId("chosen")).toHaveText("Chosen: 5. You can add at most 200.");
  // One is left out, one is moved, all by keyboard.
  await chooser.getByRole("checkbox", { name: /serwis ekspresów/ }).focus();
  await page.keyboard.press("Space");
  await chooser.getByRole("button", { name: "To advice: młynek do kawy" }).focus();
  await page.keyboard.press("Enter");
  await expect(chooser.getByTestId("phrases-advice").getByRole("checkbox")).toHaveCount(2);
  await expect(chooser.getByTestId("phrases-offer").getByRole("button").and(page.locator(":focus"))).toHaveCount(1);
  await expect(chooser.getByTestId("chosen")).toContainText("Chosen: 4.");
  await chooser.getByRole("button", { name: "Follow the chosen phrases" }).focus();
  await page.keyboard.press("Enter");

  await expect(toast(page, "Saved. The first reading starts in a moment.")).toBeVisible();
  await expect(row(page, "młynek do kawy")).toContainText("Not read yet.");
  await expect.poll(() => sql(`select count(*) from run where site_id = '${id}' and kind = 'positions'`), { timeout: 60_000 }).toBe("1");
  await ended(id);
  await page.reload();
  await expect(page.getByTestId("phrases-read")).toContainText("Read today: 2 of 4.");
  await expect(row(page, "naprawa ekspresu kraków")).toContainText("1–3");
  await expect(row(page, "naprawa ekspresu kraków")).toContainText("Collecting: 1 of 7 days.");
  // Three places were read and the website is in none: that is not "not found".
  await expect(row(page, "młynek do kawy")).toContainText("no reading, the answer ended before place 20. Places read: 3.");
  await expect(row(page, "młynek do kawy")).not.toContainText("21+");

  await page.locator("#read-figure-phrase_position").click();
  await expect(page.getByTestId("figure-rows")).toContainText("place 2");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("figure-rows")).toHaveCount(0);

  await page.getByRole("combobox", { name: "Phrase to add" }).click();
  await page.getByPlaceholder("Search").fill("serwis");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(row(page, "serwis ekspresów")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Phrase to add" })).toBeFocused();
  await page.getByRole("button", { name: "Stop following: serwis ekspresów" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop following" }).click();
  await expect(row(page, "serwis ekspresów")).toHaveCount(0);

  sql(`insert into run (site_id, kind, status) values ('${id}', 'point_zero', 'done')`);
  await page.reload();
  await expect(row(page, "młynek do kawy")).toContainText("point zero list");
  await expect(positions(page).getByRole("button", { name: /^Stop following/ })).toHaveCount(0);
});

test("[G.1] without the database of rankings the other sources are proposed, and the screen says so", async ({ page }) => {
  test.setTimeout(120_000);
  await connected(page);
  const id = firm();
  await fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify({ code: { status: 40501, at: "task" }, of: "ranked_keywords" }) });
  await page.goto(`/sites/${id}/google`);
  await page.getByRole("button", { name: "Propose phrases" }).click();
  await expect(page.getByTestId("phrase-chooser")).toContainText("The DataForSEO database did not answer");
  await expect(page.getByRole("checkbox")).toHaveCount(4);
});

test("every state reads well in both languages and themes, on a phone and a large screen", async ({ browser }) => {
  test.setTimeout(300_000);
  const states = { empty: "", choose: "", table: "", figure: "" } as Record<string, string>;
  const empty = firm();
  Object.assign(states, { empty: `/sites/${empty}/google`, choose: `/sites/${empty}/google?choose=partial` });
  const full = approved("wzor.example");
  sql(`with p as (insert into phrase (site_id, text, country, language, origin, service) select '${full}', t, 'PL', 'pl', o, 'naprawa' from (values ('naprawa ekspresu ciśnieniowego do kawy kraków', 'made'), ('młynek do kawy', 'search_console'), ('serwis ekspresów', 'ranked'), ('dostawa kawy', 'idea')) v (t, o) returning id, text),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by) select id, '${full}', case when text like 'm%' then 'advice' else 'offer' end, 'Kraków', 9000002, text not like 's%', false, (select id from "user" limit 1) from p returning id, phrase_id)
    insert into position_reading (followed_id, site_id, surface, day, rank, url, in_pack, problem, depth)
      select f.id, '${full}', 'google', (now() at time zone 'Europe/Warsaw')::date - d, case when p.text like 'n%' then 4 end, case when p.text like 'n%' then 'https://wzor.example/oferta/naprawa-ekspresow-cisnieniowych-w-krakowie' end, case when p.text like 'm%' and d = 0 then null else p.text like 'n%' end, case when p.text like 'm%' and d = 0 then 'cut_short' end, case when p.text like 'm%' and d = 0 then 7 else 20 end
      from f join p on p.id = f.phrase_id cross join generate_series(0, 4) d where p.text not like 'd%';
    insert into run (site_id, kind, status) values ('${full}', 'point_zero', 'done')`);
  Object.assign(states, { table: `/sites/${full}/google`, figure: `/sites/${full}/google?figure=phrase_position` });
  for (const locale of ["en", "pl"] as const)
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale: locale === "en" ? "en-GB" : "pl-PL", colorScheme });
      // The language is kept with the member.
      await signIn(page, createMember("positions"));
      for (const [state, path] of Object.entries(states))
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          await expect(page.locator("html")).toHaveAttribute("lang", locale);
          await expect(page.getByTestId(state === "choose" ? "phrase-chooser" : "positions")).toBeVisible();
          if (state === "figure") await expect(page.getByTestId("figure-rows")).toBeVisible();
          const at = `${state} ${width} ${locale} ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBeLessThanOrEqual(0);
          expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        }
      await page.context().close();
    }
});
