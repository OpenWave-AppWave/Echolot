import { randomBytes, randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { createMember, createSite, expect, menu, newUserPage, primaries, signIn, sql, steps, test, toast, unfold, wcagViolations } from "./fixtures";
import { approved, createAuditedSite, readAudited } from "./invented";

// Everything here is put in the database, so that it runs beside the other specs: no tool, no fake server, no finished run.
const newPrefix = () => `e2e-nav-${randomBytes(4).toString("hex")}`;
const remove = (prefix: string) => sql(`delete from site where host like '${prefix}%'`);

const LOOKS = [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const;
type Locale = (typeof LOOKS)[number][0];
/** Every item of the menu of a site, with the address after the one of the site. */
const PAGES = [
  ["", "Overview", "Przegląd"],
  ["/tasks", "Tasks", "Zadania"],
  ["/changes", "Changes and alerts", "Zmiany i alerty"],
  ["/ai", "What AI says", "Co mówi AI"],
  ["/google", "Google", "Google"],
  ["/questions", "Questions", "Pytania"],
  ["/topics", "New topics", "Nowe tematy"],
  ["/competitors", "Competitors", "Konkurencja"],
  ["/traffic", "Traffic and bots", "Ruch i boty"],
  ["/facts", "Facts", "Fakty"],
  ["/connect", "Connections", "Połączenia"],
  ["/guides", "Tutorials", "Samouczki"],
  ["/data", "Where the data comes from", "Skąd są dane"],
  ["/cost", "Cost and rhythm", "Koszt i rytm"],
  ["/settings", "Settings", "Ustawienia"],
] as const;
type Pages = readonly (typeof PAGES)[number][];
const without = (pages: Pages, ...paths: string[]) => pages.filter(([path]) => !paths.includes(path));
/** While audit zero runs, before it starts, and before the profile is confirmed: only what has something to show. */
const AUDIT = without(PAGES, "/tasks", "/changes", "/topics", "/competitors");
const CONFIRMED = without(AUDIT, "/ai", "/questions", "/connect");
const UNCONFIRMED = without(CONFIRMED, "/google", "/traffic", "/facts");
const said = (locale: Locale, en: string, pl: string) => (locale === "pl-PL" ? pl : en);

/** An item by its label, whatever it says of its count. */
const item = (page: Page, label: string) => menu(page).getByRole("link", { name: new RegExp(`^${label}(,| \\d|$)`) });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** One h1, the title in the browser and the one current item, or none for a step of setting up. */
async function isOpen(page: Page, { h1, of, current }: { h1: string; of?: string; current: string | null }) {
  await expect(page.locator("h1")).toHaveText([h1]);
  await expect(page).toHaveTitle([h1, of, "Echolot"].filter(Boolean).join(", "));
  await expect(menu(page).locator("[aria-current=page]")).toHaveCount(current === null ? 0 : 1);
  if (current !== null) await expect(item(page, current)).toHaveAttribute("aria-current", "page");
}
/** Every one of these pages of the site is in the menu once, under its label, and nothing else is. */
async function holdsAll(page: Page, siteId: string, locale: Locale, pages: Pages = PAGES) {
  await expect(menu(page).getByRole("link")).toHaveCount(pages.length);
  for (const [path, en, pl] of pages) await expect(item(page, said(locale, en, pl))).toHaveAttribute("href", `/sites/${siteId}${path}`);
}

const isAtMostOne = async (page: Page, at: string) => {
  const main = await primaries(page);
  expect(main.length, `${at}: ${main}`).toBeLessThanOrEqual(1);
};
const unconfirmed = (host: string) => sql(`insert into site (host, display_url) values ('${host}', 'https://${host}') returning id`);
/** An audit zero that nobody scored. Of no step, so that no worker takes it up. */
const pointZero = (siteId: string, status = "done") => sql(`insert into run (site_id, kind, status) values ('${siteId}', 'point_zero', '${status}')`);
/** Next to the two tasks of an audited site: 30 more to do, two that wait because the content cannot be read, and one that is closed. */
const manyTasks = (siteId: string, runId: string) =>
  sql(`update run_score set stages = jsonb_set(jsonb_set(stages, '{2,points}', '0'), '{2,verdict}', '"gap"') where site_id = '${siteId}';
    insert into task (site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, state)
      select '${siteId}', 'title', '/oferta/' || i, case when i in (31, 32) then 4 else 3 end, 'medium', 2, 's', 'us', 'content', 'F5', false, '[]', '${runId}', case i when 33 then 'dismissed' else 'open' end from generate_series(1, 33) i`);

/** A site whose pages name two phone numbers, as a recognition leaves it. */
function contradictory(host: string) {
  const [siteId, runId, home, contact] = [createSite(host), randomUUID(), randomUUID(), randomUUID()];
  const phones = [{ id: randomUUID(), page: home, address: "/", value: "+48 600 100 200" }, { id: randomUUID(), page: contact, address: "/kontakt", value: "+48 600 100 300" }];
  const details = { subject: null, sides: phones.map(({ id, address, value }) => ({ factId: id, address, value, read: true })) };
  sql(`insert into page (id, site_id, address) values ('${home}', '${siteId}', '/'), ('${contact}', '${siteId}', '/kontakt');
    insert into run (id, site_id, kind, status, started_at, finished_at) values ('${runId}', '${siteId}', 'recognition', 'done', now(), now());
    insert into run_step (run_id, position, key, status, done, total, started_at, finished_at) values ('${runId}', 0, 'build_register', 'done', 1, 1, now(), now());
    ${phones.map(({ id, page, value }) => `insert into fact (id, site_id, type, value, source, quote, page_id) values ('${id}', '${siteId}', 'phone', '${value}', 'site', 'Telefon ${value}', '${page}');`).join("\n")}
    insert into finding (site_id, run_id, stage, strength, receiver, code, details, evidence, confirmed_by) values ('${siteId}', '${runId}', 4, 'strong', 'task', 'phone_differs', '${JSON.stringify(details)}', 'hypothesis', 'The owner says which one is right');`);
  return siteId;
}

for (const locale of ["en-GB", "pl-PL"] as const)
  test(`[U.9] from every page of a measured site every label of the menu is one press away, and the open page says what it is (${locale})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const prefix = newPrefix();
    const host = `${prefix}.example`;
    try {
      const member = createMember("nav", "member");
      const { siteId, runId, taskId } = createAuditedSite(host);
      const root = `/sites/${siteId}`;
      const page = await newUserPage(browser, { locale });
      await signIn(page, member, { path: root });
      const [overview, tasks, ai, settings] = [PAGES[0], PAGES[1], PAGES[3], PAGES[PAGES.length - 1]].map(([, en, pl]) => said(locale, en, pl));
      const nested = [
        { path: `/tasks/${taskId}`, h1: said(locale, "Give the page a title of its own", "Nadaj podstronie własny tytuł"), current: tasks },
        { path: `/runs/${runId}`, h1: said(locale, "Audit zero", "Audyt zero"), current: overview },
        { path: "/ai/answers", h1: said(locale, "Answers", "Odpowiedzi"), current: ai },
        { path: "/ai/said", h1: ai, current: ai },
        { path: "/ai/cited", h1: ai, current: ai },
        { path: "/profile", h1: said(locale, "Firm", "Firma"), current: settings },
      ];
      // Along the menu, each page from the one before it.
      for (const [path, en, pl] of PAGES) {
        const label = said(locale, en, pl);
        await item(page, label).press("Enter");
        await expect(page).toHaveURL(new RegExp(`${root}${path}$`));
        await isOpen(page, { h1: label, of: host, current: label });
        await expect(page.getByRole("main").getByText(host, { exact: true }).first()).toBeVisible();
        await holdsAll(page, siteId, locale);
        await isAtMostOne(page, label);
      }
      // From a page that is not in the menu too.
      for (const [i, { path, h1, current }] of nested.entries()) {
        await page.goto(root + path);
        await isOpen(page, { h1, of: host, current });
        await holdsAll(page, siteId, locale);
        await isAtMostOne(page, h1);
        const [to, en, pl] = PAGES[i];
        await item(page, said(locale, en, pl)).press("Enter");
        await expect(page).toHaveURL(new RegExp(`${root}${to}$`));
        await isOpen(page, { h1: said(locale, en, pl), of: host, current: said(locale, en, pl) });
      }
      // The answers are reached from what the assistants say, with how many of them there are.
      await page.goto(`${root}/ai`);
      await page.getByRole("main").getByRole("link", { name: said(locale, "Answers: 2 of 7", "Odpowiedzi: 2 z 7"), exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${root}/ai/answers$`));
      // What is painted is what was counted above: the next step is the one button of the overview.
      await page.goto(root);
      await expect(page.getByTestId("next-step")).toBeVisible();
      expect(await primaries(page)).toEqual([said(locale, "Go to task 1", "Przejdź do zadania 1")]);
    } finally {
      remove(prefix);
    }
  });

