import type { Page } from "@playwright/test";
import { createMember, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";
import { anew, approved, connected, ended, forget, studied } from "./invented";

const HOST = "kowalski.example";
const stage = (page: Page, name: "index" | "candidate") => page.getByTestId(`${name}-stage`);
/** A local firm with four services, two competitors and the phone it confirmed. */
function firm() {
  const siteId = approved(HOST);
  studied(siteId, ["/", "/oferta/naprawa"]);
  sql(`update site set business_type = 'local_service', services = '{Naprawa ekspresu,Przegląd ekspresu,Wynajem ekspresu,Serwis młynków}' where id = '${siteId}';
    insert into firm (site_id, name, host, reason) values ('${siteId}', 'Rywal', 'rywal.example', 'seen'), ('${siteId}', 'Trzeci', 'trzeci.example', 'seen');
    insert into fact (site_id, type, value, source, reference, source_date) values ('${siteId}', 'phone', '999 888 777', 'owner', 'rozmowa', '2026-12-01');`);
  return siteId;
}

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:outside [W4b] [W4e] [W4.G] a trial says whether search engines hold the website and whether the firm is a candidate", async ({ page }) => {
  test.setTimeout(420_000);
  await connected(page);
  const siteId = firm();
  measure(HOST, "trial");
  await ended(siteId);
  await page.goto(`/sites/${siteId}?stage=1`);

  // Bing is known only from its own tools, so the first stage is never said to work without them.
  const index = stage(page, "index");
  await expect(index.getByRole("heading", { name: "Do search engines hold today’s website?" })).toBeVisible();
  await expect(page.getByTestId("index-verdict")).toHaveText("Needs access");
  await expect(page.getByTestId("index-not-checked")).toContainText("Bing Webmaster Tools are needed.");

  await page.goto(`/sites/${siteId}?stage=2`);
  const candidate = stage(page, "candidate");
  await expect(page.getByTestId("candidate-verdict")).toHaveText("Partial");
  await expect(candidate.getByRole("group", { name: "Reviews in Google" })).toContainText("counted from 8 other listings");
  await expect(page.getByTestId("first-pictures")).toHaveText("A first picture of the website is stored for 1 of 2 competitors.");

  // What was paid for is shown, as an estimate of the provider.
  await expect(candidate.getByText(/^Nov 2026: \d+$/)).toBeVisible();
  await expect(candidate.getByText(/^good: \d+, neutral: \d+, bad: \d+$/)).toBeVisible();

  // By keyboard: a check opens with what differs and where from, and gives the focus back.
  const check = candidate.getByRole("table", { name: "Checks: Is the firm among those that assistants choose from?" }).getByRole("link", { name: "Different details of the firm" });
  await check.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("999 888 777")).toBeVisible();
  await expect(sheet.getByText("DataForSEO database of listings")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(check).toBeFocused();

  // A phrase opens with who stands there. The kind of a website is corrected once, and the page is judged with it.
  const phrases = candidate.getByRole("table", { name: "Phrases that customers type" });
  await expect(phrases.getByRole("row", { name: /^naprawa ekspresu 1–3/ })).toBeVisible();
  await phrases.getByRole("link", { name: "naprawa ekspresu", exact: true }).click();
  await expect(sheet.getByText("rywal.example, competitor")).toBeVisible();
  await sheet.getByRole("combobox", { name: "Kind of source: inny.example" }).click();
  await page.getByRole("option", { name: "Directory", exact: true }).click();
  await expect(sheet.getByText("inny.example, ranking or directory")).toBeVisible();
  expect(sql("select type || ' ' || typed_by from source_domain where host = 'inny.example'")).toBe("directory member");
  await expect.poll(() => sql(`select count(*) from finding where site_id = '${siteId}' and stage = 2 and code = 'contact_differs'`)).toBe("1");
});

test("the first two stages pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(600_000);
  const first = await newUserPage(browser);
  await connected(first);
  // An account without the part about links.
  await fetch("http://127.0.0.1:3009/control", { method: "POST", body: JSON.stringify({ of: "backlinks", code: { status: 40204, at: "task", cost: 0 } }) });
  const siteId = firm();
  measure(HOST, "trial");
  await ended(siteId);
  const PAGES = { index: "?stage=1", candidate: "?stage=2", all: "?all=candidate", check: "?check=contact_differs", phrase: `?phrase=${encodeURIComponent("naprawa ekspresu")}` };
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("outsidescreens"));
      for (const [state, query] of Object.entries(PAGES))
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${siteId}${query}`);
          await expect(state === "check" || state === "phrase" ? page.getByRole("dialog") : page.getByTestId(state === "index" ? "index-verdict" : "candidate-verdict")).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/outside-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: state !== "check" && state !== "phrase" });
        }
      await page.context().close();
    }
});
