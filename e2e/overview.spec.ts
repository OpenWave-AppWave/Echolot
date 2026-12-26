import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, expect, menu, newUserPage, primaries, signIn, sql, test, wcagViolations } from "./fixtures";
import { createAuditedSite, readAudited } from "./invented";

// Everything here is put in the database, so that it runs beside the other specs: no tool, no fake server, no finished run.
const newPrefix = () => `e2e-overview-${randomBytes(4).toString("hex")}`;
const remove = (prefix: string) => sql(`delete from site where host like '${prefix}%'`);

/** With the one every audited site has these are eight questions of people who want to buy. */
const BUYING = [
  "Gdzie w Krakowie oddać ekspres ciśnieniowy do przeglądu?",
  "Kto odkamieni ekspres automatyczny w Krakowie?",
  "Ile kosztuje wymiana uszczelek w ekspresie?",
  "Który serwis ekspresów w Krakowie daje gwarancję?",
  "Kto naprawi młynek do kawy w Krakowie?",
  "Gdzie naprawić ekspres kolbowy w jeden dzień?",
  "Jaki serwis odbierze ekspres z biura w Krakowie?",
];
const PLACES = ["/oferta/przeglad", "/oferta/odkamienianie", "/oferta/wymiana-uszczelek", "/oferta/naprawa-mlynka"];

/** Thirty things to do: six about the whole website or the firm, six about each of four pages. */
function tasksOf(siteId: string, runId: string) {
  const measuredAt = new Date().toISOString();
  const because = (stage: number, code: string, details: object) => [{ code, stage, details, evidence: "confirmed", tool: "read_website", measuredAt, rawResponseId: null }];
  const whole = [
    ["robots", 3, "strong", 3, "s", "developer", "technical", because(3, "robots_blocks_bot", { bots: ["GPTBot", "OAI-SearchBot"], rules: ["GPTBot: /", "OAI-SearchBot: /"] })],
    ["sitemap", 3, "medium", 2, "s", "developer", "technical", because(3, "sitemap_route_missing", { routes: PLACES })],
    ["phrases", 2, "medium", 3, "l", "us", "content", because(2, "phrases_low", { ten: 2, read: 3 })],
    ["reviews", 2, "medium", 3, "l", "owner", "off_site", because(2, "reviews_below_median", { reviews: 12, median: 48 })],
    ["listing_fields", 2, "medium", 2, "s", "owner", "off_site", because(2, "listing_fields", { missing: ["hours", "description"] })],
    ["contact_agrees", 2, "medium", 3, "s", "owner", "off_site", because(2, "contact_differs", { fields: ["phone"] })],
  ].map(([matter, ...rest]) => [matter, "", ...rest]);
  const pages = PLACES.flatMap((place, i) => [
    ["title", place, 3, "medium", 2, "s", "us", "content", []],
    ["description", place, 3, "cheap", 1, "s", "us", "content", []],
    ["canonical", place, 3, "medium", 1, "s", "developer", "technical", []],
    ["card", place, 4, "medium", 2, "m", "us", "content", because(4, "card_low", { points: [`${place}: ${8 + i} / 24`] })],
    ["outline", place, 4, "cheap", 1, "s", "developer", "technical", []],
    ["offer_numbers", place, 5, "medium", 3, "m", "owner", "content", []],
  ]);
  return [...whole, ...pages]
    .map(([matter, place, stage, strength, impact, effort, owner, area, reasons]) => `insert into task (site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id) values ('${siteId}', '${matter}', '${place}', ${stage}, '${strength}', ${impact}, '${effort}', '${owner}', '${area}', 'F5', false, '${JSON.stringify(reasons)}', '${runId}');`)
    .join("\n");
}

