import type { Page } from "@playwright/test";
import { createMember, expect, menu, newUserPage, signIn, sql, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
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

const DAY = "(now() at time zone 'Europe/Warsaw')::date";
/** The score of a point zero, without which the overview has no figure at all. */
const scored = (siteId: string, runId: string) =>
  sql(`insert into run_score (site_id, run_id, version, rules_version, score, bottleneck, stages, gate, inputs) values ('${siteId}', '${runId}', 1, 4, 61, null, '${JSON.stringify([1, 2, 3, 4, 5].map((stage) => ({ stage, points: 2, verdict: "partial", decided: [], missing: [], unread: [] })))}', '[]', '{"citedOn":0}')`);
/** Forty days of readings with point zero 28 days ago: one phrase left the first ten, one came in, one shows two pages in turn, one has a day that failed, one has too few days. */
function followed(host: string) {
  const id = approved(host);
  const runId = crypto.randomUUID();
  sql(`insert into run (id, site_id, kind, status, created_at) values ('${runId}', '${id}', 'point_zero', 'done', now() - interval '28 days');
    insert into topic_answer (run_id, topic_id, state, missing, model, prompt_version) select '${runId}', id, 'no', 'no_fact', 'example/reader', 1 from topic where site_id = '${id}';
    insert into page (site_id, address, kind, studied) values ('${id}', '/oferta', 'offer', true);
    insert into site_change (site_id, at, field, before, after, planned) values ('${id}', now() - interval '20 days', 'title', 'Stary', 'Nowy', false);
    insert into google_source (site_id, kind, data_property) values ('${id}', 'gsc', 'sc-domain:${host}');
    insert into search_row (site_id, day, scope, grain, keys, clicks, impressions, position) select '${id}', ${DAY} - d, 'all', 'total', '[]', 9, 90, 5 from generate_series(3, 40) d;
    insert into search_row (site_id, day, scope, grain, keys, clicks, impressions, position) select '${id}', ${DAY} - d, 'all', 'query', '["młynek do kawy"]', 2, 1250, 5 from generate_series(3, 40) d;
    with p as (insert into phrase (site_id, text, country, language, origin, service, topic_id) select '${id}', t, 'PL', 'pl', 'idea', s, case when t like 'n%' then (select id from topic where site_id = '${id}' and key = 'k1') end from (values ('naprawa ekspresu ciśnieniowego do kawy kraków', 'naprawa'), ('młynek do kawy', null), ('serwis ekspresów', 'naprawa'), ('dostawa kawy', null), ('przegląd ekspresu', 'przegląd')) v (t, s) returning id, text),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by, added_at) select id, '${id}', case when text like 'm%' then 'advice' else 'offer' end, 'Kraków', 9000002, true, false, (select id from "user" limit 1), now() - interval '60 days' from p returning id, phrase_id),
      r as (insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, in_pack, problem, depth)
        select f.id, '${id}', 'google', ${DAY} - d,
          case when p.text like 'n%' then case when d < 14 then 15 else 5 end when p.text like 'm%' then case when d < 16 then 3 else 12 end when p.text like 's%' then 2 when p.text like 'd%' and d <> 4 then 8 when p.text like 'p%' then 9 end,
          case when p.text not like 'd%' or d <> 4 then 'https://${host}/' end || case when p.text like 's%' and d = 2 then 'blog/jak-czesto-serwisowac-ekspres-cisnieniowy' else 'oferta' end, '{}', case when p.text like 'd%' and d = 4 then null else false end,
          case when p.text like 'd%' and d = 4 then 'cut_short' end, case when p.text like 'd%' and d = 4 then 7 else 20 end
        from f join p on p.id = f.phrase_id cross join generate_series(0, 39) d where (p.text not like 'p%' or d in (0, 1, 2)) and d <> 9)
    insert into finding (site_id, run_id, stage, strength, receiver, code, details, evidence, tool, measured_at, parameters, raw_response_id)
      select '${id}', '${runId}', 2, 'medium', 'input', 'pages_compete', jsonb_build_object('followedId', f.id, 'phrase', p.text, 'topicId', null, 'how', 'returned', 'days', 13, 'pages', jsonb_build_array('https://${host}/oferta', 'https://${host}/blog/jak-czesto-serwisowac-ekspres-cisnieniowy')), 'confirmed', 'google_results', now(), '{}', gen_random_uuid()
      from f join p on p.id = f.phrase_id where p.text like 's%'`);
  scored(id, runId);
  return { id, runId };
}
/** The same firm serves a city, so three of its phrases are read in Maps too: one came into the first three, one left the first ten, one has a day that failed. */
function onMaps(id: string) {
  sql(`update site set business_type = 'local_service' where id = '${id}';
    update followed_phrase f set on_maps = true from phrase p where p.id = f.phrase_id and p.site_id = '${id}' and left(p.text, 1) in ('n', 's', 'd');
    insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, problem, depth)
      select f.id, '${id}', 'maps', ${DAY} - d, case when gap then null when p.text like 's%' then case when d < 14 then 2 else 6 end when p.text like 'n%' then case when d < 14 then 14 else 3 end else 1 end,
        case when not gap then 'https://www.google.com/maps?cid=1000000000000000001' end, '{}', case when gap then 'cut_short' end, case when gap then 12 else 40 end
      from followed_phrase f join phrase p on p.id = f.phrase_id cross join generate_series(0, 39) d cross join lateral (select p.text like 'd%' and d = 0 as gap) g where f.site_id = '${id}' and f.on_maps`);
}
const phraseId = (siteId: string, text: string) => sql(`select f.id from followed_phrase f join phrase p on p.id = f.phrase_id where p.site_id = '${siteId}' and p.text like '${text}%'`);

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:positions [G.1] [G.2] phrases are proposed, approved by keyboard, read the same day, added and stopped", async ({ page }) => {
  test.setTimeout(300_000);
  await connected(page);
  const id = firm();
  await page.goto(`/sites/${id}`);
  await menu(page).getByRole("link", { name: "Google", exact: true }).click();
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
  await unfold(page, "Where these numbers come from");
  await expect(page.getByTestId("phrases-read")).toContainText("Read today: 2 of 4.");
  await expect(row(page, "naprawa ekspresu kraków")).toContainText("1–3");
  await expect(row(page, "naprawa ekspresu kraków")).toContainText("Days collected: 1 of 7");
  // Three places were read and the website is in none: that is not "not found".
  await expect(row(page, "młynek do kawy")).toContainText("No reading on ");
  await expect(row(page, "młynek do kawy")).not.toContainText("21+");
  // The reason stands in the sheet of the phrase.
  await row(page, "młynek do kawy").getByRole("link", { name: "młynek do kawy" }).click();
  await expect(page.getByRole("dialog")).toContainText("no reading, the answer ended before place 20. Places read: 3.");
  await expect(page.getByRole("dialog")).not.toContainText("21+");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.locator("#read-figure-phrase_position").click();
  await expect(page.getByTestId("figure-rows")).toContainText("place 2");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("figure-rows")).toHaveCount(0);

  await unfold(page, "Add a phrase");
  await page.getByRole("combobox", { name: "Phrase to add" }).click();
  await page.getByPlaceholder("Search").fill("serwis");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(row(page, "serwis ekspresów")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Phrase to add" })).toBeFocused();
  await row(page, "serwis ekspresów").getByRole("link", { name: "serwis ekspresów" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stop following: serwis ekspresów" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop following" }).click();
  // The sheet goes with its phrase.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "serwis ekspresów")).toHaveCount(0);

  // The automatic reading is turned off beside its cost, and the screen of the phrases says so.
  await page.goto(`/sites/${id}/cost`);
  const automatic = page.getByRole("switch", { name: "Read the followed phrases automatically" });
  await expect(automatic).toBeChecked();
  await automatic.focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("readings-card")).toContainText("have been off since");
  await page.goto(`/sites/${id}/google`);
  await expect(page.getByTestId("positions-headline")).toContainText("Automatic readings have been off since");

  sql(`insert into run (site_id, kind, status) values ('${id}', 'point_zero', 'done')`);
  await page.reload();
  await row(page, "młynek do kawy").getByRole("link", { name: "młynek do kawy" }).click();
  await expect(page.getByRole("dialog")).toContainText("point zero list");
  await expect(page.getByRole("dialog").getByRole("button", { name: /^Stop following/ })).toHaveCount(0);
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

