import type { Page } from "@playwright/test";
import { createMember, expect, isShort, menu, newUserPage, primaries, signIn, sql, test, toast, unfoldAll, wcagViolations } from "./fixtures";
import { anew, connected, createAuditedSite, ended, forget } from "./invented";

test.beforeEach(anew);
test.afterAll(forget);

const HOST = "kowalski.example";
/** Reviews, topics and what the fields hold are data to look through. */
const ROWS = '[data-testid="reviews-waiting"] li, [data-testid="listing-fields"] li, [data-testid="listing-topics"] li, details';

/** A firm that serves its city, whose audit found one listing and eight others like it. */
function listed() {
  const { siteId, runId } = createAuditedSite(HOST);
  const own = { id: "1000000000000000001", title: "Serwis Kowalski", host: HOST, phone: "+48123456789", street: "Długa 5", city: "Kraków", category: "Coffee machine repair", categoryId: "coffee_machine_repair", more: [], at: [50.05, 19.93], rating: 4.8, reviews: 120, hasDescription: true, hasHours: true, isClaimed: true };
  const category = { category: own.category, radius: 10, city: "Kraków", isWhole: true, others: 8, reviews: [5, 10, 20, 38, 42, 60, 90, 200], ratings: [4.1, 4.3, 4.5, 4.6, 4.6, 4.7, 4.9, 5] };
  sql(`
    update site set business_type = 'local_service', services = '{Naprawa ekspresów,Wynajem ekspresów}' where id = '${siteId}';
    insert into fact (site_id, type, value, source, reference, source_date) values ('${siteId}', 'phone', '+48 999 888 777', 'owner', 'rozmowa', '2026-12-01'), ('${siteId}', 'address', 'Długa 5, Kraków', 'owner', 'rozmowa', '2026-12-01');
    insert into site_probe (site_id, run_id, kind, address, facts, at) values ('${siteId}', '${runId}', 'listing', 'own', '${JSON.stringify({ isWhole: true, listings: [own] })}', now()), ('${siteId}', '${runId}', 'listing', 'category', '${JSON.stringify(category)}', now());`);
  return siteId;
}
/** Every width and theme: nothing stands sideways, and axe finds nothing. */
async function inEveryLook(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const at = `${name} at ${width} px, ${colorScheme}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
      expect(await wcagViolations(page), at).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/listing-${name}-${width}-${colorScheme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

test("@screen:listing [V.1] [V.2] [V.3] the listing is read when somebody asks, and a reply to a review is corrected and copied by keyboard", async ({ page: admin, browser }) => {
  test.setTimeout(240_000);
  await connected(admin);
  const siteId = listed();
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  await signIn(page, createMember("listing", "member"), { path: `/sites/${siteId}` });
  await menu(page).getByRole("link", { name: "Wizytówka i opinie", exact: true }).click();
  const main = page.getByRole("main");
  const conclusion = main.getByTestId("conclusion");

  // Nothing is bought until somebody asks for it; what the audit saw is there already.
  await expect(conclusion).toHaveText("Nie czytaliśmy jeszcze Twojej wizytówki i opinii.");
  await expect(main.getByTestId("field-phone")).toContainText("+48123456789");
  expect(await primaries(page)).toEqual(["Przeczytaj wizytówkę i opinie"]);
  await inEveryLook(page, "unread-pl");
  await main.getByRole("button", { name: "Przeczytaj wizytówkę i opinie" }).press("Enter");
  await expect(main.getByRole("button", { name: "Przeczytaj wizytówkę i opinie" })).toBeHidden();
  await ended(siteId);

  await expect(conclusion).toHaveText(/^2 złe opinie czekają na\sodpowiedź\.$/, { timeout: 20_000 });
  await expect(main.locator("[role=group]")).toHaveCount(3);
  await expect(main.getByRole("group", { name: "Ocena wizytówki", exact: true })).toContainText("podobne firmy: 4,6");
  const field = main.getByTestId("field-phone");
  await expect(field).toContainText("różni się od faktów");
  await expect(field).toContainText("+48 999 888 777");
  await expect(main.getByTestId("field-services")).toContainText("Wynajem ekspresów");
  await expect(main.getByTestId("listing-topics")).toContainText("czas naprawy");
  expect((await primaries(page)).length).toBeLessThanOrEqual(1);
  await isShort(page, { words: 250, height: 1700 }, ROWS);
  await inEveryLook(page, "read-pl");

  // The review that speaks of an illness: the draft that repeated it is not shown.
  await page.setViewportSize({ width: 1440, height: 900 });
  await main.getByRole("link", { name: /Ekspres po naprawie dalej cieknie/ }).press("Enter");
  const sheet = page.getByRole("dialog");
  const reply = sheet.getByLabel("Odpowiedź do poprawienia");
  await expect(reply).not.toHaveValue(/serc/);
  await reply.press("ControlOrMeta+ArrowDown");
  await reply.pressSequentially(" Pozdrawiamy!");
  await inEveryLook(page, "review-pl");
  await sheet.getByRole("button", { name: "Kopiuj odpowiedź" }).press("Enter");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Dziękujemy za opinię\..* Pozdrawiamy!$/);
  // The notice stands over the sheet, so the first Escape is for it.
  await expect(toast(page, "Skopiowano")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toast(page, "Skopiowano")).toBeHidden();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(main.getByRole("link", { name: /Ekspres po naprawie dalej cieknie/ })).toBeFocused();

  // The figure says what it was counted from.
  await main.getByRole("link", { name: /^Opinie z\sodpowiedzią, / }).press("Enter");
  await expect(sheet.getByTestId("figure-rows").getByRole("row")).toHaveCount(31);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // The rest waits closed: quotes, questions to the owner, the request for a review and the other fields.
  await unfoldAll(page);
  await expect(main.getByLabel("Wiadomość do właściciela")).toHaveValue(/parking/);
  await expect(main.getByLabel("Wiadomość do klienta")).toHaveValue(/writereview\?placeid=/);
  await inEveryLook(page, "open-pl");

  // The same in English, and the task leads here.
  const english = await newUserPage(browser, { locale: "en-GB", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(english, createMember("listingen", "member"), { path: `/sites/${siteId}/listing` });
  await expect(english.getByTestId("conclusion")).toHaveText("2 bad reviews wait for an answer.");
  await inEveryLook(english, "read-en");
  await unfoldAll(english);
  await inEveryLook(english, "open-en");
  expect(sql(`select matter from task where site_id = '${siteId}' and matter = 'review_reply'`)).toBe("review_reply");
});

test("[V.4] a firm that serves no place has no such page", async ({ page }) => {
  const { siteId } = createAuditedSite(HOST);
  await signIn(page, createMember("nolisting", "member"), { path: `/sites/${siteId}` });
  await expect(menu(page).getByRole("link", { name: "Facts", exact: true })).toBeVisible();
  await expect(menu(page).getByRole("link", { name: "Listing and reviews" })).toHaveCount(0);
  await page.goto(`/sites/${siteId}/listing`);
  await expect(page.getByTestId("listing")).toHaveCount(0);
});
