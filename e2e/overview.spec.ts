import { randomBytes } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { createMember, createSite, expect, isShort, menu, newUserPage, primaries, signIn, sql, test, unfold, unfoldAll, wcagViolations } from "./fixtures";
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
const PLACES = ["przeglad", "odkamienianie", "wymiana-uszczelek", "naprawa-mlynka", "ekspresy-kolbowe", "ekspresy-automatyczne", "czyszczenie", "dojazd", "biura", "gwarancja", "wymiana-pompy", "wynajem"].map((name) => `/oferta/${name}`);

/** What to do: six matters about the whole website or the firm, and six more that each of twelve pages has. */
function tasksOf(siteId: string, runId: string) {
  const measuredAt = new Date().toISOString();
  const because = (stage: number, code: string, details: object) => [{ code, stage, details, evidence: "confirmed", tool: "read_website", measuredAt, rawResponseId: null }];
  const whole = [
    ["robots", 3, "strong", 3, "s", "developer", "technical", because(3, "robots_blocks_bot", { bots: ["GPTBot", "OAI-SearchBot"], rules: ["GPTBot: /", "OAI-SearchBot: /"] })],
    ["sitemap", 3, "medium", 2, "s", "developer", "technical", because(3, "sitemap_route_missing", { routes: PLACES.slice(0, 4) })],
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

/** Which answers of a measurement name the firm, recommend it, put it first and cite its website, by the place of the question and the repetition. */
type Way = { named: string; recommended: string; first: string; cites: string };
/** 29 of 47 name it, 21 recommend it and 9 put it first. */
const NOW: Way = { named: "r <= p % 4 or (p in (4, 8) and r = 1) or (p in (6, 10) and r = 3)", recommended: "r <= p % 4", first: "r = 1 and p in (2, 5, 6, 7, 9)", cites: "p % 3 = 0" };
/** The same in each repetition, so that every change since then is more than chance. */
const THEN: Way = { named: "p in (7, 9)", recommended: "p in (7, 9)", first: "p = 7", cites: "p % 4 = 1" };
const NEVER: Way = { named: "false", recommended: "false", first: "false", cites: "false" };

/** The answers of two assistants to every question of a run, each read. Those that are there already stay. */
const answered = ({ siteId, runId, host }: { siteId: string; runId: string; host: string }, { named, recommended, first, cites }: Way, at = "now()") => `
    with asked as (
      select q.id, p, platform, r, case when basket <> 'buying' or (${first}) then 'first' when ${recommended} then 'second' when ${named} then 'named' else 'none' end as way
      from (select q.id, q.position as p, q.basket, platform, r from question q join run on run.question_set_id = q.question_set_id cross join unnest(array['chatgpt', 'gemini']) platform cross join generate_series(1, 3) r where run.id = '${runId}') q
      where basket <> 'informational' or r = 1),
    said as (insert into answer (site_id, run_id, question_id, platform, origin, repetition, attempt, state, basis, text, language, answered_at)
      select '${siteId}', '${runId}', id, platform, 'app', r, 1, 'valid', 'searched', 'W Krakowie polecam ' || case way when 'first' then 'Serwis Kowalski, a potem Serwis Nowak.' when 'second' then 'Serwis Nowak, a potem Serwis Kowalski.' when 'named' then 'Serwis Nowak. Działa tu też Serwis Kowalski.' else 'Serwis Nowak.' end, 'pl', ${at} from asked
      on conflict do nothing returning id, question_id, platform, repetition),
    readings as (insert into answer_reading (site_id, answer_id, run_id, model, canonical, prompt_version, made_with, treatment, recommended)
      select '${siteId}', said.id, '${runId}', 'example/reader', 'example/reader', 1, 'one', case way when 'none' then 'not_named' else 'described' end,
        (select jsonb_agg(jsonb_build_object('name', name, 'quote', name)) from unnest(case way when 'first' then array['Serwis Kowalski', 'Serwis Nowak'] when 'second' then array['Serwis Nowak', 'Serwis Kowalski'] else array['Serwis Nowak'] end) name)
      from said join asked on asked.id = said.question_id and asked.platform = said.platform and asked.r = said.repetition)
    insert into answer_source (answer_id, position, url, host, cited)
      select said.id, 1, 'https://' || source || '/ekspresy', source, true from said join asked on asked.id = said.question_id and asked.platform = said.platform and asked.r = said.repetition cross join lateral (select case when ${cites} then '${host}' else 'poradnik.example' end as source) s;`;

/** What a score is counted from: two are compared only when it is the same. */
const INPUTS = '{"citedOn":1,"businessType":null,"bing":false,"questionSet":1,"reader":"example/reader"}';

/**
 * A site after a measurement of two assistants: every answer read, robots.txt that shuts two bots out, three phrases followed
 * in Google, 80 tasks to do, nine done and one dismissed. A member has to be there. `wrong`: how many prices the answers give that the
 * register speaks against. `isRepeated`: point zero was a month before, with fewer recommendations, the same places in Google
 * and a better score.
 */
function measured(host: string, { wrong = 2, isRepeated = false, way = NOW }: { wrong?: number; isRepeated?: boolean; way?: Way } = {}) {
  const audited = createAuditedSite(host, { buying: BUYING, platforms: ["chatgpt", "gemini"] });
  const { siteId, runId } = audited;
  if (way === NOW) readAudited(audited, wrong);
  else sql(`set session_replication_role = replica; delete from answer where run_id = '${runId}'`);
  const [homeId, dismissedId, zeroId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const robots = JSON.stringify({ text: "User-agent: GPTBot\nUser-agent: OAI-SearchBot\nDisallow: /" });
  const today = "(now() at time zone 'Europe/Warsaw')::date";
  const before = "now() - interval '30 days'";
  sql(`
    ${answered({ siteId, runId, host }, way)}
    insert into page (id, site_id, address, kind, studied) values ('${homeId}', '${siteId}', '/', 'home', true);
    insert into site_probe (site_id, run_id, page_id, kind, address, status_code, facts, at) values ('${siteId}', '${runId}', '${homeId}', 'page', '/', 200, '{}', now()), ('${siteId}', '${runId}', null, 'file', '/robots.txt', 200, '${robots}', now());
    update run_score set score = 60, rules_version = 4, inputs = '${INPUTS}', stages = jsonb_set(jsonb_set(jsonb_set(stages, '{0,points}', '3'), '{0,verdict}', '"works"'), '{2}', '{"stage":3,"points":1,"verdict":"gap","decided":[],"missing":["robots_blocks_bot"],"unread":[]}') where run_id = '${runId}';
    with p as (insert into phrase (site_id, text, country, language, origin, service) select '${siteId}', text, 'PL', 'pl', 'idea', 'naprawa' from unnest(array['naprawa ekspresu kraków', 'serwis ekspresów', 'przegląd ekspresu']) text returning id, text),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by, added_at) select id, '${siteId}', 'offer', 'Kraków', 9000002, true, false, (select id from "user" limit 1), now() - interval '60 days' from p returning id, phrase_id)
    insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, depth)
      select f.id, '${siteId}', 'google', ${today} - d, case left(p.text, 1) when 'n' then 4 when 's' then 8 else 14 end, 'https://${host}/oferta', '{}', 20 from f join p on p.id = f.phrase_id cross join generate_series(0, ${isRepeated ? 40 : 20}) d;
    ${tasksOf(siteId, runId)}
    insert into task (id, site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, state) values ('${dismissedId}', '${siteId}', 'title', '/kontakt', 3, 'medium', 2, 's', 'us', 'content', 'F5', false, '[]', '${runId}', 'dismissed');
    insert into task (site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, state, done_how, done_at) select '${siteId}', 'title', '/blog/' || i, 3, 'medium', 2, 's', 'us', 'content', 'F5', false, '[]', '${runId}', 'done', 'person', now() - interval '3 days' from generate_series(1, 9) i;
    insert into task_decision (task_id, kind, reason, by) values ('${dismissedId}', 'dismissed', 'Podstrona znika w styczniu', (select id from "user" limit 1));`);
  if (isRepeated)
    sql(`
      update run set kind = 'cycle' where id = '${runId}';
      insert into run (id, site_id, kind, status, question_set_id, created_at, started_at, finished_at) select '${zeroId}', site_id, 'point_zero', 'done', question_set_id, ${before}, ${before}, ${before} from run where id = '${runId}';
      insert into run_platform (run_id, platform, state, country, language) select '${zeroId}', platform, state, country, language from run_platform where run_id = '${runId}' and state = 'ready';
      ${answered({ siteId, runId: zeroId, host }, THEN, before)}
      insert into run_score (site_id, run_id, version, rules_version, score, bottleneck, stages, gate, inputs) select site_id, '${zeroId}', 1, 4, 73, null, jsonb_set(jsonb_set(stages, '{2,points}', '3'), '{2,verdict}', '"works"'), '[]', inputs from run_score where run_id = '${runId}';
      insert into site_change (site_id, at, field, before, after, planned) values ('${siteId}', now() - interval '9 days', 'title', 'Serwis', 'Serwis ekspresów', false);`);
  return audited;
}

/** Rows are data to look through, so they are not counted as text: of tables, of tasks and of the bars of questions. */
const ROWS = 'tr, [data-testid="tasks-now"] li, [data-testid="tasks-list"] ul li, [data-testid="question-bars"] li';
const figure = (page: Page, name: string) => page.getByRole("main").getByRole("group", { name, exact: true });
/** How far down the page the end of each of these stands. */
const lowest = async (...parts: Locator[]) => Math.max(...(await Promise.all(parts.map(async (part) => part.evaluate((one) => one.getBoundingClientRect().bottom + scrollY)))));
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  // The bar of a phone sticks to where the page was scrolled to.
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

test("[U.10] [U.12] the overview and the tasks keep to their words, height and one main button, and the first screen says the conclusion, three figures and the next step", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  try {
    const member = createMember("overview", "member");
    const { siteId } = measured(`${prefix}.example`, { isRepeated: true });
    const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    await signIn(page, member, { path: `/sites/${siteId}` });

    await page.goto(`/sites/${siteId}`);
    // 21 of 47: eight questions, three times to each of two assistants, without the one answer the fixture leaves unread.
    const conclusion = page.getByTestId("conclusion");
    await expect(conclusion).toHaveText("Asystenci polecają firmę w 21 z 47 odpowiedzi zakupowych.");
    const [recommended, places, score] = ["Polecenia", "Top 10 Google", "Wynik strony"].map((name) => figure(page, name));
    await expect(page.getByRole("main").locator("[role=group]")).toHaveCount(3);
    await expect(recommended).toContainText(/21 z\s47/);
    await expect(recommended).toContainText("Lepiej");
    await expect(places).toContainText(/2 z\s3/);
    await expect(places).toContainText("Bez zmian");
    await expect(score).toContainText(/60 na\s100/);
    await expect(score).toContainText("Gorzej");
    // What got worse says both numbers, why and where it is repaired.
    const worse = page.getByTestId("score-worse");
    await expect(worse).toContainText("Wynik strony: było 73 na 100, jest 60.");
    await expect(worse.getByRole("link")).toHaveAttribute("href", new RegExp(`/sites/${siteId}/tasks/`));
    const button = page.getByRole("link", { name: "Przejdź do zadania 1", exact: true });
    expect(await lowest(conclusion, recommended, places, score, button)).toBeLessThanOrEqual(900);
    await expect(page.getByTestId("answer-funnel").getByRole("listitem")).toHaveCount(4);
    await expect(page.getByTestId("question-bars").getByRole("listitem")).toHaveCount(4);
    expect(await primaries(page)).toEqual(["Przejdź do zadania 1"]);
    await isShort(page, { words: 250, height: 1500 }, ROWS);
    expect(await wcagViolations(page)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await lowest(conclusion, recommended, places, score, button)).toBeLessThanOrEqual(1400);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sites/${siteId}/tasks`);
    await expect(page.getByTestId("tasks-now").getByRole("listitem")).toHaveCount(3);
    // 77 tasks after the three of now, and no kind of issue stands there twice.
    const kinds = await page.getByTestId("tasks-list").locator("li:has(> details), li:has(> p)").evaluateAll((all) => all.filter((one) => !one.parentElement!.closest("details")).map((one) => one.querySelector("summary span span, p a")!.textContent));
    expect(kinds.length).toBeGreaterThan(5);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(kinds.length).toBeLessThanOrEqual(13);
    expect((await primaries(page)).length).toBeLessThanOrEqual(1);
    await isShort(page, { words: 350, height: 1800 }, ROWS);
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
    const { siteId, runId } = measured(`${prefix}.example`, { wrong: 30 });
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

test("[U.11] by keyboard and by what is written on the screen alone: from a number to an answer, from a stage to its tasks and to its evidence, and from a kind of issue to one task", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  try {
    const member = createMember("journey", "member");
    const { siteId, runId } = measured(`${prefix}.example`);
    const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    await signIn(page, member, { path: `/sites/${siteId}` });
    const [main, sheet] = [page.getByRole("main"), page.getByRole("dialog")];
    const stages = main.getByRole("list", { name: "Pięć etapów" });
    const home = async () => {
      await menu(page).getByRole("link", { name: "Przegląd", exact: true }).press("Enter");
      await expect(page).toHaveURL(new RegExp(`/sites/${siteId}$`));
      await expect(stages).toBeVisible();
    };

    // The way from an answer to a recommendation, each step counted from the same answers.
    const funnel = page.getByTestId("answer-funnel");
    const way = funnel.getByRole("listitem");
    for (const [i, said] of [/Odpowiedzi zakupowe.*47/, /Wymieniają.*29(?!.*odpada)/, /Polecają.*21(?!.*odpada)/, /Na 1\. miejscu.*odpada większość/].entries()) await expect(way.nth(i)).toHaveText(said);
    await expect(funnel).toContainText("Najwięcej odpada na początku: 18 odpowiedzi nie wymienia firmy.");
    await way.nth(1).focus();
    await expect(page.getByRole("tooltip")).toContainText("18 odpowiedzi odpada po drodze");

    // Each number opens what it is counted from, and gives the focus back.
    const first = main.getByRole("link", { name: /^Polecenia, 21 z\s47, skąd ta liczba$/ });
    await first.press("Enter");
    await expect(sheet.getByRole("heading", { name: "Polecenia", exact: true })).toBeVisible();
    await sheet.getByRole("link", { name: /Kto w Krakowie naprawi ekspres i ile to kosztuje\?.*odpowiedź 1/ }).first().press("Enter");
    await expect(page).toHaveURL(/\/ai\/answers\?answer=/);
    await expect(sheet.getByText(/polecam Serwis Kowalski/i).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/ai\/answers$/);
    await home();
    const score = main.getByRole("link", { name: /^Wynik strony, 60 na\s100, skąd ta liczba$/ });
    await score.press("Enter");
    await expect(sheet.getByRole("heading", { name: "Wynik strony", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(score).toBeFocused();
    // The figures that left the first screen stand where the numbers are explained.
    await main.locator("summary", { hasText: "Skąd te liczby" }).press("Enter");
    const explained = main.getByRole("table", { name: "Skąd te liczby" });
    await expect(explained.getByRole("rowheader")).toHaveText([/^Polecenia/, /^Pierwsze miejsce/, /^Twoja strona jako źródło/, /^Frazy w\spierwszej dziesiątce Google/]);
    await explained.getByRole("link", { name: /^Pierwsze miejsce, / }).press("Enter");
    await expect(sheet.getByRole("heading", { name: "Pierwsze miejsce", exact: true })).toBeVisible();

    // A stage leads to its tasks, as many as it said, and the filter goes away.
    await page.goto(`/sites/${siteId}`);
    const access = stages.getByRole("listitem").nth(2);
    const count = Number(/(\d+) zada/.exec(await access.innerText())![1]);
    await access.getByRole("link").first().press("Enter");
    await expect(page).toHaveURL(/\/tasks\?stage=3$/);
    await expect(page.getByTestId("tasks-stage")).toContainText("Tylko etap 3: Dostęp dla botów");
    const [now, list] = [page.getByTestId("tasks-now"), page.getByTestId("tasks-list")];
    const queued = async () => Number(/\d+/.exec((await list.getByRole("navigation", { name: "Pozostałe zadania" }).getByRole("link", { name: /^Następne/ }).textContent())!)![0]);
    const shown = async () => (await now.getByRole("listitem").count()) + (await queued());
    await expect.poll(shown).toBe(count);
    await page.getByTestId("tasks-stage").getByRole("link", { name: "Pokaż wszystkie" }).press("Enter");
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByTestId("tasks-stage")).toHaveCount(0);
    await expect.poll(shown).toBe(80);

    // One kind of issue opens into its places, the rest of them stand on a page of their own, and a place is a task.
    const kind = list.locator("details").filter({ hasText: "Nadaj podstronom własne opisy" });
    await kind.locator("summary").press("Enter");
    await expect(kind.getByRole("listitem")).toHaveCount(10);
    await kind.getByRole("link", { name: /^Wszystkie: 12/ }).press("Enter");
    await expect(page).toHaveURL(/\/tasks\?kind=description/);
    await expect(list.locator(`a[href^="/sites/${siteId}/tasks/"]`)).toHaveCount(12);
    await list.getByRole("link", { name: "Wszystkie rodzaje spraw" }).press("Enter");
    await expect(page).toHaveURL(/\/tasks(#tasks-list)?$/);
    await kind.locator("summary").press("Enter");
    await kind.getByRole("link", { name: "/oferta/dojazd", exact: true }).press("Enter");
    await expect(page.getByTestId("task")).toContainText("/oferta/dojazd");

    // The evidence of a stage stands one press further, and a check closes without closing it.
    await page.goto(`/sites/${siteId}`);
    await unfold(page, "Skąd te oceny");
    await page.getByTestId("stage-reasons").getByRole("link", { name: /^Zobacz dowody ?: Dostęp dla botów$/ }).press("Enter");
    const evidence = main.getByRole("heading", { name: "Czy boty mogą przeczytać stronę?", exact: true });
    await expect(evidence).toBeVisible();
    const check = main.getByRole("table", { name: /^Sprawdzenia/ }).getByRole("link", { name: "Reguły dla botów w robots.txt", exact: true });
    await check.press("Enter");
    await expect(sheet.getByRole("heading", { name: "Reguły dla botów w robots.txt", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(check).toBeFocused();
    await expect(evidence).toBeVisible();
    await expect(page).toHaveURL(/\?stage=3(#evidence)?$/);

    // The next step is one press away, and so is the list it comes from.
    await home();
    await main.getByRole("link", { name: "Przejdź do zadania 1", exact: true }).press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Wpuść boty w pliku robots.txt" })).toBeVisible();
    await menu(page).getByRole("link", { name: /^Zadania/ }).press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Zadania", exact: true })).toBeVisible();
    await main.getByRole("link", { name: /^Zamknięte/ }).press("Enter");
    await expect(main.getByRole("listitem").filter({ hasText: "/kontakt" })).toContainText("Podstrona znika w styczniu");

    // What left the overview has a place of its own.
    await menu(page).getByRole("link", { name: "Skąd są dane", exact: true }).press("Enter");
    await expect(main.getByRole("heading", { name: "Teraz w tle", exact: true })).toBeVisible();
    await home();
    await main.getByRole("link", { name: "Pobierz raport PDF", exact: true }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/runs/${runId}$`));
  } finally {
    remove(prefix);
  }
});