test("[U.9] while a site is set up the menu has what there is to show, and the steps lead to what is missing", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  const REST = "The rest of the menu appears when there is something to show.";
  try {
    const siteId = unconfirmed(host);
    const root = `/sites/${siteId}`;
    const page = await newUserPage(browser);
    await signIn(page, createMember("navsetup", "member"), { path: root });
    const step = (name: string) => steps(page).getByRole("link", { name, exact: true });
    const states = (...said: RegExp[]) => expect(steps(page).getByRole("listitem")).toHaveText(said);
    const rest = page.getByText(REST, { exact: true }).filter({ visible: true });
    for (const [path, label] of UNCONFIRMED) {
      await item(page, label).press("Enter");
      await expect(page).toHaveURL(new RegExp(`${root}${path}$`));
      await isOpen(page, { h1: label, of: host, current: label });
      await holdsAll(page, siteId, "en-GB", UNCONFIRMED);
      await states(/^1 ?Website ?done$/, /^2 ?Firm$/, /^3 ?Data$/, /^4 ?Questions$/);
      await expect(rest).toHaveCount(1);
      await isAtMostOne(page, label);
    }
    // Before the profile is confirmed it is the only step to open.
    await expect(steps(page).getByRole("link")).toHaveText(["Firm"]);
    await step("Firm").press("Enter");
    await expect(page).toHaveURL(new RegExp(`${root}/profile$`));
    await isOpen(page, { h1: "Firm", of: host, current: null });
    await expect(step("Firm")).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("Brand", { exact: true })).toBeVisible();
    await isAtMostOne(page, "the profile");
    await page.goto(`${root}/connect`);
    await expect(page).toHaveURL(new RegExp(`${root}/profile$`));

    // Confirmed, and Google waits: that stops nobody from the questions.
    sql(`update site set brand = 'Example', country = 'PL', language = 'pl', confirmed_at = now() where id = '${siteId}'`);
    await page.goto(`${root}/profile`);
    await isOpen(page, { h1: "Firm", of: host, current: null });
    await expect(page.getByRole("main").getByText("The profile is saved.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "settings of the site" })).toHaveAttribute("href", `${root}/settings`);
    expect(await primaries(page)).toEqual(["Next: connect data"]);
    await states(/^1 ?Website ?done$/, /^2 ?Firm ?done$/, /^3 ?Data$/, /^4 ?Questions$/);
    for (const [name, path, h1] of [["Questions", "/questions", "Questions"], ["Data", "/connect", "Connections"]]) {
      await step(name).press("Enter");
      await expect(page).toHaveURL(new RegExp(`${root}${path}$`));
      await isOpen(page, { h1, of: host, current: null });
      await expect(step(name)).toHaveAttribute("aria-current", "page");
      await holdsAll(page, siteId, "en-GB", CONFIRMED);
      await isAtMostOne(page, h1);
    }
    // The map is one click away from a step, in the menu and in the sentence of the site.
    for (const from of [menu(page), page.getByTestId("site-status")]) {
      await page.goto(`${root}/questions`);
      await from.getByRole("link", { name: "Where the data comes from", exact: true }).click();
      await isOpen(page, { h1: "Where the data comes from", of: host, current: "Where the data comes from" });
    }
    sql(`insert into site_source (site_id, kind, state) values ('${siteId}', 'gsc', 'needs_attention') on conflict (site_id, kind) do update set state = excluded.state`);
    await page.reload();
    await expect(steps(page).getByRole("listitem").nth(2)).toHaveText(/^3 ?Data ?needs attention$/);

    // The rail and a phone have no room for the steps, so they stand above the page.
    await expect(page.getByRole("complementary").getByRole("list", { name: "Steps of adding a site" })).toBeVisible();
    await expect(steps(page)).toHaveCount(1);
    const above = page.getByRole("main").getByRole("list", { name: "Steps of adding a site" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(above).toBeVisible();
    await expect(steps(page)).toHaveCount(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(above).toBeHidden();
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(above).toBeVisible();
    await expect(steps(page)).toHaveCount(1);
    await expect(rest).toHaveCount(1);

    // A site that is not added yet has the same steps and no menu to wait for.
    await page.goto("/sites/new");
    await states(/^1 ?Website$/, /^2 ?Firm$/, /^3 ?Data$/, /^4 ?Questions$/);
    await expect(steps(page).locator("[aria-current=step]")).toHaveText(/Website$/);
    await expect(steps(page).getByRole("link")).toHaveCount(0);
    await expect(rest).toHaveCount(0);
  } finally {
    remove(prefix);
  }
});

test("the tasks are in the menu once audit zero came to an end or waits for a person, and until then a sentence says when", async ({ browser }) => {
  test.setTimeout(60_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    // Its questions are approved by a member, so there has to be one.
    const member = createMember("navaudit", "member");
    const siteId = approved(host);
    const root = `/sites/${siteId}`;
    pointZero(siteId, "queued");
    sql(`update run set question_set_id = (select id from question_set where site_id = '${siteId}') where site_id = '${siteId}'`);
    const page = await newUserPage(browser);
    await signIn(page, member, { path: root });
    const later = page.getByText("Tasks appear here after audit zero.", { exact: true }).filter({ visible: true });
    for (const status of ["queued", "running", "waiting", "failed", "partial"]) {
      const isUnderWay = status === "queued" || status === "running";
      sql(`update run set status = '${status}' where site_id = '${siteId}' and kind = 'point_zero'`);
      await page.goto(root);
      await expect(page.locator("h1")).toHaveText(["Overview"]);
      await holdsAll(page, siteId, "en-GB", isUnderWay ? AUDIT : PAGES);
      await expect(later, status).toHaveCount(isUnderWay ? 1 : 0);
      await expect(steps(page), status).toHaveCount(0);
      await expect(page.getByText("The rest of the menu appears when there is something to show.")).toHaveCount(0);
      await isAtMostOne(page, status);
      if (isUnderWay) continue;
      // Nobody has scored it: no list, no count, and what comes next.
      await item(page, "Tasks").click();
      await isOpen(page, { h1: "Tasks", of: host, current: "Tasks" });
      await expect(page.getByTestId("tasks-before")).toContainText("Tasks appear here once audit zero is scored.");
      await expect(page.getByTestId("tasks-before").getByTestId("next-step")).toBeVisible();
      await expect(page.getByTestId("tasks-list")).toHaveCount(0);
      await isAtMostOne(page, `the tasks, ${status}`);
    }
    // One that failed before any answer arrived still shows that nothing was collected.
    sql(`update run set status = 'failed' where site_id = '${siteId}' and kind = 'point_zero'`);
    await item(page, "What AI says").click();
    await page.getByRole("main").getByRole("link", { name: /^Answers: 0 of [1-9]\d*$/ }).click();
    await expect(page).toHaveURL(new RegExp(`${root}/ai/answers$`));
    await isOpen(page, { h1: "Answers", of: host, current: "What AI says" });
  } finally {
    remove(prefix);
  }
});

test("every task is in one list, tasks of one kind are one row, and the count of the menu follows a task that is dismissed", async ({ browser }) => {
  test.setTimeout(60_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const member = createMember("navtasks", "member");
    const { siteId, runId } = createAuditedSite(host);
    const root = `/sites/${siteId}`;
    const page = await newUserPage(browser);
    await signIn(page, member, { path: `${root}/tasks` });
    const [now, list] = [page.getByTestId("tasks-now"), page.getByTestId("tasks-list")];
    await expect(now.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByTestId("next-step")).toHaveCount(0);
    expect(await primaries(page)).toEqual(["Go to task 1"]);
    await expect(item(page, "Tasks")).toHaveAccessibleName("Tasks 2 tasks for now");

    /** A page that is loaded again forgets this. */
    await page.evaluate(() => void Object.assign(window, { stayed: true }));
    await now.getByRole("listitem").filter({ hasText: "/cennik" }).getByRole("link").press("Enter");
    await isOpen(page, { h1: "Give the page a title of its own", of: host, current: "Tasks" });
    await page.getByRole("button", { name: "This is not for me", exact: true }).press("Enter");
    const dialog = page.getByRole("alertdialog");
    await dialog.getByLabel("Why").fill("The other page is an archive.");
    await dialog.getByRole("button", { name: "This is not for me", exact: true }).press("Enter");
    await expect(toast(page, "Task dismissed")).toBeVisible();
    await expect(item(page, "Tasks")).toHaveAccessibleName("Tasks 1 task for now");
    await page.getByRole("link", { name: "Back to the tasks" }).click();
    await expect(page).toHaveURL(new RegExp(`${root}/tasks$`));
    await expect(now.getByRole("listitem")).toHaveCount(1);
    await list.getByRole("link", { name: /^Closed/ }).click();
    await expect(page).toHaveURL(/\?list=closed$/);
    const closed = list.getByRole("listitem").filter({ hasText: "/cennik" });
    await expect(closed).toContainText("Dismissed");
    await expect(closed).toContainText("Reason: The other page is an archive.");
    expect(await page.evaluate(() => "stayed" in window)).toBe(true);

    // What the menu counts is what stands under Now, however long the queue is.
    manyTasks(siteId, runId);
    await page.goto(root);
    await expect(item(page, "Tasks")).toHaveAccessibleName("Tasks 3 tasks for now");
    await unfold(page, "Why this one");
    await page.getByRole("main").getByRole("link", { name: "Waiting in the queue: 28." }).click();
    await expect(page).toHaveURL(new RegExp(`${root}/tasks$`));
    const rows = list.locator(`a[href^="${root}/tasks/"]`);
    await expect(now.getByRole("listitem")).toHaveCount(3);
    await expect(list.locator("summary")).toHaveCount(1);
    await expect(rows).toHaveCount(10);
    await list.locator("summary").press("Enter");
    await list.getByRole("link", { name: /^All 28/ }).press("Enter");
    await expect(page).toHaveURL(/\?kind=title/);
    await expect(rows).toHaveCount(25);
    await page.getByRole("navigation", { name: "Pages of the list" }).getByRole("link", { name: "Next", exact: true }).click();
    await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(3);
    await page.goto(root);
    await unfold(page, "Why this one");
    await page.getByRole("main").getByRole("link", { name: "On hold: 2" }).click();
    await expect(page).toHaveURL(new RegExp(`${root}/tasks\\?list=held$`));
    await expect(page.getByRole("main")).toContainText("Stages 4 and 5 wait until the website is in Google and lets bots in.");
    await expect(rows).toHaveCount(2);
  } finally {
    remove(prefix);
  }
});

test("what AI says stands on three pages, and the count of its list falls with each statement that is judged", async ({ browser }) => {
  test.setTimeout(60_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const member = createMember("navai", "member");
    const audited = createAuditedSite(host);
    readAudited(audited, 27);
    const root = `/sites/${audited.siteId}`;
    const page = await newUserPage(browser);
    await signIn(page, member, { path: root });
    // The menu counts only what is for now.
    await expect(item(page, "What AI says")).toHaveAccessibleName("What AI says");
    await item(page, "What AI says").press("Enter");
    const views = page.getByRole("main").getByRole("navigation", { name: "What AI says" }).getByRole("link");
    await expect(views).toHaveText(["Whom they recommend", "What they say about the firm", "Whom they cite"]);
    for (const [i, [path, shown]] of [["/ai/said", "claims"], ["/ai/cited", "domains"], ["/ai", "totals"]].entries()) {
      const view = views.nth((i + 1) % 3);
      await view.press("Enter");
      await expect(page).toHaveURL(new RegExp(`${root}${path}$`));
      await isOpen(page, { h1: "What AI says", of: host, current: "What AI says" });
      await expect(view).toHaveAttribute("aria-current", "page");
      await expect(page.getByTestId(shown)).toBeVisible();
      await isAtMostOne(page, path);
    }

    // Every statement that is counted is on one of the pages of the list.
    await views.nth(1).press("Enter");
    const claims = page.getByTestId("claims").locator("tbody").getByRole("row");
    const wrong = page.getByRole("navigation", { name: "Verdict on the statements" }).getByRole("link").first();
    await expect(wrong).toHaveText(/ ?27$/);
    await expect(claims).toHaveCount(25);
    await page.evaluate(() => void Object.assign(window, { stayed: true }));
    await claims.first().getByRole("link", { name: /^Settle: / }).press("Enter");
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: /^Agree: / }).press("Enter");
    await expect(sheet).toContainText("Decided by");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(wrong).toHaveText(/ ?26$/);
    await page.getByRole("navigation", { name: "Pages of the list" }).getByRole("link", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/\/ai\/said\?claims=2$/);
    await expect(claims).toHaveCount(1);
    // The one that was judged left this tab and stands at the end of all of them.
    await page.getByRole("navigation", { name: "Verdict on the statements" }).getByRole("link", { name: /^All/ }).click();
    await expect(page).toHaveURL(/\/ai\/said\?verdict=all$/);
    await page.getByRole("navigation", { name: "Pages of the list" }).getByRole("link", { name: "Next", exact: true }).click();
    await expect(claims).toHaveCount(2);
    await expect(claims.last().getByRole("link", { name: /^Change verdict: / })).toBeVisible();
    expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  } finally {
    remove(prefix);
  }
});

test("addresses from before the menu open the same thing with what they asked for", async ({ browser }) => {
  const prefix = newPrefix();
  try {
    const member = createMember("navold", "member");
    const audited = createAuditedSite(`${prefix}-answers.example`);
    readAudited(audited, 1);
    const { siteId, answerId } = audited;
    const facts = contradictory(`${prefix}-facts.example`);
    const page = await newUserPage(browser);
    await signIn(page, member, { path: `/sites/${siteId}` });
    const sheet = page.getByRole("dialog");

    await page.goto(`/sites/${siteId}/answers?answer=${answerId}&platform=chatgpt`);
    await expect(page).toHaveURL((url) => url.pathname === `/sites/${siteId}/ai/answers` && url.searchParams.get("answer") === answerId && url.searchParams.get("platform") === "chatgpt");
    await expect(sheet.getByText("Polecam Serwis Kowalski.", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/ai/answers\\?platform=chatgpt$`));
    await expect(page.getByLabel("Platform", { exact: true })).toContainText("ChatGPT");

    await page.goto(`/sites/${facts}/settings/facts?page=%2Fkontakt`);
    await expect(page).toHaveURL((url) => url.pathname === `/sites/${facts}/facts` && url.searchParams.get("page") === "/kontakt");
    await expect(page.getByRole("dialog", { name: "/kontakt", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/sites/${facts}/facts$`));
    await isOpen(page, { h1: "Facts", of: `${prefix}-facts.example`, current: "Facts" });

    await page.goto(`/sites/${siteId}/ai/names?show=2`);
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/ai/said\\?show=2$`));
    await expect(page.getByTestId("names")).toContainText("Serwis Kowalski");

    await page.goto(`/sites/${siteId}/ai?figure=domain_answers`);
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/ai/cited\\?figure=domain_answers$`));
    await expect(page.getByRole("dialog", { name: "Answers with this source" })).toContainText("poradnik.example");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/ai/cited$`));
    await isOpen(page, { h1: "What AI says", of: `${prefix}-answers.example`, current: "What AI says" });

    const waiting = unconfirmed(`${prefix}-new.example`);
    await page.goto(`/sites/new?site=${waiting}`);
    await expect(page).toHaveURL(new RegExp(`/sites/${waiting}/profile$`));
    await isOpen(page, { h1: "Firm", of: `${prefix}-new.example`, current: null });
  } finally {
    remove(prefix);
  }
});

test("the browser's Back after a sheet leaves its page open", async ({ browser }) => {
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const siteId = contradictory(host);
    const page = await newUserPage(browser);
    await signIn(page, createMember("navback", "member"), { path: `/sites/${siteId}` });
    await item(page, "Facts").click();
    await isOpen(page, { h1: "Facts", of: host, current: "Facts" });
    await page.getByRole("main").getByRole("link", { name: "/kontakt", exact: true }).first().click();
    const sheet = page.getByRole("dialog", { name: "/kontakt", exact: true });
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/facts$`));
    await isOpen(page, { h1: "Facts", of: host, current: "Facts" });
    // Once more, and the page before it.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}$`));
    await isOpen(page, { h1: "Overview", of: host, current: "Overview" });
  } finally {
    remove(prefix);
  }
});