/** A site after an audit zero of two assistants: every answer read, robots.txt that shuts two bots out, three phrases followed in Google, 32 tasks to do and one dismissed. A member has to be there. `wrong`: how many prices the answers give that the register speaks against. */
function measured(host: string, wrong = 2) {
  const audited = createAuditedSite(host, { buying: BUYING, platforms: ["chatgpt", "gemini"] });
  const { siteId, runId } = audited;
  readAudited(audited, wrong);
  const [homeId, dismissedId] = [crypto.randomUUID(), crypto.randomUUID()];
  const robots = JSON.stringify({ text: "User-agent: GPTBot\nUser-agent: OAI-SearchBot\nDisallow: /" });
  const today = "(now() at time zone 'Europe/Warsaw')::date";
  sql(`
    with asked as (
      select q.id, q.position, q.basket, platform, repetition, q.basket <> 'buying' or repetition <= q.position % 4 as ours
      from question q join run r on r.question_set_id = q.question_set_id cross join unnest(array['chatgpt', 'gemini']) platform cross join generate_series(1, 3) repetition
      where r.id = '${runId}' and (q.basket <> 'informational' or repetition = 1)),
    said as (insert into answer (site_id, run_id, question_id, platform, origin, repetition, attempt, state, basis, text, language, answered_at)
      select '${siteId}', '${runId}', id, platform, 'app', repetition, 1, 'valid', 'searched', 'W Krakowie polecam ' || case when ours then 'Serwis Kowalski' else 'Serwis Nowak' end || '.', 'pl', now() from asked
      on conflict do nothing returning id, repetition, text),
    readings as (insert into answer_reading (site_id, answer_id, run_id, model, canonical, prompt_version, made_with, treatment, recommended)
      select '${siteId}', id, '${runId}', 'example/reader', 'example/reader', 1, 'one', 'described', jsonb_build_array(jsonb_build_object('name', name, 'quote', name)) from said cross join lateral (select case when text like '%Kowalski%' then 'Serwis Kowalski' else 'Serwis Nowak' end as name) n)
    insert into answer_source (answer_id, position, url, host, cited)
      select id, 1, 'https://' || source || '/ekspresy', source, true from said cross join lateral (select case repetition when 1 then '${host}' else 'poradnik.example' end as source) s;
    insert into page (id, site_id, address, kind, studied) values ('${homeId}', '${siteId}', '/', 'home', true);
    insert into site_probe (site_id, run_id, page_id, kind, address, status_code, facts, at) values ('${siteId}', '${runId}', '${homeId}', 'page', '/', 200, '{}', now()), ('${siteId}', '${runId}', null, 'file', '/robots.txt', 200, '${robots}', now());
    update run_score set score = 60, stages = jsonb_set(jsonb_set(stages, '{2,points}', '1'), '{2,missing}', '["robots_blocks_bot"]') where run_id = '${runId}';
    with p as (insert into phrase (site_id, text, country, language, origin, service) select '${siteId}', text, 'PL', 'pl', 'idea', 'naprawa' from unnest(array['naprawa ekspresu kraków', 'serwis ekspresów', 'przegląd ekspresu']) text returning id, text),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by, added_at) select id, '${siteId}', 'offer', 'Kraków', 9000002, true, false, (select id from "user" limit 1), now() - interval '60 days' from p returning id, phrase_id)
    insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, depth)
      select f.id, '${siteId}', 'google', ${today} - d, case left(p.text, 1) when 'n' then 4 when 's' then 8 else 14 end, 'https://${host}/oferta', '{}', 20 from f join p on p.id = f.phrase_id cross join generate_series(0, 20) d;
    ${tasksOf(siteId, runId)}
    insert into task (id, site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, state) values ('${dismissedId}', '${siteId}', 'title', '/kontakt', 3, 'medium', 2, 's', 'us', 'content', 'F5', false, '[]', '${runId}', 'dismissed');
    insert into task_decision (task_id, kind, reason, by) values ('${dismissedId}', 'dismissed', 'Podstrona znika w styczniu', (select id from "user" limit 1));`);
  return audited;
}

/** Rows are data to look through, so they are not counted as text: of tables, of tasks and of the bars of questions. */
const ROWS = 'tr, [data-testid="tasks-now"] li, [data-testid="tasks-list"] ol li, [data-testid="question-bars"] li';
/** The words somebody sees in the page, without these rows, the names of figures, what is closed and what only a screen reader says. */
const wordsOf = (page: Page, rows: string) =>
  page.getByRole("main").evaluate((main, rows) => {
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const words: string[] = [];
    while (texts.nextNode()) {
      const { parentElement: parent, textContent } = texts.currentNode;
      if (!parent!.checkVisibility() || parent!.closest(`.sr-only, [role=group] > p:first-child, details:not([open]) > :not(summary), ${rows}`)) continue;
      words.push(...textContent!.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)));
    }
    return words;
  }, rows);

