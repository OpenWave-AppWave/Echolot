import type { Page } from "@playwright/test";
import { createMember, expect, isShort, menu, newUserPage, primaries, signIn, sql, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { anew, connected, createAuditedSite, ended, FAKE, forget } from "./invented";

test.beforeEach(anew);
test.afterAll(forget);

const HOST = "kowalski.example";
const QUESTION = "Kto w Krakowie naprawi ekspres i ile to kosztuje?";
const CASE = "Do biura w centrum przyjechaliśmy po ekspres, który nie grzał. Wymieniliśmy grzałkę i oddaliśmy go po dwóch dniach.";

/** Every width and theme: nothing stands sideways, and axe finds nothing. */
async function inEveryLook(page: Page, name: string) {
  // One that fades away has the contrast of neither state.
  await expect(toast(page, /./)).toHaveCount(0, { timeout: 15_000 });
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const at = `${name} at ${width} px, ${colorScheme}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
      expect(await wcagViolations(page), at).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/articles-${name}-${width}-${colorScheme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** A site whose pages do not answer the question about the price, with one confirmed price. */
function asking() {
  const { siteId, runId } = createAuditedSite(HOST);
  sql(`
    update site set business_type = 'local_service', services = '{Naprawa ekspresów}' where id = '${siteId}';
    update topic set subject = 'price', service = 'Naprawa ekspresów', scope = 'service' where site_id = '${siteId}' and question = '${QUESTION}';
    insert into page (site_id, address, kind) values ('${siteId}', '/cennik', 'offer');
    insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at) values ('${siteId}', 'price', 'Naprawa ekspresów', 'od 250 zł brutto', 'owner', 'rozmowa', '2026-12-01', now());
    insert into topic_answer (run_id, topic_id, state, missing, model, prompt_version) select '${runId}', id, 'no', 'cena', 'example/reader', 1 from topic where site_id = '${siteId}';`);
  return siteId;
}

test("@screen:articles [B.1] [B.2] [B.3] [B.4] [B.5] [B.6] [B.7] [B.8] from a question of customers to a judged article, by keyboard", async ({ page: admin, browser }) => {
  test.setTimeout(300_000);
  await connected(admin);
  const siteId = asking();
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  await signIn(page, createMember("articles", "member"), { path: `/sites/${siteId}` });
  const main = page.getByRole("main");
  const conclusion = main.getByTestId("conclusion");
  const stored = (what: string) => sql(`select ${what} from article where site_id = '${siteId}'`);

  // Without an article the page leads to the questions, where one begins.
  await menu(page).getByRole("link", { name: "Pytania", exact: true }).click();
  await main.getByRole("link", { name: "Artykuły", exact: true }).click();
  await expect(conclusion).toHaveText("Nie ma jeszcze żadnego artykułu");
  expect(await primaries(page)).toEqual(["Otwórz mapę pytań"]);
  await inEveryLook(page, "empty-pl");
  await main.getByRole("link", { name: "Otwórz mapę pytań" }).press("Enter");
  await main.getByRole("link", { name: QUESTION }).press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Napisz artykuł" }).press("Enter");

  // Only what no fact holds is asked, and nothing is written without a case of the firm's own.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(QUESTION);
  await expect(conclusion).toHaveText("Czego nie wiemy o Twojej firmie");
  await expect(main.getByRole("textbox", { name: /^Ile to kosztuje/ })).toHaveCount(0);
  expect(await primaries(page)).toEqual(["Napisz szkic"]);
  await inEveryLook(page, "asking-pl");
  const write = main.getByRole("button", { name: "Napisz szkic" });
  await write.press("Enter");
  const own = main.getByRole("textbox", { name: /^Opisz prawdziwy przypadek/ });
  await expect(own).toBeFocused();
  await expect(main).toContainText("Opisz jeden prawdziwy przypadek albo zamknij temat na dole strony.");
  await own.fill(CASE);
  for (const box of await main.getByRole("checkbox", { name: /^Nie wiem/ }).all()) await box.press("Space");
  await write.press("Enter");

  // The draft stands on the price and the case, and one sentence waits for a person.
  const step = main.getByTestId("article-step");
  await expect(step).toContainText("Do wyjaśnienia przed zatwierdzeniem: 1", { timeout: 60_000 });
  const body = main.getByRole("textbox", { name: "Treść" });
  await expect(body).toHaveValue(/250 zł brutto/);
  await expect(body).toHaveValue(/Wymieniliśmy grzałkę/);
  const findings = main.getByTestId("article-findings");
  await expect(findings).toContainText("To zdanie stawia firmę na pierwszym miejscu bez kryterium");
  await inEveryLook(page, "draft-pl");
  await findings.getByRole("button", { name: /^Pokaż w tekście/ }).press("Enter");
  await expect(body).toBeFocused();
  expect(await body.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe("Jesteśmy najlepszym serwisem w okolicy.");

  // A number typed by hand has no source, so the text cannot be approved with it.
  const text = (await body.inputValue()).replace("Jesteśmy najlepszym serwisem w okolicy.", "Naprawiliśmy 742 ekspresy.");
  const save = async (value: string) => {
    await body.fill(value);
    await expect(step).toContainText("Zapisz zmiany, żeby sprawdzić tekst.");
    await main.getByRole("button", { name: "Zapisz tekst" }).press("Enter");
    await expect(step).toContainText("Porównaj tekst z faktami i źródłami.");
  };
  await save(text);
  await step.getByRole("button", { name: "Sprawdź tekst" }).press("Enter");
  // Code names the number at once; the step changes when the reading is over.
  await expect(step).toContainText("Do wyjaśnienia przed zatwierdzeniem: 1", { timeout: 60_000 });
  await expect(findings).toContainText("Tych liczb nie ma w faktach, odpowiedziach ani źródłach: 742");
  await expect(findings.getByRole("button", { name: /^Potwierdzam/ })).toHaveCount(0);
  await expect(step.getByRole("button", { name: "Zatwierdź" })).toHaveCount(0);
  await save(text.replace(" Naprawiliśmy 742 ekspresy.", "").replace("Naprawiliśmy 742 ekspresy.", ""));
  await step.getByRole("button", { name: "Sprawdź tekst" }).press("Enter");
  await expect(step).toContainText("Podaj autora tekstu.", { timeout: 60_000 });
  await main.getByRole("textbox", { name: "Autor" }).fill("Jan Kowalski");
  await main.getByRole("button", { name: "Zapisz tekst" }).press("Enter");
  await main.getByRole("button", { name: "Podgląd" }).press("Enter");
  await expect(main.getByTestId("article-preview").getByRole("heading", { name: "Jak to było u naszego klienta?" })).toBeVisible();
  await inEveryLook(page, "preview-pl");
  await step.getByRole("button", { name: "Zatwierdź" }).press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: "Zatwierdź" }).press("Enter");

  // Approved: it is copied by hand, with its data. The app publishes nothing.
  await expect(conclusion).toHaveText("Tekst jest gotowy do publikacji");
  await expect(primaries(page)).resolves.toEqual(["Kopiuj HTML"]);
  await inEveryLook(page, "approved-pl");
  await main.getByRole("button", { name: "Kopiuj HTML" }).press("Enter");
  await expect(toast(page, "Skopiowano")).toBeVisible();
  const html = await page.evaluate(() => navigator.clipboard.readText());
  expect(html).toContain('"@type": "BlogPosting"');
  expect(html).toContain("250 zł brutto");
  const address = main.getByRole("textbox", { name: "Adres opublikowanego artykułu" });
  await address.fill("https://inna.example/artykul");
  await main.getByRole("button", { name: "Sprawdź pod tym adresem" }).press("Enter");
  await expect(toast(page, "Wpisz pełny adres podstrony tej witryny.")).toBeVisible();
  await fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify({ files: { [`${HOST}/porady/cena-naprawy`]: `<!doctype html><html><head><title>Cena</title></head><body>${html}</body></html>` } }) });
  await address.fill(`https://${HOST}/porady/cena-naprawy`);
  await main.getByRole("button", { name: "Sprawdź pod tym adresem" }).press("Enter");
  await expect(conclusion).toHaveText("Artykuł jest na stronie", { timeout: 60_000 });
  await expect(main.getByTestId("article-page")).toContainText("Wyszukiwarki mogą ją pokazać, a jej dane są na miejscu.");
  await inEveryLook(page, "published-pl");
  expect(stored("state")).toBe("published");
  expect(sql(`select count(*) from site_change where site_id = '${siteId}' and planned`)).toBe("1");

  // After 90 days without an entry in the index it has to be corrected, on the same address.
  sql(`update article set published_at = now() - interval '91 days' where site_id = '${siteId}';
    insert into page_inspection (site_id, page_id, day, verdict) select site_id, page_id, (now() at time zone 'Europe/Warsaw')::date, 'NEUTRAL' from article where site_id = '${siteId}';
    insert into run_plan (site_id, kind, starts_at) values ('${siteId}', 'article', date_trunc('milliseconds', now())) on conflict (site_id, kind) do update set starts_at = excluded.starts_at;
    insert into pgboss.job (name) values ('watch')`);
  await expect.poll(() => stored("verdicts->-1->>'word'"), { timeout: 90_000, intervals: [2000] }).toBe("improve");
  await ended(siteId);
  await page.reload();
  await expect(conclusion).toHaveText("Artykuł trzeba poprawić");
  await expect(main.getByTestId("article-verdict")).toContainText("Google nie ma go w indeksie.");
  expect(await primaries(page)).toEqual(["Popraw artykuł"]);
  await inEveryLook(page, "verdict-pl");
  await main.getByRole("link", { name: "Wszystkie artykuły" }).press("Enter");
  await expect(conclusion).toHaveText("Artykuły do poprawy: 1");
  await isShort(page, { words: 250, height: 1500 }, "li, details");
  await inEveryLook(page, "list-pl");
  await main.getByRole("link", { name: QUESTION }).press("Enter");
  await main.getByRole("button", { name: "Popraw artykuł" }).press("Enter");
  await expect(main.getByRole("textbox", { name: "Treść" })).toBeVisible();
  // Its page is on the website, so the topic cannot be closed, and what was said of the old text stays.
  await expect(main.locator("summary").filter({ hasText: "Zamknij temat" })).toHaveCount(0);
  await unfold(page, "Poprzednie oceny");
  await expect(main).toContainText("Artykuł trzeba poprawić. Ocena po 90 dniach");
  await unfoldAll(page);
  await inEveryLook(page, "revised-pl");
});