test("a click shows the title of its page before the server answers, and a click back to the open page shows that page", async ({ browser }) => {
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const siteId = contradictory(host);
    const page = await newUserPage(browser);
    await signIn(page, createMember("navwait", "member"), { path: `/sites/${siteId}` });
    const main = page.getByRole("main");
    const waiting = main.locator(".skeleton");
    await isOpen(page, { h1: "Overview", of: host, current: "Overview" });
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(new RegExp(`/sites/${siteId}/facts\\?`), async (route) => {
      await answered;
      await route.continue().catch(() => {});
    });
    await item(page, "Facts").click();
    await expect(main.getByRole("heading", { level: 1 })).toHaveText("Facts");
    await expect(waiting).not.toHaveCount(0);
    await item(page, "Overview").click();
    await expect(main.getByRole("heading", { level: 1 })).toHaveText("Overview");
    await expect(waiting).toHaveCount(0);
    answer();
    await item(page, "Facts").click();
    await isOpen(page, { h1: "Facts", of: host, current: "Facts" });
  } finally {
    remove(prefix);
  }
});

test("what is not there says so inside its site, a page that failed names the site, and a removed site leads to the list", async ({ browser }) => {
  test.setTimeout(60_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const member = createMember("navgone", "member");
    const { siteId } = createAuditedSite(host);
    const root = `/sites/${siteId}`;
    const page = await newUserPage(browser);
    await signIn(page, member, { path: root });
    for (const [path, title] of [[`/tasks/${randomUUID()}`, "No such task"], ["/no-such-view", "There is no such view"], [`/runs/${randomUUID()}`, "There is no such view"]]) {
      await page.goto(root + path);
      await expect(page.locator("h1"), path).toHaveText(["There is no such view"]);
      await expect(page, path).toHaveTitle(`${title}, ${host}, Echolot`);
      await holdsAll(page, siteId, "en-GB");
      await page.getByRole("main").getByRole("link", { name: "Go to the overview" }).click();
      await expect(page).toHaveURL(new RegExp(`${root}$`));
      await isOpen(page, { h1: "Overview", of: host, current: "Overview" });
    }

    // A stored score in a form that nobody can read.
    sql(`update run_score set stages = '{}' where site_id = '${siteId}'`);
    await page.goto(root);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("This page did not load");
    await expect(page.locator("h1")).toHaveText([host]);
    await holdsAll(page, siteId, "en-GB");
    await item(page, "Where the data comes from").click();
    await isOpen(page, { h1: "Where the data comes from", of: host, current: "Where the data comes from" });

    remove(prefix);
    await page.goto(`${root}/facts`);
    await expect(page.locator("h1")).toHaveText(["No such site"]);
    await expect(page).toHaveTitle("No such site, Echolot");
    await page.getByRole("main").getByRole("link", { name: "Back to the list of sites" }).click();
    await expect(page).toHaveURL(/\/sites$/);
    await isOpen(page, { h1: "All sites", current: "All sites" });
  } finally {
    remove(prefix);
  }
});