/** Neither more words nor more height than a page may have. */
async function isShort(page: Page, most: { words: number; height: number }, rows = ROWS) {
  const words = await wordsOf(page, rows);
  expect(words.length, `${words.length} words: ${words.join(" ")}`).toBeLessThanOrEqual(most.words);
  expect(await page.evaluate(() => document.documentElement.scrollHeight), "height in px").toBeLessThanOrEqual(most.height);
}

const FIGURES = ["Polecenia", "Pierwsze miejsce", "Twoja strona jako źródło", "Frazy w pierwszej dziesiątce Google"];
const figure = (page: Page, name: string) => page.getByRole("main").getByRole("group", { name, exact: true });

test("[U.10] [U.12] the overview and the tasks keep to their words, height and one main button, and the first screen says the conclusion, the figures and the next step", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  try {
    const member = createMember("overview", "member");
    const { siteId } = measured(`${prefix}.example`);
    const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    await signIn(page, member, { path: `/sites/${siteId}` });

    await page.goto(`/sites/${siteId}`);
    // 21 of 47: eight questions, three times to each of two assistants, without the one answer the fixture leaves unread.
    await expect(page.getByTestId("conclusion")).toHaveText("Asystenci polecają firmę w 21 z 47 odpowiedzi zakupowych. Najwięcej do poprawy: dostęp botów do strony.");
    await expect(page.getByTestId("conclusion")).toBeInViewport({ ratio: 1 });
    for (const name of FIGURES) {
      await expect(figure(page, name), name).toContainText(/\d+ z \d+/);
      await expect(figure(page, name), name).toBeInViewport({ ratio: 1 });
    }
    await expect(figure(page, "Polecenia")).toContainText("21 z 47");
    await expect(page.getByTestId("next-step").getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("link", { name: "Zacznij od zadania 1", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("question-bars").getByRole("listitem")).toHaveCount(8);
    expect(await primaries(page)).toEqual(["Zacznij od zadania 1"]);
    await isShort(page, { words: 250, height: 1500 });
    expect(await wcagViolations(page)).toEqual([]);

    await page.goto(`/sites/${siteId}/tasks`);
    await expect(page.getByTestId("tasks-now").getByRole("listitem")).toHaveCount(3);
    await expect(page.getByTestId("tasks-list").locator("ol").getByRole("listitem")).toHaveCount(25);
    expect((await primaries(page)).length).toBeLessThanOrEqual(1);
    // A list of 25 rows may be higher than the overview.
    await isShort(page, { words: 250, height: 1800 });
    expect(await wcagViolations(page)).toEqual([]);
  } finally {
    remove(prefix);
  }
});

test("[U.10] [U.12] what AI says and the facts keep to their words, height and one main button with a full page of rows", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  try {
    const member = createMember("aipages", "member");
    const { siteId, runId } = measured(`${prefix}.example`, 30);
    sql(`
      insert into answer_source (answer_id, position, url, host, cited)
        select a.id, i + 1, 'https://katalog' || i || '.example/', 'katalog' || i || '.example', true from (select a.id from answer a join question q on q.id = a.question_id where a.run_id = '${runId}' and q.basket = 'buying' order by a.id limit 1) a cross join generate_series(1, 30) i;
      insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at) select '${siteId}', 'price', 'Usługa ' || i, i || '0 zł', 'owner', 'cennik', '2026-12-01', now() from generate_series(1, 60) i;`);
    const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    await signIn(page, member, { path: `/sites/${siteId}` });
    const claims = page.getByTestId("claims").getByRole("listitem");
    for (const [path, rows, count] of [["/ai", page.getByRole("row"), 10], ["/ai/said", claims, 25], ["/ai/cited", page.getByTestId("domains").getByRole("row"), 26], ["/facts", page.getByRole("row"), 26]] as const) {
      await page.goto(`/sites/${siteId}${path}`);
      await expect(page.getByTestId("conclusion"), path).toBeInViewport({ ratio: 1 });
      await expect(rows, path).toHaveCount(count);
      expect((await primaries(page)).length, path).toBeLessThanOrEqual(1);
      // The rows of these pages count as words too.
      await isShort(page, { words: 600, height: 1800 }, ".no-row");
      expect(await wcagViolations(page), path).toEqual([]);
    }
  } finally {
    remove(prefix);
  }
});

