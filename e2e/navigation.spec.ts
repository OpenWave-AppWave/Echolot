import { randomBytes, randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { createMember, createSite, expect, menu, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { createAuditedSite } from "./invented";

// Everything here is put in the database, so that it runs beside the other specs: no tool, no fake server, no finished run.
const newPrefix = () => `e2e-nav-${randomBytes(4).toString("hex")}`;
const remove = (prefix: string) => sql(`delete from site where host like '${prefix}%'`);

const LOOKS = [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const;
type Locale = (typeof LOOKS)[number][0];
/** Every item of the menu of a site, with the address after the one of the site. */
const PAGES = [
  ["", "Overview", "Przegląd"],
  ["/ai", "What AI says", "Co mówi AI"],
  ["/google", "Google", "Google"],
  ["/questions", "Questions", "Pytania"],
  ["/traffic", "Traffic and bots", "Ruch i boty"],
  ["/facts", "Facts", "Fakty"],
  ["/connect", "Connections", "Połączenia"],
  ["/data", "Where the data comes from", "Skąd są dane"],
  ["/cost", "Cost and rhythm", "Koszt i rytm"],
  ["/settings", "Settings", "Ustawienia"],
] as const;
const said = (locale: Locale, en: string, pl: string) => (locale === "pl-PL" ? pl : en);

/** An item by its label, whatever it says of its count. */
const item = (page: Page, label: string) => menu(page).getByRole("link", { name: new RegExp(`^${label}(,| \\d|$)`) });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** The buttons and links that are filled with the colour of the one main action, by what is painted: a link has no variant to ask for. */
const primaries = (page: Page) =>
  page.getByRole("main").evaluate((main) => {
    const probe = main.appendChild(document.createElement("i"));
    probe.style.background = "var(--primary)";
    const ink = getComputedStyle(probe).backgroundColor;
    probe.remove();
    // A chosen cell of a switch has the same ink and is no action.
    return [...main.querySelectorAll("a, button:not([role=radio])")].filter((one) => !one.hasAttribute("aria-current") && one.checkVisibility() && getComputedStyle(one).backgroundColor === ink).map((one) => one.textContent);
  });
/** One h1, the title in the browser and the one current item. */
async function isOpen(page: Page, { h1, of, current }: { h1: string; of?: string; current: string }) {
  await expect(page.locator("h1")).toHaveText([h1]);
  await expect(page).toHaveTitle([h1, of, "Echolot"].filter(Boolean).join(", "));
  await expect(menu(page).locator("[aria-current=page]")).toHaveCount(1);
  await expect(item(page, current)).toHaveAttribute("aria-current", "page");
}
/** Every page of the site is in the menu once, under its label. */
async function holdsAll(page: Page, siteId: string, locale: Locale) {
  await expect(menu(page).getByRole("link")).toHaveCount(PAGES.length);
  for (const [path, en, pl] of PAGES) await expect(item(page, said(locale, en, pl))).toHaveAttribute("href", `/sites/${siteId}${path}`);
}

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
      const [overview, ai] = [PAGES[0], PAGES[1]].map(([, en, pl]) => said(locale, en, pl));
      const nested = [
        { path: `/tasks/${taskId}`, h1: said(locale, "Give the page a title of its own", "Nadaj podstronie własny tytuł"), current: overview },
        { path: `/runs/${runId}`, h1: said(locale, "Audit zero", "Audyt zero"), current: overview },
        { path: "/ai/answers", h1: said(locale, "Answers", "Odpowiedzi"), current: ai },
        { path: "/ai/names", h1: said(locale, "Is it really your firm?", "Czy na pewno chodzi o Twoją firmę?"), current: ai },
      ];
      // Along the menu, each page from the one before it.
      for (const [path, en, pl] of PAGES) {
        const label = said(locale, en, pl);
        await item(page, label).press("Enter");
        await expect(page).toHaveURL(new RegExp(`${root}${path}$`));
        await isOpen(page, { h1: label, of: host, current: label });
        await expect(page.getByRole("main").getByText(host, { exact: true }).first()).toBeVisible();
        await holdsAll(page, siteId, locale);
        expect((await primaries(page)).length, `${label}: ${await primaries(page)}`).toBeLessThanOrEqual(1);
      }
      // From a page that is not in the menu too.
      for (const [i, { path, h1, current }] of nested.entries()) {
        await page.goto(root + path);
        await isOpen(page, { h1, of: host, current });
        await holdsAll(page, siteId, locale);
        expect((await primaries(page)).length, `${h1}: ${await primaries(page)}`).toBeLessThanOrEqual(1);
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
      expect(await primaries(page)).toEqual([said(locale, "Start with task 1", "Zacznij od zadania 1")]);
    } finally {
      remove(prefix);
    }
  });

test("[U.9] a site whose profile waits has the same menu, and Connections opens the step that is missing", async ({ browser }) => {
  test.setTimeout(60_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const siteId = sql(`insert into site (host, display_url) values ('${host}', 'https://${host}') returning id`);
    const page = await newUserPage(browser);
    await signIn(page, createMember("navsetup", "member"), { path: `/sites/${siteId}` });
    for (const [path, label] of PAGES.filter(([path]) => path !== "/connect")) {
      await item(page, label).press("Enter");
      await expect(page).toHaveURL(new RegExp(`/sites/${siteId}${path}$`));
      await isOpen(page, { h1: label, of: host, current: label });
      await holdsAll(page, siteId, "en-GB");
      expect((await primaries(page)).length, `${label}: ${await primaries(page)}`).toBeLessThanOrEqual(1);
    }
    await item(page, "Connections").press("Enter");
    await expect(page).toHaveURL(new RegExp(`/sites/new\\?site=${siteId}$`));
    await expect(page.locator("h1")).toHaveText([host]);
    await expect(page.getByLabel("Brand", { exact: true })).toBeVisible();
  } finally {
    remove(prefix);
  }
});

test("addresses from before the menu open the same thing with what they asked for", async ({ browser }) => {
  const prefix = newPrefix();
  try {
    const member = createMember("navold", "member");
    const { siteId, answerId } = createAuditedSite(`${prefix}-answers.example`);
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

test("the counts of the menu follow what a person does, without loading the page again", async ({ browser }) => {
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

    await expect(item(page, "Facts")).toHaveAccessibleName("Facts 1 contradictory fact");
    await expect(notKnown).toHaveCount(0);
    await mark();
    await page.getByRole("button", { name: "No longer true: +48 600 100 200" }).click();
    await expect(toast(page, "The fact went to the history")).toBeVisible();
    await expect(page.getByTestId("contradictions")).toHaveCount(0);
    await expect(item(page, "Facts")).toHaveAccessibleName("Facts");
    expect(await stayed()).toBe(true);

    // The logs are connected once their sender has called.
    const sender = `insert into log_source (site_id, kind, token_hash, heartbeat_at) values ('${logs}', 'app', '${randomBytes(32).toString("hex")}', now())`;
    sql(sender);
    await page.goto(`/sites/${logs}/connect`);
    await expect(item(page, "Connections")).toHaveAccessibleName("Connections 3 of 4 to connect");
    // Nobody has read this website, which is not the same as no contradiction.
    await expect(item(page, "Facts")).toHaveAccessibleName("Facts");
    await expect(notKnown).toHaveText("Count not known: Facts");
    await mark();
    await page.getByTestId("logs-live").getByRole("button", { name: "Withdraw the token" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Withdraw the token" }).click();
    await expect(item(page, "Connections")).toHaveAccessibleName("Connections 4 of 4 to connect");
    expect(await stayed()).toBe(true);

    // Nothing is left to connect, and nothing is said.
    sql(`${sender}; insert into site_source (site_id, kind, state) values ${["gsc", "ga4", "bing"].map((kind) => `('${logs}', '${kind}', 'connected')`).join(", ")} on conflict (site_id, kind) do update set state = 'connected'`);
    await page.goto(`/sites/${logs}/data`);
    await expect(notKnown).toHaveText("Count not known: Facts");
    await expect(item(page, "Connections")).toHaveAccessibleName("Connections");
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
    const page = await newUserPage(browser);
    await signIn(page, createMember("navrail", "member"), { path: `/sites/${siteId}` });
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await holdsAll(page, siteId, "en-GB");
    await expect(item(page, "Facts")).toHaveAccessibleName("Facts, not known how much waits");
    await expect(item(page, "Connections")).toHaveAccessibleName("Connections, 4 of 4 to connect");
    await item(page, "Facts").focus();
    await expect(page.getByRole("tooltip").filter({ hasText: "Facts, not known how much waits" })).toHaveCount(1);
    await page.keyboard.press("Enter");
    await isOpen(page, { h1: "Facts", of: `${prefix}.example`, current: "Facts" });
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
    await holdsAll(page, siteId, "en-GB");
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
    test.setTimeout(300_000);
    const prefix = newPrefix();
    try {
      const member = createMember("navlooks", "member");
      const { siteId, runId, taskId } = createAuditedSite(`${prefix}.example`);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, member, { path: `/sites/${siteId}` });
      for (const path of [...PAGES.map(([path]) => path), `/tasks/${taskId}`, `/runs/${runId}`, "/ai/answers", "/ai/names", "/no-such-view"]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`/sites/${siteId}${path}`);
        await expect(page.locator("h1")).toHaveCount(1);
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          const at = `${path || "/"} at ${width} px`;
          await expect.poll(() => sideways(page), { message: at }).toBe(0);
          if (width === 390 || width === 1440) expect(await wcagViolations(page), at).toEqual([]);
        }
      }
    } finally {
      remove(prefix);
    }
  });
}