test("a page follows what a person does without loading again, and the menu says which count nobody knows", async ({ browser }) => {
  test.setTimeout(60_000);
  const prefix = newPrefix();
  try {
    const [facts, logs] = [contradictory(`${prefix}-facts.example`), createSite(`${prefix}-logs.example`)];
    const page = await newUserPage(browser);
    // Only an admin ends a token.
    await signIn(page, createMember("navcounts"), { path: `/sites/${facts}/facts` });
    /** A page that is loaded again forgets this. */
    const mark = () => page.evaluate(() => void Object.assign(window, { stayed: true }));
    const stayed = () => page.evaluate(() => "stayed" in window);
    const notKnown = page.getByText(/^Count not known:/).filter({ visible: true });

    await expect(page.getByTestId("contradictions").locator("a[id^=read-]").first()).toBeVisible();
    await mark();
    await page.getByTestId("contradictions").locator("a[id^=read-]").first().press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: "No longer true: +48 600 100 200" }).click();
    await expect(toast(page, "The fact went to the history")).toBeVisible();
    await expect(page.getByTestId("contradictions")).toHaveCount(0);
    expect(await stayed()).toBe(true);

    // The logs are connected once their sender has called. Connections is in the menu once audit zero has begun.
    pointZero(logs);
    const sender = `insert into log_source (site_id, kind, token_hash, heartbeat_at) values ('${logs}', 'app', '${randomBytes(32).toString("hex")}', now())`;
    sql(sender);
    await page.goto(`/sites/${logs}/connect?open=logs`);
    // Nobody has scored this website, which is not the same as nothing to do.
    await expect(notKnown).toHaveText("Count not known: Tasks");
    await expect(item(page, "Connections")).toHaveAccessibleName("Connections");
    await mark();
    await page.getByTestId("logs-live").getByRole("button", { name: "Withdraw the token" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Withdraw the token" }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "Withdraw the token" })).toHaveCount(0);
    expect(await stayed()).toBe(true);
  } finally {
    remove(prefix);
  }
});