test("each state of the overview says what it is and shows no half of a measurement", async ({ browser }) => {
  test.setTimeout(240_000);
  const prefix = newPrefix();
  try {
    const member = createMember("overviewstates", "member");
    const host = (name: string) => `${prefix}-${name}.example`;
    /** A repeated measurement of no step, so that no worker takes it up. */
    const again = (siteId: string, status: string) => sql(`insert into run (site_id, kind, status, question_set_id, started_at) select '${siteId}', 'cycle', '${status}', id, now() from question_set where site_id = '${siteId}'`);
    const thin = createAuditedSite(host("few"));
    readAudited(thin, 1);
    const [before, running, broke, part, few, never, unscored, idle] = [createSite(host("before")), ...["running", "broke", "part"].map((name) => measured(host(name))), thin, measured(host("never"), { way: NEVER }), measured(host("unscored")), measured(host("idle"))].map((one) => (typeof one === "string" ? one : one.siteId));
    again(running, "running");
    // The website as its source shows that the one answer to a buying question means this firm.
    sql(`insert into answer_source (answer_id, position, url, host, cited) select id, 2, 'https://${host("few")}/', '${host("few")}', true from answer where site_id = '${few}'`);
    again(broke, "failed");
    // It can be started again only while the measurement repeats itself.
    sql(`update site set measure_since = now() where id = '${broke}'; insert into run_step (run_id, position, key, platform, status, done, total, error_code) select id, 0, 'ask_chatgpt', 'ChatGPT', 'failed', 2, 6, 'timeout' from run where site_id = '${broke}' and status = 'failed'`);
    sql(`set session_replication_role = replica; delete from answer_reading where id in (select id from answer_reading where site_id = '${part}' and jsonb_array_length(recommended) = 2 order by id limit 7); set session_replication_role = origin;
      update run_score set score = null, stages = jsonb_set(jsonb_set(stages, '{4,points}', 'null'), '{4,verdict}', 'null'), gate = '["stage_5_unread"]' where site_id = '${unscored}';
      update task set state = 'dismissed' where site_id = '${idle}' and state = 'open'`);
    const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce" });
    await signIn(page, member, { path: `/sites/${before}` });
    const [main, conclusion, funnel] = [page.getByRole("main"), page.getByTestId("conclusion"), page.getByTestId("answer-funnel")];
    const recommended = figure(page, "Polecenia");
    const STATES: [string, string, () => Promise<void>][] = [
      ["before", before, async () => {
        await expect(page.getByTestId("next-step")).toBeVisible();
        for (const none of [main.locator("[role=group]"), funnel, conclusion]) await expect(none).toHaveCount(0);
      }],
      ["running", running, async () => {
        await expect(conclusion).toHaveText("Trwa nowy pomiar. Liczby są z poprzedniego.");
        await expect(recommended).toContainText(/21 z\s47/);
        await expect(funnel.getByRole("listitem")).toHaveCount(4);
      }],
      ["broke", broke, async () => {
        await expect(conclusion).toHaveText("Asystenci polecają firmę w 21 z 47 odpowiedzi zakupowych.");
        // What broke stands in the status line, with the one way to start it again, and the map under the figures.
        await expect(page.getByTestId("site-status")).toContainText("Wymaga Ciebie");
        await expect(main.getByRole("button", { name: "Uruchom ponownie", exact: true })).toHaveCount(1);
        await expect(recommended).toContainText(/21 z\s47/);
      }],
      ["part", part, async () => {
        await expect(recommended).toContainText(/ z\s4\d/);
        await expect(funnel.getByRole("listitem")).toHaveCount(4);
      }],
      ["few", few, async () => {
        await expect(recommended).toContainText("—");
        await expect(recommended).not.toContainText("0");
        await expect(conclusion).toHaveText("Za mało odpowiedzi, by powiedzieć, jak często asystenci polecają firmę.");
        await expect(funnel).toContainText("Za mało odpowiedzi, żeby narysować drogę do polecenia.");
        await expect(funnel.getByRole("listitem")).toHaveCount(0);
      }],
      ["never", never, async () => {
        await expect(recommended).toContainText(/0 z\s48/);
        await expect(funnel).toContainText("Firma nie pada w żadnej z 48 przeczytanych odpowiedzi zakupowych.");
      }],
      ["unscored", unscored, async () => {
        await expect(figure(page, "Wynik strony")).toContainText("—");
        await expect(figure(page, "Wynik strony")).toContainText("Nie policzono");
      }],
      ["idle", idle, async () => {
        await expect(page.getByTestId("do-now")).toContainText("Nie masz teraz zadań");
        expect(await primaries(page)).toEqual([]);
      }],
    ];
    for (const [state, siteId, holds] of STATES)
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/sites/${siteId}`);
        // What is streamed in stands hidden in the page first.
        await expect(page.getByTestId("next-step")).toBeVisible();
        await test.step(`${state} at ${width} px`, holds);
        await shot(page, `overview-state-${state}-${width}-pl-PL-light`);
        expect((await primaries(page)).length, state).toBeLessThanOrEqual(1);
        expect(await sideways(page), state).toBe(0);
        expect(await wcagViolations(page), state).toEqual([]);
      }
  } finally {
    remove(prefix);
  }
});

for (const [locale, colorScheme] of [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const)
  test(`the overview and the tasks pass axe and never scroll sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(180_000);
    const prefix = newPrefix();
    try {
      const member = createMember("overviewlooks", "member");
      const { siteId } = measured(`${prefix}.example`, { isRepeated: true });
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, member, { path: `/sites/${siteId}` });
      for (const [state, path, shown] of [["overview", "", "site-result"], ["tasks", "/tasks", "tasks-list"], ["tasks-stage", "/tasks?stage=3", "tasks-stage"], ["tasks-kind", "/tasks?kind=description", "tasks-list"], ["tasks-closed", "/tasks?list=closed", "tasks-list"]])
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${siteId}${path}`);
          // What is streamed in stands hidden in the page first.
          await expect(page.getByTestId(shown).filter({ visible: true })).toBeVisible();
          const at = `${state}-${width}-${locale}-${colorScheme}`;
          expect(await sideways(page), at).toBe(0);
          if (width === 320) continue;
          expect(await wcagViolations(page), at).toEqual([]);
          await shot(page, at);
          // What is closed is read too, the first kind of issue as a picture of its own.
          if (state === "tasks") {
            await page.getByTestId("tasks-list").locator("summary").first().click();
            await shot(page, `tasks-open-${width}-${locale}-${colorScheme}`);
          }
          await unfoldAll(page);
          expect(await sideways(page), `${at}, opened`).toBe(0);
          expect(await wcagViolations(page), `${at}, opened`).toEqual([]);
          if (state === "overview") await shot(page, `overview-open-${width}-${locale}-${colorScheme}`);
        }
    } finally {
      remove(prefix);
    }
  });
