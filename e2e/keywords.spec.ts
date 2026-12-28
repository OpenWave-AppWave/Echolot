import type { Page } from "@playwright/test";
import { createMember, expect, isShort, menu, newUserPage, primaries, signIn, sql, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { anew, connected, createAuditedSite, ended, forget } from "./invented";

test.beforeEach(anew);
test.afterAll(forget);

const HOST = "kowalski.example";

/** Every width and theme: nothing stands sideways, and axe finds nothing. */
async function inEveryLook(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const at = `${name} at ${width} px, ${colorScheme}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
      expect(await wcagViolations(page), at).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/topics-${name}-${width}-${colorScheme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

test("@screen:topics [H.1] [H.2] [H.3] [H.4] [D.8] a list is made when somebody asks, and a group becomes a task or is skipped, by keyboard", async ({ page: admin, browser }) => {
  test.setTimeout(300_000);
  await connected(admin);
  const { siteId } = createAuditedSite(HOST);
  sql(`update site set business_type = 'local_service', services = '{Naprawa ekspresów}' where id = '${siteId}'`);
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(page, createMember("topics", "member"), { path: `/sites/${siteId}` });
  await menu(page).getByRole("link", { name: "Nowe tematy", exact: true }).click();
  const main = page.getByRole("main");
  const conclusion = main.getByTestId("conclusion");

  // Nothing is bought until somebody asks for it, and the price stands beside the button.
  await expect(conclusion).toHaveText("Nie ma jeszcze listy nowych tematów");
  await expect(main).toContainText(/0,97\sUSD/);
  expect(await primaries(page)).toEqual(["Znajdź nowe tematy"]);
  await inEveryLook(page, "empty-pl");
  await main.getByRole("button", { name: "Znajdź nowe tematy" }).press("Enter");
  await expect(main.getByRole("button", { name: "Znajdź nowe tematy" })).toBeHidden();
  await ended(siteId);

  const groups = main.getByTestId("groups");
  await expect(groups.getByRole("link", { name: "jak wyczyścić ekspres do kawy", exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(conclusion).toHaveText(/^\d+ tema\S+ czeka\S* na decyzję$/);
  await expect(groups).toContainText("poza pierwszą dwudziestką");
  await isShort(page, { words: 250, height: 1500 }, '[data-testid="groups"] li, details');
  await inEveryLook(page, "list-pl");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A need that no page of ours answers: the reason, the figures with their country, and one button.
  await groups.getByRole("link", { name: "jak wyczyścić ekspres do kawy", exact: true }).press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByTestId("group-decision")).toContainText("Napisz artykuł");
  await expect(sheet).toContainText("Szacunek dla kraju: Polska.");
  await expect(sheet.getByRole("table").last()).toContainText("odkamienianie ekspresu");
  await inEveryLook(page, "group-pl");
  await page.setViewportSize({ width: 1440, height: 900 });
  await sheet.getByRole("button", { name: "Dodaj do zadań" }).press("Enter");
  await expect(toast(page, "Dodane do zadań")).toBeVisible();
  await sheet.getByRole("link", { name: "Otwórz zadanie" }).press("Enter");
  await expect(main.getByRole("heading", { name: "Odpowiedz na pytanie klientów" })).toBeVisible();
  await expect(main).toContainText("a Google nie pokazuje na to żadnej podstrony tej strony");
  await inEveryLook(page, "task-pl");

  // The same task stands in the one queue, and its question in the bank.
  expect(sql(`select t.matter || ' ' || q.scope from task t join topic q on q.id = t.topic_id where t.site_id = '${siteId}' and t.reasons @> '[{"code":"phrase_group_article"}]'`)).toMatch(/^answer_question /);
  await page.goto(`/sites/${siteId}/topics?show=chosen`);
  await expect(groups.getByRole("link", { name: "jak wyczyścić ekspres do kawy", exact: true })).toBeVisible();

  // One that is not for this firm leaves the list, with a reason, and comes back when somebody wants it.
  await page.goto(`/sites/${siteId}/topics`);
  await groups.getByRole("link", { name: "naprawa ekspresu ciśnieniowego", exact: true }).press("Enter");
  await expect(sheet.getByTestId("group-decision")).toContainText("Załóż podstronę oferty");
  await sheet.locator("summary").filter({ hasText: "Pomiń ten temat" }).press("Enter");
  await sheet.getByRole("button", { name: "Pomiń", exact: true }).press("Enter");
  await expect(sheet.getByTestId("group-decision")).toContainText("Pominięty: nie robimy tego.");
  await inEveryLook(page, "skipped-pl");
  await sheet.getByRole("button", { name: "Przywróć" }).press("Enter");
  await expect(sheet.getByRole("button", { name: "Dodaj do zadań" })).toBeVisible();

  // One typed topic asks for less, and says so before.
  await page.goto(`/sites/${siteId}/topics`);
  await unfold(page, "Sprawdź jeden temat");
  await main.getByLabel("Temat", { exact: true }).fill("jan@example.com");
  await main.getByRole("button", { name: "Sprawdź temat" }).press("Enter");
  await expect(toast(page, /Wpisz jeden temat/)).toBeVisible();
  await main.getByLabel("Temat", { exact: true }).fill("odkamienianie");
  await main.getByRole("button", { name: "Sprawdź temat" }).press("Enter");
  await expect(main.getByRole("button", { name: "Sprawdź temat" })).toBeHidden();
  await ended(siteId);
  await expect(main.getByTestId("topics-fresh")).toContainText("ostatnio sprawdzony: odkamienianie", { timeout: 20_000 });

  const english = await newUserPage(browser, { locale: "en-GB", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(english, createMember("topicsen", "member"), { path: `/sites/${siteId}/topics` });
  await expect(english.getByTestId("conclusion")).toHaveText(/topics? waits? for a decision$/);
  await unfoldAll(english);
  await inEveryLook(english, "list-en");
});