/** Forty sites, the first with a name of 60 characters. */
function forty(prefix: string) {
  const hosts = Array.from({ length: 40 }, (_, i) => `${prefix}-${`${i}`.padStart(2, "0")}${i ? "" : "x".repeat(60 - prefix.length - 3 - ".example".length)}.example`);
  sql(`insert into site (host, display_url, brand, country, language, confirmed_at) values ${hosts.map((host) => `('${host}', 'https://${host}', 'Example', 'PL', 'pl', now())`).join(", ")}`);
  const id = (host: string) => sql(`select id from site where host = '${host}'`);
  return { long: hosts[0], other: hosts[27], longId: id(hosts[0]), otherId: id(hosts[27]) };
}

for (const [where, width] of [["sidebar", 1440], ["rail", 1440], ["phone", 390]] as const)
  test(`among forty sites another one is picked by keyboard alone, and a name of 60 characters is readable: ${where}`, async ({ browser }) => {
    test.setTimeout(60_000);
    const prefix = newPrefix();
    try {
      const { long, other, longId, otherId } = forty(prefix);
      expect(long).toHaveLength(60);
      const page = await newUserPage(browser, { viewport: { width, height: 900 }, reducedMotion: "reduce" });
      await signIn(page, createMember("navswitch", "member"), { path: `/sites/${longId}` });
      if (where === "rail") {
        await page.getByRole("button", { name: "Collapse sidebar" }).press("Enter");
        await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
      }
      const button = (name: string): Locator => page.getByRole("button", { name: `Switch site: ${name}`, exact: true });
      await expect(button(long)).toHaveCount(1);
      // The page says which site is open, also where the menu shows no name.
      await expect(page.getByRole("main").getByText(long, { exact: true }).first()).toBeVisible();
      expect(await sideways(page)).toBe(0);

      await button(long).press("Enter");
      const list = page.getByRole("menu");
      const items = list.getByRole("menuitem");
      const [own, target] = [items.filter({ hasText: long }), items.filter({ hasText: other })];
      await expect(items.filter({ hasText: prefix })).toHaveCount(40);
      await expect(own).toHaveAttribute("aria-current", "true");
      await expect(list.locator("[aria-current]")).toHaveCount(1);
      // The long name takes a second line and nothing of it is cut.
      expect(await own.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
      expect((await own.boundingBox())!.height).toBeGreaterThan((await target.boundingBox())!.height);
      expect(await list.evaluate((one) => { const { left, right } = one.getBoundingClientRect(); return left >= 0 && right <= innerWidth; })).toBe(true);
      // Item by item: the menu's own separator reaches past its padding by design and is clipped.
      expect(await items.evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent))).toEqual([]);
      // The menu alone: what is behind it is hidden from a screen reader and keeps its links, which axe takes for reachable.
      expect(await wcagViolations(page, "[role=menu]")).toEqual([]);

      await page.keyboard.press("End");
      await expect(items.last()).toBeFocused();
      await expect(items.last()).toBeInViewport({ ratio: 1 });
      await expect(items.last()).toHaveText("Add a site");
      await expect(items.last()).toHaveAttribute("href", "/sites/new");
      await expect(list.getByRole("menuitem", { name: "All sites", exact: true })).toHaveAttribute("href", "/sites");
      await page.keyboard.type(other);
      await expect(target).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/sites/${otherId}$`));
      await expect(list).toHaveCount(0);
      await expect(button(other)).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
      await expect(page.getByRole("main").getByText(other, { exact: true }).first()).toBeVisible();

      // The list of all sites, and back, in a menu as narrow as it was left.
      await button(other).press("Enter");
      await list.getByRole("menuitem", { name: "All sites", exact: true }).press("Enter");
      await expect(page).toHaveURL(/\/sites$/);
      await expect(page.getByRole("heading", { level: 1, name: "All sites" })).toBeVisible();
      if (where !== "rail") return;
      const narrow = page.getByRole("button", { name: "Expand sidebar" });
      await expect(narrow).toBeVisible();
      await page.getByRole("main").getByRole("link", { name: other }).click();
      await expect(page).toHaveURL(new RegExp(`/sites/${otherId}$`));
      await expect(narrow).toBeVisible();
      await page.reload();
      await expect(narrow).toBeVisible();
    } finally {
      remove(prefix);
    }
  });

test("the rail names every page and says a count in words, also one that nobody knows", async ({ browser }) => {
  const prefix = newPrefix();
  try {
    const siteId = createSite(`${prefix}.example`);
    pointZero(siteId);
    const page = await newUserPage(browser);
    await signIn(page, createMember("navrail", "member"), { path: `/sites/${siteId}` });
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await holdsAll(page, siteId, "en-GB");
    await expect(item(page, "Tasks")).toHaveAccessibleName("Tasks, not known how much waits");
    for (const label of ["What AI says", "Facts", "Connections"]) await expect(item(page, label)).toHaveAccessibleName(label);
    await item(page, "Tasks").focus();
    await expect(page.getByRole("tooltip").filter({ hasText: "Tasks, not known how much waits" })).toHaveCount(1);
    await page.keyboard.press("Enter");
    await isOpen(page, { h1: "Tasks", of: `${prefix}.example`, current: "Tasks" });
  } finally {
    remove(prefix);
  }
});

test("on a phone the menu opens with every page, closes when one is followed, and holds the sites outside a site", async ({ browser }) => {
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const siteId = createSite(host);
    const page = await newUserPage(browser, { viewport: { width: 390, height: 844 } });
    await signIn(page, createMember("navphone", "member"), { path: `/sites/${siteId}` });
    const open = page.getByRole("button", { name: "Menu", exact: true });
    await open.press("Enter");
    await holdsAll(page, siteId, "en-GB", CONFIRMED);
    await item(page, "Facts").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/facts$`));
    await expect(page.locator("h1")).toHaveText(["Facts"]);
    await page.goto("/sites");
    await open.press("Enter");
    await expect(menu(page).getByRole("link", { name: "App settings", exact: true })).toHaveAttribute("href", "/settings");
    await menu(page).getByRole("link", { name: host, exact: true }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/sites/${siteId}$`));
  } finally {
    remove(prefix);
  }
});

test("outside a site the menu holds the sites and the settings of the app, which have a name of their own", async ({ browser }) => {
  const prefix = newPrefix();
  try {
    const siteId = createSite(`${prefix}.example`);
    const page = await newUserPage(browser);
    // Only an admin connects the tools.
    await signIn(page, createMember("navapp"), { path: "/sites" });
    for (const [path, h1, current] of [["/sites", "All sites", "All sites"], ["/sites/new", "Add a site", "All sites"], ["/settings", "App settings", "App settings"], ["/settings/team", "App settings", "App settings"], ["/connect", "Connect the tools", "App settings"]]) {
      await page.goto(path);
      await isOpen(page, { h1, current });
      await expect(menu(page).getByRole("link", { name: `${prefix}.example`, exact: true })).toHaveAttribute("href", `/sites/${siteId}`);
      await expect(menu(page).getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Switch site/ })).toHaveCount(0);
    }
  } finally {
    remove(prefix);
  }
});

/** One h1, nothing wider than the screen at four widths, no violation at two of them and at most one main button. */
async function fits(page: Page, address: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(address);
  await expect(page.locator("h1")).toHaveCount(1);
  await isAtMostOne(page, address);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const at = `${address} at ${width} px`;
    await expect.poll(() => sideways(page), { message: at }).toBe(0);
    if (width === 390 || width === 1440) expect(await wcagViolations(page), at).toEqual([]);
  }
}

for (const [locale, colorScheme] of LOOKS) {
  test(`the list of two and of forty sites passes axe, never scrolls sideways and has one main button: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const prefix = newPrefix();
    try {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      const two = [createSite(`${prefix}-a.example`), createSite(`${prefix}-b.example`)];
      await signIn(page, createMember("navlist", "member"), { path: "/sites" });
      for (const count of [2, 40]) {
        if (count === 40) {
          sql(`delete from site where id in ('${two.join("', '")}')`);
          forty(prefix);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto("/sites");
        await expect(page.locator("h1")).toHaveText([said(locale, "All sites", "Wszystkie strony")]);
        await expect(page.getByRole("main").getByRole("row").filter({ hasText: prefix })).toHaveCount(count);
        await expect(menu(page).getByRole("link").filter({ hasText: prefix })).toHaveCount(count);
        expect(await primaries(page)).toEqual([said(locale, "Add a site", "Dodaj stronę")]);
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          const at = `${count} sites at ${width} px`;
          await expect.poll(() => sideways(page), { message: at }).toBe(0);
          if (width === 390 || width === 1440) expect(await wcagViolations(page), at).toEqual([]);
        }
      }
    } finally {
      remove(prefix);
    }
  });

  test(`every page of a measured site passes axe and never scrolls sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(420_000);
    const prefix = newPrefix();
    try {
      const member = createMember("navlooks", "member");
      const audited = createAuditedSite(`${prefix}.example`);
      const { siteId, runId, taskId } = audited;
      // Lists of more than one page.
      readAudited(audited, 27);
      manyTasks(siteId, runId);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, member, { path: `/sites/${siteId}` });
      for (const path of [...PAGES.map(([path]) => path), `/tasks/${taskId}`, `/runs/${runId}`, "/tasks?list=held", "/tasks?list=closed", "/ai/answers", "/ai/said", "/ai/cited", "/no-such-view"]) await fits(page, `/sites/${siteId}${path}`);
    } finally {
      remove(prefix);
    }
  });

  test(`the steps of setting up pass axe, never scroll sideways and leave one main button: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const prefix = newPrefix();
    try {
      const [waits, confirmed] = [unconfirmed(`${prefix}-new.example`), createSite(`${prefix}.example`)];
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("navsteps", "member"), { path: `/sites/${waits}` });
      await expect(steps(page).getByRole("listitem")).toHaveText([said(locale, "Website", "Strona"), said(locale, "Firm", "Firma"), said(locale, "Data", "Dane"), said(locale, "Questions", "Pytania")].map((name) => new RegExp(name)));
      await expect(page.getByText(said(locale, "The rest of the menu appears when there is something to show.", "Reszta menu pojawi się, gdy będzie co pokazać.")).filter({ visible: true })).toHaveCount(1);
      for (const path of ["/new", `/${waits}`, `/${waits}/profile`, `/${confirmed}`, `/${confirmed}/profile`, `/${confirmed}/connect`, `/${confirmed}/questions`]) await fits(page, `/sites${path}`);
    } finally {
      remove(prefix);
    }
  });
}