test("[G.3] [G.4] [G.6] [D.2] the history of a phrase is opened, filtered and joined with a question by keyboard, and other screens show it", async ({ page }) => {
  test.setTimeout(120_000);
  const { id, runId } = followed("wzor.example");
  await signIn(page, createMember("positions"));
  await page.goto(`/sites/${id}`);
  const link = page.getByRole("main").getByRole("link", { name: "Google top 10, 3 of 4, where this number comes from", exact: true });
  await expect(link).toBeVisible();
  await unfold(page, "Where these numbers come from");
  const figure = page.getByTestId("google-figure").filter({ visible: true });
  for (const said of ["3 of 4", "Lasting changes: 1 higher, 1 lower."]) await expect(figure).toContainText(said);
  // The figure leads to the page "Google", which has the rest.
  await link.press("Enter");
  await expect(page.getByRole("dialog").getByTestId("figure-rows")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/sites/${id}/google\\?figure=phrases_first_ten$`));
  await expect(page.getByRole("dialog")).toContainText("Lasting changes: 1 higher, 1 lower. Not counted, without enough readings: 1.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("positions-headline")).toContainText("compared with point zero of");
  // What left the first ten stands first.
  const left = positions(page).getByRole("row").filter({ has: page.getByRole("rowheader"), visible: true }).first();
  await expect(left).toContainText("Out of the first ten since");
  await left.getByRole("link", { name: /^naprawa ekspresu/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("lower");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(page.getByTestId("positions-headline")).toContainText("3 of 4");
  await expect(row(page, "przegląd ekspresu")).toContainText("Days collected: 3 of 7");
  await expect(row(page, "młynek do kawy")).toContainText("35,000");
  await expect(row(page, "dostawa kawy")).toContainText("no data");
  await expect(row(page, "dostawa kawy")).toContainText("no lasting change");

  await page.getByRole("combobox", { name: "Question of customers" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "All" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "no question assigned" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, "naprawa ekspresu")).toHaveCount(0);
  await row(page, "serwis ekspresów").getByRole("link", { name: "serwis ekspresów" }).focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByTestId("rivals")).toContainText("Google switched from one page to the other and back");
  await expect(sheet).toContainText("we do not know");
  await sheet.getByRole("combobox", { name: "Question the phrase belongs to" }).focus();
  await page.keyboard.press("Enter");
  await page.getByPlaceholder("Search").fill("odkamieniać");
  await page.keyboard.press("Enter");
  // The list that closes gives the focus back first.
  await expect(sheet.getByRole("combobox", { name: "Question the phrase belongs to" })).toBeFocused();
  await sheet.getByRole("button", { name: "Assign" }).focus();
  await page.keyboard.press("Enter");
  await expect(toast(page, "The phrase is assigned to the question.")).toBeVisible();
  expect(sql(`select t.key from phrase p join topic t on t.id = p.topic_id where p.site_id = '${id}' and p.text = 'serwis ekspresów'`)).toBe("k2");

  await page.goto(`/sites/${id}/google`);
  await page.locator("#read-figure-phrases_first_ten").first().click();
  await expect(page.getByTestId("figure-rows")).toContainText("11–20");
  await page.goto(`/sites/${id}/questions`);
  await expect(page.getByRole("row").filter({ hasText: "Jak często odkamieniać ekspres?" }).filter({ hasText: "1 of 1 phrases in the first ten" })).toBeVisible();
  await page.goto(`/sites/${id}/runs/${runId}`);
  await expect(page.getByTestId("report-positions")).toContainText("2 of 4");
  await page.goto(`/sites/${id}/google?page=/oferta`);
  await expect(page.getByTestId("page-phrases")).toContainText("serwis ekspresów");
});

test("[G.5] a firm that serves a city is read in Maps by its listing, a phrase opens who is above, and without the city Maps are gone", async ({ page }) => {
  test.setTimeout(300_000);
  await connected(page);
  const id = firm();
  sql(`update site set business_type = 'local_service' where id = '${id}'`);
  await page.goto(`/sites/${id}/google`);
  await expect(positions(page)).toBeVisible();
  await expect(page.getByTestId("maps")).toHaveCount(0);
  await positions(page).getByRole("button", { name: "Propose phrases" }).click();
  await page.getByRole("button", { name: "Follow the chosen phrases" }).click();
  const maps = page.getByTestId("maps");
  await page.getByRole("navigation", { name: "Results and Maps" }).getByRole("link", { name: "Maps", exact: true }).press("Enter");
  await expect(positions(page)).toHaveCount(0);
  await expect(maps).toContainText("Maps show different firms depending on where the customer stands.");
  await expect.poll(() => sql(`select count(*) from run where site_id = '${id}' and kind = 'positions'`), { timeout: 60_000 }).toBe("1");
  await ended(id);
  await page.reload();
  // Only phrases of the offer.
  await expect(maps.getByRole("rowheader")).toHaveCount(4);
  await unfold(page, "Where these numbers come from");
  await expect(page.getByTestId("maps-read")).toContainText("Read today: 4 of 4.");
  const found = maps.getByRole("row").filter({ hasText: "naprawa ekspresu kraków" });
  await expect(found).toContainText("Days collected: 1 of 7");
  await expect(found).toContainText("1–3");
  await found.getByRole("link", { name: "naprawa ekspresu kraków" }).focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByTestId("maps-above").getByRole("link")).toHaveText([/^Serwis Rywal/]);
  // The link to the counted listing carries its name, so that a member can see it is theirs.
  await expect(sheet.locator('a[href="https://www.google.com/maps?cid=1000000000000000001"]')).toHaveText(/\S/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(found.getByRole("link")).toBeFocused();
  await page.locator("#read-figure-maps_position").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("figure-rows").getByRole("rowheader")).toHaveCount(4);
  await page.keyboard.press("Escape");
  scored(id, sql(`insert into run (site_id, kind, status) values ('${id}', 'point_zero', 'done') returning id`));
  await page.goto(`/sites/${id}`);
  await unfold(page, "Where these numbers come from");
  await expect(page.getByTestId("maps-figure")).toContainText("Phrases in the first three of Maps");

  sql(`update site set city = null, location_code = null where id = '${id}'`);
  await page.reload();
  await unfold(page, "Where these numbers come from");
  await expect(page.getByTestId("google-figure")).toBeVisible();
  await expect(page.getByTestId("maps-figure")).toHaveCount(0);
  await page.goto(`/sites/${id}/google`);
  await expect(positions(page)).toBeVisible();
  await expect(maps).toHaveCount(0);
});

test("every state reads well in both languages and themes, on a phone and a large screen", async ({ browser }) => {
  test.setTimeout(900_000);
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
  const { id, runId } = followed("studio.example");
  Object.assign(states, { history: `/sites/${id}/google`, sheet: `/sites/${id}/google?phrase=${phraseId(id, "serwis")}`, first: `/sites/${id}`, map: `/sites/${id}/questions`, report: `/sites/${id}/runs/${runId}`, page: `/sites/${id}/google?page=/oferta` });
  const { id: local, runId: zero } = followed("ogrody.example");
  onMaps(local);
  sql(`update site set auto_paused_at = now() where id = '${local}'`);
  // Nothing says which listing is its own.
  const unlisted = approved("skrypt.example");
  sql(`update site set business_type = 'local_service' where id = '${unlisted}';
    with p as (insert into phrase (site_id, text, country, language, origin) values ('${unlisted}', 'projekt logo', 'PL', 'pl', 'idea') returning id),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by) select id, '${unlisted}', 'offer', 'Kraków', 9000002, true, true, (select id from "user" limit 1) from p),
      r as (insert into run (site_id, kind, status) values ('${unlisted}', 'positions', 'done') returning id)
    insert into run_step (run_id, position, key, status, error_code, finished_at) select id, 1, 'read_maps', 'done', 'no_listing', now() from r`);
  Object.assign(states, { maps: `/sites/${local}/google?surface=maps`, mapsUnlistedFigure: `/sites/${unlisted}/google?figure=maps_position`, mapsSheet: `/sites/${local}/google?maps=${phraseId(local, "serwis")}`, mapsFigure: `/sites/${local}/google?figure=maps_first_three`, mapsFirst: `/sites/${local}`, mapsReport: `/sites/${local}/runs/${zero}`, mapsUnlisted: `/sites/${unlisted}/google?surface=maps`, paused: `/sites/${local}/cost` });
  const seen: Record<string, string> = { choose: "phrase-chooser", first: "google-figure", map: "question-map", report: "report-positions", sheet: "rivals", page: "page-phrases", maps: "maps", mapsSheet: "maps-above", mapsFigure: "figure-rows", mapsFirst: "maps-figure", mapsReport: "report-maps", mapsUnlisted: "no-listing", mapsUnlistedFigure: "figure-rows", paused: "readings-card" };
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
          // A page still streaming in holds a second, hidden copy for a moment.
          if (state === "first" || state === "mapsFirst") {
            await expect(page.getByTestId("freshness")).toBeVisible();
            await unfoldAll(page);
          }
          await expect(page.getByTestId(seen[state] ?? "positions").filter({ visible: true }).first()).toBeVisible();
          if (state === "figure") await expect(page.getByTestId("figure-rows")).toBeVisible();
          const at = `${state} ${width} ${locale} ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBeLessThanOrEqual(0);
          expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        }
      await page.context().close();
    }
});
