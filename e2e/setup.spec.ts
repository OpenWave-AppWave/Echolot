import type { Page } from "@playwright/test";
import { createMember, expect, hydrated, isShort, menu, newUserPage, primaries, signIn, sql, test, unfold, wcagViolations } from "./fixtures";
import { anew, connected, createAuditedSite, forget } from "./invented";

test.beforeEach(anew);
test.afterAll(forget);

const POLISH = { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } } as const;
/** Facts and question texts are what a person came to check: neither their words nor their height count. */
const DATA = 'dl, [data-testid="draft"] li';
/** On the way of a running audit: the map and what happens behind it are drawn from stored rows. */
const DRAWN = '[role=group][aria-label="Skąd są dane"], [aria-label="Teraz w\u00a0tle"]';

/**
 * One step of setting up: its one main button, its words and height, and that it reads on a phone and in both themes.
 * `main`: the main button, none when not said.
 */
async function step(page: Page, state: string, main: string[], data = DATA) {
  expect(await primaries(page), state).toEqual(main);
  const height = await page.locator(data).evaluateAll((all) => all.reduce((sum, one) => sum + one.getBoundingClientRect().height, 0));
  await isShort(page, { words: 250, height: 1200 + height }, data);
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const at = `${state} at ${width} px, ${colorScheme}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
      expect(await wcagViolations(page), at).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/setup-${state}-${width}-pl-PL-${colorScheme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

test("[E.3] [U.10] a new site, by what is written on the screen: the address, the firm, the data, the questions and the running audit", async ({ page: admin, browser }) => {
  test.setTimeout(300_000);
  await connected(admin);
  const page = await newUserPage(browser, POLISH);
  await signIn(page, createMember("setup", "member"), { path: "/sites/new" });
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });

  await expect(main.getByText(/^Krok 1\sz\s4: .*Potem: /)).toBeVisible();
  await step(page, "address", ["Przeczytaj stronę"]);
  await page.getByLabel("Adres strony").fill("kowalski.example");
  await button("Przeczytaj stronę").click();

  // The firm is a list to check; its fields and what was read wait closed.
  await expect(button("Wszystko się zgadza")).toBeVisible({ timeout: 60_000 });
  await expect(main.locator("dl").getByText("Serwis Kowalski", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByLabel("Marka", { exact: true })).toBeHidden();
  await expect(main.locator("summary").filter({ hasText: "Co przeczytaliśmy" })).toBeVisible();
  await step(page, "firm", ["Wszystko się zgadza"]);
  await unfold(page, "Popraw");
  await expect(page.getByLabel("Marka", { exact: true })).toHaveValue("Serwis Kowalski");
  await button("Wszystko się zgadza").click();

  // Only Google is this step.
  await main.getByRole("link", { name: "Dalej: połącz dane" }).click();
  await expect(main.getByTestId("google-card")).toBeVisible();
  await expect(main.getByTestId("panel-settings")).toBeHidden();
  await step(page, "data", ["Pomiń i przejdź do pytań"]);
  await unfold(page, "Inne źródła, można później");
  await unfold(page, "Ustawienia do sprawdzenia ręcznie");
  await expect(main.getByTestId("panel-settings")).toBeVisible();
  await button("Pomiń i przejdź do pytań").click();

  await button("Zbierz pytania").click();
  await expect(main.getByRole("heading", { name: "Wersja 1: do zatwierdzenia" })).toBeVisible({ timeout: 60_000 });
  // A question is its number, its words and two quiet buttons.
  await expect(main.getByTestId("draft").getByRole("textbox")).toHaveCount(0);
  await step(page, "questions", ["Zatwierdź i zacznij audyt zero"]);
  await hydrated(button("Popraw pytanie P01"));
  await button("Popraw pytanie P01").click();
  await expect(page.getByLabel("Pytanie P01", { exact: true })).toBeFocused();

  await button("Zatwierdź i zacznij audyt zero").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zatwierdź i zacznij audyt zero" }).click();
  await expect(page.getByTestId("next-step")).toContainText("Możesz zamknąć kartę.");
  await menu(page).getByRole("link", { name: "Przegląd", exact: true }).click();
  await expect(page.getByTestId("next-step")).toContainText("Trwa audyt zero");
  await expect(main.getByRole("group", { name: "Skąd są dane" })).toBeVisible();
  // Nothing to press while it runs, and one quiet thing to do meanwhile.
  await expect(main.getByRole("link", { name: "Masz chwilę? Połącz Search Console" })).toBeVisible();
  await step(page, "audit-runs", [], DRAWN);
});

test("[U.11] with nothing to do, the next step leads to what is checked", async ({ browser }) => {
  const member = createMember("quiet", "member");
  const { siteId } = createAuditedSite("kowalski.example");
  sql(`delete from task where site_id = '${siteId}'; insert into site_source (site_id, kind, state) values ('${siteId}', 'bing', 'connected')`);
  const page = await newUserPage(browser, POLISH);
  await signIn(page, member, { path: `/sites/${siteId}` });
  const next = page.getByTestId("next-step");
  await expect(next).toContainText("Nie masz teraz zadań");
  await next.getByRole("link", { name: "Zobacz, co sprawdzamy" }).click();
  await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/data$`));
  await expect(page.getByRole("main").getByRole("group", { name: "Skąd są dane" })).toBeVisible();
});