test("[U.11] by what is written on the screen alone: from a figure to an answer, from a stage to its evidence and from the next step to the list of tasks", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  try {
    const member = createMember("journey", "member");
    const { siteId, runId } = measured(`${prefix}.example`);
    const page = await newUserPage(browser, { locale: "pl-PL", viewport: { width: 1440, height: 900 } });
    await signIn(page, member, { path: `/sites/${siteId}` });
    const [main, sheet] = [page.getByRole("main"), page.getByRole("dialog")];
    const home = async () => {
      await menu(page).getByRole("link", { name: "Przegląd", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/sites/${siteId}$`));
      await expect(main.getByRole("heading", { name: "Pięć etapów" })).toBeVisible();
    };

    // A figure, the answers it is counted from, and one of them as it was stored.
    await figure(page, "Polecenia").getByRole("link", { name: /^Jak to liczymy/ }).click();
    await expect(sheet.getByRole("heading", { name: "Polecenia", exact: true })).toBeVisible();
    await sheet.getByRole("link", { name: /Kto w Krakowie naprawi ekspres i ile to kosztuje\?.*odpowiedź 1/ }).first().click();
    await expect(page).toHaveURL(/\/ai\/answers\?answer=/);
    await expect(sheet.getByText(/polecam Serwis Kowalski/i).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/ai\/answers$/);

    // A stage opens its evidence, and a check closes without closing it.
    await home();
    await main.getByRole("list", { name: "Pięć etapów" }).getByRole("link", { name: "Dostęp dla botów", exact: true }).click();
    const evidence = main.getByRole("heading", { name: "Czy boty mogą przeczytać stronę?", exact: true });
    await expect(evidence).toBeVisible();
    const check = main.getByRole("table", { name: /^Sprawdzenia/ }).getByRole("link", { name: "Reguły dla botów w robots.txt", exact: true });
    await check.click();
    await expect(sheet.getByRole("heading", { name: "Reguły dla botów w robots.txt", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(check).toBeFocused();
    await expect(evidence).toBeVisible();
    await expect(page).toHaveURL(/\?stage=3$/);

    // The next step is one press away, and so is the list it comes from.
    await home();
    await main.getByRole("link", { name: "Zacznij od zadania 1", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Wpuść boty w pliku robots.txt" })).toBeVisible();
    await menu(page).getByRole("link", { name: /^Zadania/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Zadania", exact: true })).toBeVisible();
    await main.getByRole("link", { name: /^Zamknięte/ }).click();
    await expect(main.getByRole("listitem").filter({ hasText: "/kontakt" })).toContainText("Podstrona znika w styczniu");

    // What left the overview has a place of its own.
    await menu(page).getByRole("link", { name: "Skąd są dane", exact: true }).click();
    await expect(main.getByRole("heading", { name: "Teraz w tle", exact: true })).toBeVisible();
    await home();
    await main.getByRole("link", { name: "Pobierz raport PDF", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/runs/${runId}$`));
  } finally {
    remove(prefix);
  }
});

for (const [locale, colorScheme] of [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const)
  test(`the overview and the tasks pass axe and never scroll sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const prefix = newPrefix();
    try {
      const member = createMember("overviewlooks", "member");
      const { siteId } = measured(`${prefix}.example`);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, member, { path: `/sites/${siteId}` });
      for (const [state, path, shown] of [["overview", "", "site-result"], ["tasks", "/tasks", "tasks-list"]])
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${siteId}${path}`);
          await expect(page.getByTestId(shown)).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        }
    } finally {
      remove(prefix);
    }
  });
