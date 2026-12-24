import type { Page } from "@playwright/test";
import { choose, createMember, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";
import { anew, connected, FAKE, forget } from "./invented";

const HOST = "kowalski.example";
const QUESTIONS = [["brand", "Co wiesz o firmie Serwis Kowalski?"], ["buying", "Kto w Krakowie naprawi ekspres i ile to kosztuje?"], ["informational", "Jak często odkamieniać ekspres?"]];

/** A site with approved questions, as the screens before this one leave it. */
function approved(host = HOST) {
  const [siteId, setId] = [crypto.randomUUID(), crypto.randomUUID()];
  sql(`
    insert into site (id, host, display_url, brand, country, language, time_zone, city, location_code, services, confirmed_at) values ('${siteId}', '${host}', 'https://${host}', 'Serwis Kowalski', 'PL', 'pl', 'Europe/Warsaw', 'Kraków', 9000002, '{naprawa}', now());
    insert into question_set (id, site_id, version) values ('${setId}', '${siteId}', 1);
    ${QUESTIONS.map(([basket, text], i) => `with t as (insert into topic (site_id, question, key, subject, source, source_text) values ('${siteId}', '${text}', 'k${i}', 'other', 'profile', 'x') returning id)
    insert into question (question_set_id, topic_id, position, text, basket, source, source_text) select '${setId}', id, ${i + 1}, '${text}', '${basket}', 'profile', 'x' from t;`).join("\n")}
    update question_set set approved_at = now(), approved_by = (select id from "user" limit 1) where id = '${setId}';`);
  return siteId;
}
/** The run looks at the provider's queue once a minute; a test does not wait that long. */
async function ended(siteId: string) {
  await expect.poll(() => sql(`update run set resume_at = now() where site_id = '${siteId}' and resume_at > now(); select status from run where site_id = '${siteId}'`), { timeout: 240_000, intervals: [2000] }).toMatch(/^(done|partial)$/);
}
const platforms = (page: Page) => page.getByTestId("platforms").getByRole("listitem");

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:answers [W5b.rec] [W5.G] [S.4] a trial collects answers that open with their text, place and sources, and a platform that failed is named", async ({ page }) => {
  test.setTimeout(300_000);
  await connected(page);
  const siteId = approved();
  await page.goto(`/sites/${siteId}/answers`);
  await expect(page.getByRole("heading", { name: "No answers yet" })).toBeVisible();
  await fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify({ of: "gemini/llm_scraper/task_get", result: { markdown: "", items: [{ type: "gemini_text", markdown: "" }] } }) });
  measure(HOST, "trial");
  await page.reload();
  await expect(platforms(page)).toHaveCount(9);
  const shot = async (state: string) => {
    expect(await wcagViolations(page), state).toEqual([]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/answers-${state}.png`, fullPage: true });
  };
  await expect(page.getByRole("progressbar")).toBeVisible();
  await shot("running");
  await ended(siteId);

  const row = (name: string) => platforms(page).filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(row("ChatGPT")).toContainText("5 of 5", { timeout: 30_000 });
  await expect(row("ChatGPT, from memory")).toContainText("1 of 1");
  await expect(row("Gemini")).toContainText("0 of 5");
  await expect(row("Gemini")).toContainText("the first two questions gave no usable answer, so the rest was not asked");
  await expect(page.getByText(/^\d+ of 33 answers collected\. Incomplete: Gemini\./)).toBeVisible();
  await row("Gemini").getByText("5 answers missing").click();
  await expect(row("Gemini")).toContainText("P01: the answer was empty");
  await shot("partial");

  // By keyboard: an answer opens, says where it comes from, and gives the focus back.
  await choose(page.getByLabel("Platform", { exact: true }), "ChatGPT");
  await expect(page).toHaveURL(/platform=chatgpt$/);
  const answers = page.getByRole("list", { name: "Answers", exact: true }).getByRole("listitem");
  await expect(answers).toHaveCount(5);
  const read = page.getByRole("link", { name: "Read the answer: P01, ChatGPT, About the firm" });
  await read.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "P01 Co wiesz o firmie Serwis Kowalski?" })).toBeVisible();
  await expect(sheet.getByText("Polecam Serwis Kowalski.", { exact: true })).toBeVisible();
  await expect(sheet.getByText("whole country: Poland")).toBeVisible();
  const source = sheet.getByRole("link", { name: /poradnik\.example\/serwis/ });
  await expect(source).toHaveAttribute("href", "https://poradnik.example/serwis");
  await expect(source).toHaveAttribute("rel", /noopener noreferrer/);
  // The address of the open answer can be given to somebody else.
  await page.reload();
  await expect(sheet.getByText("Polecam Serwis Kowalski.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(read).toBeFocused();
  await expect(page).toHaveURL(/platform=chatgpt$/);

  await page.getByRole("link", { name: "Where the data comes from", exact: true }).click();
  await page.getByRole("button", { name: /AI assistants/ }).click();
  await expect(sheet.getByText("Done: Asking ChatGPT, 5 of 5")).toBeVisible();
  await expect(sheet.getByText(/Asking Gemini, 0 of 5.*the first two questions gave no usable answer/)).toBeVisible();
});

test("the answers pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(420_000);
  const first = await newUserPage(browser);
  await connected(first);
  const [empty, siteId] = [approved("studio.example"), approved()];
  const long = `${"Bardzo długa odpowiedź o naprawie ekspresów. ".repeat(60)}\n\nhttps://poradnik.example/${"bardzo-dlugi-adres-".repeat(12)}`;
  await fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify({ of: "chat_gpt/llm_scraper/task_get", result: { markdown: long } }) });
  measure(HOST, "trial");
  await ended(siteId);
  const answer = sql(`select a.id from answer a join question q on q.id = a.question_id where a.site_id = '${siteId}' and a.platform = 'chatgpt' order by q.position, a.repetition limit 1`);
  const PAGES = { empty: `/sites/${empty}/answers`, list: `/sites/${siteId}/answers`, sheet: `/sites/${siteId}/answers?answer=${answer}` };
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("answerscreens"));
      for (const [state, path] of Object.entries(PAGES))
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          await expect(state === "sheet" ? page.getByRole("dialog") : state === "list" ? platforms(page).first() : page.getByRole("heading", { name: /^(No answers yet|Nie ma jeszcze odpowiedzi)$/ })).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/answers-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: state !== "sheet" });
        }
      await page.context().close();
    }
});