test("@screen:articles [B.2] [B.5] two people, a topic without experience, and a question that has a page already", async ({ page: admin, browser }) => {
  test.setTimeout(180_000);
  await connected(admin);
  const siteId = asking();
  const topicId = sql(`select id from topic where site_id = '${siteId}' and question = '${QUESTION}'`);
  const id = sql(`insert into article (site_id, topic_id, state, title, body, author) values ('${siteId}', '${topicId}', 'draft', 'Cena naprawy', 'Naprawa kosztuje od 250 zł brutto.', 'Jan Kowalski') returning id`);
  const [ola, jan] = await Promise.all(["articlesola", "articlesjan"].map(async (name) => {
    const page = await newUserPage(browser, { locale: "en-GB", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    await signIn(page, createMember(name, "member"), { path: `/sites/${siteId}/questions/articles/${id}` });
    return page;
  }));
  // Both have it open; the second save would write over the first, so it is refused and what was typed stays.
  for (const [page, title] of [[ola, "The first title"], [jan, "The second title"]] as const) await page.getByRole("textbox", { name: "Title" }).fill(title);
  await ola.getByRole("button", { name: "Save the text" }).click();
  await expect(toast(ola, "Text saved")).toBeVisible();
  await jan.getByRole("button", { name: "Save the text" }).click();
  await expect(toast(jan, "Somebody changed this article in the meantime.")).toBeVisible();
  await expect(jan.getByRole("textbox", { name: "Title" })).toHaveValue("The second title");
  expect(sql(`select title from article where id = '${id}'`)).toBe("The first title");

  // A topic closed with its reason stays on the list.
  await unfold(ola, "Close the topic");
  await ola.getByRole("textbox", { name: "Note" }).fill("We do not repair these.");
  await ola.getByRole("main").getByRole("button", { name: "Close the topic" }).click();
  await expect(ola.getByTestId("conclusion")).toHaveText("The firm has no experience of its own");
  await inEveryLook(ola, "closed-en");

  // The website answers it by now, so no second page about it is started.
  sql(`update topic_answer set state = 'partly', quote = 'Od 250 zł', page_id = (select id from page where site_id = '${siteId}' limit 1) where topic_id = '${topicId}'`);
  await ola.goto(`/sites/${siteId}/questions?part=map&topic=${topicId}`);
  const start = ola.getByRole("dialog").getByRole("button", { name: "Write an article" });
  await expect(start).toBeVisible();
  sql(`update topic_answer set state = 'yes', missing = null where topic_id = '${topicId}'`);
  await start.click();
  await expect(ola.getByRole("dialog").getByRole("status").filter({ hasText: "The website answers it already" }).getByRole("link", { name: "/cennik" })).toBeVisible();
});
