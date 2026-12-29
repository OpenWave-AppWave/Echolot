import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, expect, isShort, menu, newUserPage, primaries, signIn, sql, test, toast, unfoldAll, wcagViolations } from "./fixtures";
import { measured } from "./measured";

// Everything here is put in the database, so that it runs beside the other specs.
const PREFIX = `e2e-rivals-${randomBytes(4).toString("hex")}`;
test.afterAll(() => void sql(`delete from site where host like '${PREFIX}%'; delete from source_domain where host = '${PREFIX}-nowy.example'`));

const DAY = "(now() at time zone 'Europe/Warsaw')::date";
const json = (value: unknown) => JSON.stringify(value).replaceAll("'", "''");

/** Every width and theme: nothing stands sideways, and axe finds nothing. */
async function inEveryLook(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const at = `${name} at ${width} px, ${colorScheme}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
      expect(await wcagViolations(page), at).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/competitors-${name}-${width}-${colorScheme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

/** Two competitors that were read at point zero and 30 days later, and what the comparison found. */
function compared(host: string) {
  const { siteId, runId } = measured(host, { isRepeated: true });
  const zeroId = sql(`select id from run where site_id = '${siteId}' and kind = 'point_zero'`);
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const read = (run: string, days: number, [reviews, domains]: [number, number]) => `
    insert into site_probe (site_id, run_id, firm_id, kind, address, facts, at) values
      ('${siteId}', '${run}', '${first}', 'firm', 'clean nowak.example', '${json({ domains, isWhole: true, hosts: ["portal.example", "gazeta.example"] })}', now() - interval '${days} days'),
      ('${siteId}', '${run}', '${first}', 'firm', 'listing nowak.example', '${json({ listing: { id: "1", reviews, rating: 4.7 } })}', now() - interval '${days} days'),
      ('${siteId}', '${run}', '${first}', 'firm', 'posts nowak.example', '${json({ posts: [{ at: ago(days + 5), url: "javascript:alert(1)", text: "Zimowy przegląd ekspresów" }] })}', now() - interval '${days} days'),
      ('${siteId}', '${run}', '${first}', 'firm_file', 'robots nowak.example', '{}', now() - interval '${days} days');`;
  const line = (kind: string, consequence: string, more: object = {}) => ({ kind, firmIds: [first], at: null, url: "https://nowak.example/porady/odkamienianie", before: null, after: "Jak odkamienić ekspres", consequence, ...more });
  const topicId = sql(`select id from topic where site_id = '${siteId}' order by key limit 1`);
  const [from, to] = [ago(30), ago(0)];
  sql(`
    update site set measure_since = now() - interval '29 days', rivals_since = now() - interval '29 days' where id = '${siteId}';
    insert into firm (id, site_id, name, host, listing_id, reason, since) values ('${first}', '${siteId}', 'Serwis Nowak', 'nowak.example', '1', 'seen', now() - interval '40 days'), ('${second}', '${siteId}', 'Kawa Plus', 'kawaplus.example', null, 'added', now() - interval '39 days');
    ${read(zeroId, 30, [60, 30])}
    ${read(runId, 0, [90, 41])}
    insert into site_probe (site_id, run_id, firm_id, kind, address, facts, status_code, at) values ('${siteId}', '${runId}', '${first}', 'firm_page', 'https://nowak.example/porady/odkamienianie', '${json({ page: { title: "Jak odkamienić ekspres", headings: [], amounts: [], types: [] } })}', 200, now());
    insert into site_probe (site_id, run_id, firm_id, kind, address, facts, at) values
      ('${siteId}', '${runId}', '${first}', 'firm', 'changes ${first}', '${json({ from, to, parts: ["site", "listing", "links", "posts"], changes: [line("new_page", "topic", { topicId }), line("post", "inform", { url: null, at: ago(5), after: "Zimowy przegląd ekspresów" }), ...Array.from({ length: 11 }, (_, i) => line("price", "our_page", { topicId, before: `${200 + i} pln`, after: `${220 + i} pln`, url: `https://nowak.example/cennik/${i}` }))] })}', now()),
      ('${siteId}', '${runId}', '${second}', 'firm', 'changes ${second}', '${json({ from: null, to, parts: [], changes: [] })}', now()),
      ('${siteId}', '${runId}', null, 'web', 'changes', '${json({ from, to, have: {}, reviews: "unknown", reviewsOf: 1, changes: [] })}', now());
    update position_reading set top = '${json({ organic: { "nowak.example": 2, [`${PREFIX}-nowy.example`]: 1 }, paid: [] })}' where site_id = '${siteId}' and day > ${DAY} - 60;
    insert into source_domain (host, type, typed_by) values ('${PREFIX}-nowy.example', 'competitor', 'rule') on conflict do nothing;`);
  return { siteId, first, second };
}

test("@screen:competitors [J.1] [J.2] [D.4] the page says what follows, holds every firm against us, and takes a new firm, by keyboard", async ({ browser }) => {
  test.setTimeout(240_000);
  const member = createMember("competitors", "member");
  const { siteId, first } = compared(`${PREFIX}-a.example`);
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(page, member, { path: `/sites/${siteId}` });
  await menu(page).getByRole("link", { name: "Konkurencja", exact: true }).click();
  const main = page.getByRole("main");
  await expect(main.getByTestId("conclusion")).toHaveText("U konkurentów 12 zmian dotyczy Twoich pytań lub opinii.");
  await expect(main.getByTestId("competitors-status")).toContainText("Następne porównanie: najwcześniej");

  await expect(main.getByTestId("competitors-status")).toContainText("Stron tych firm nie dało się porównać: Kawa Plus.");

  // Figures: now, and since point zero. What nobody measured is no data, never zero.
  const rival = main.getByTestId("competitor").filter({ hasText: "Serwis Nowak" });
  await expect(rival).toContainText("90, ocena 4,7");
  await expect(rival).toContainText("60, ocena 4,7 → 90, ocena 4,7");
  await expect(rival).toContainText("30 → 41");
  await expect(rival).toContainText("3 z 3");
  const other = main.getByTestId("competitor").filter({ hasText: "Kawa Plus" });
  await expect(other).toContainText("brak danych");
  await expect(main.getByTestId("our-firm")).toContainText("—");
  await isShort(page, { words: 350, height: 1800 }, "tr, li, details");
  await inEveryLook(page, "ready-pl");

  // Eight lines, then the others; what nothing follows from stands apart.
  const lines = main.getByTestId("competitors-changes").getByRole("listitem");
  await expect(lines).toHaveCount(8);
  await main.getByRole("link", { name: "Pokaż pozostałe (4)" }).press("Enter");
  await expect(lines).toHaveCount(12);
  await expect(main.locator("details").filter({ hasText: "Do wiadomości" })).toContainText("Zimowy przegląd ekspresów");

  // Behind each figure stand its rows.
  for (const column of ["Polecenia w AI", "Nad Tobą w Google", "Opinie i ocena", "Linkujące strony"]) {
    await main.getByRole("table", { name: "Twoja firma i konkurenci" }).getByRole("link", { name: column }).press("Enter");
    await expect(page.getByRole("dialog")).toContainText("Serwis Nowak");
    if (column === "Nad Tobą w Google") {
      await expect(page.getByRole("dialog")).toContainText("Kto stoi nad Tobą, fraza po frazie");
      await inEveryLook(page, "figure-pl");
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  }

  // One firm with all that was read. An address that is no web page is text.
  await rival.getByRole("link", { name: "Serwis Nowak" }).press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Zimowy przegląd ekspresów");
  await expect(sheet.getByRole("link", { name: /Zimowy przegląd/ })).toHaveCount(0);
  await expect(sheet.getByRole("link", { name: /Jak odkamienić ekspres/ })).toHaveAttribute("rel", "noopener noreferrer nofollow");
  await expect(sheet).toContainText("Nie czytamy mediów społecznościowych");
  await inEveryLook(page, "firm-pl");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // A firm that stands above us and is not on the list may join it; the list has a free place.
  const notice = main.getByTestId("competitors-swap");
  await expect(notice).toContainText(`${PREFIX}-nowy.example`);
  await expect(notice).toContainText("3 z 3 fraz");
  await notice.getByRole("button", { name: "Dodaj" }).press("Enter");
  await expect(toast(page, "Firma dodana do listy")).toBeVisible();
  await expect(main.getByTestId("competitor")).toHaveCount(3);
  await expect(notice).toBeHidden();
  expect(sql(`select count(*) from firm where site_id = '${siteId}' and until is null`)).toBe("3");
  expect(sql(`select until is null from firm where id = '${first}'`)).toBe("t");
});

test("@screen:competitors [J.1] 'not now' keeps the proposal away; the list is changed in the settings, by any member", async ({ browser }) => {
  const member = createMember("competitors-list", "member");
  const { siteId } = compared(`${PREFIX}-b.example`);
  const page = await newUserPage(browser, { locale: "en-GB", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(page, member, { path: `/sites/${siteId}/competitors` });
  const main = page.getByRole("main");
  await inEveryLook(page, "ready-en");
  await main.getByTestId("competitors-swap").getByRole("button", { name: "Not now" }).press("Enter");
  await expect(toast(page, "This proposal stays away for 90 days")).toBeVisible();
  await page.reload();
  await expect(main.getByTestId("competitor")).toHaveCount(2);
  await expect(main.getByTestId("competitors-swap")).toHaveCount(0);

  await unfoldAll(page);
  await main.getByRole("link", { name: "Change the list of competitors" }).click();
  await expect(page).toHaveURL(/\/settings#firms$/);
  await inEveryLook(page, "settings-en");
});

test("@screen:competitors a site without competitors says how to start, and one that was never compared says when it will be", async ({ browser }) => {
  const member = createMember("competitors-empty", "member");
  const { siteId } = measured(`${PREFIX}-c.example`);
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(page, member, { path: `/sites/${siteId}/competitors` });
  const main = page.getByRole("main");
  await expect(main).toContainText("Nie masz jeszcze konkurentów na liście");
  expect(await primaries(page)).toEqual(["Dodaj pierwszego konkurenta"]);
  await inEveryLook(page, "empty-pl");

  sql(`insert into firm (site_id, name, host, reason) values ('${siteId}', 'Serwis Nowak', 'nowak.example', 'seen')`);
  await page.reload();
  await expect(main.getByTestId("conclusion")).toHaveText("Nie porównywaliśmy jeszcze zmian u konkurentów.");
  await expect(main.getByTestId("competitors-status")).toContainText("powtarzanie pomiaru jest wyłączone");
  await expect(main.getByTestId("competitor")).toContainText("brak danych");
  await inEveryLook(page, "before-pl");
});
