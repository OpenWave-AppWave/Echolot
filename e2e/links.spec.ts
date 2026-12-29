import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, expect, isShort, menu, newUserPage, signIn, sql, test, toast, unfoldAll, wcagViolations } from "./fixtures";
import { measured } from "./measured";

// Everything here is put in the database, so that it runs beside the other specs.
const PREFIX = `e2e-links-${randomBytes(4).toString("hex")}`;
test.afterAll(() => void sql(`delete from site where host like '${PREFIX}%'`));

const json = (value: unknown) => JSON.stringify(value).replaceAll("'", "''");
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** Every width and theme: nothing stands sideways, and axe finds nothing. */
async function inEveryLook(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const at = `${name} at ${width} px, ${colorScheme}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
      expect(await wcagViolations(page), at).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/links-${name}-${width}-${colorScheme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

/** A site whose measurement gathered places, with what our visits saw on them. `isClosed`: the account cannot ask about links. */
function gathered(host: string, { isClosed = false } = {}) {
  const { siteId, runId } = measured(host);
  const at = ago(2);
  const cited = (site: string, answers: number) => ({ code: "cited", urls: [`https://${site}/ranking-serwisow`], answers, of: 24, type: "ranking", at });
  const place = (site: string, reasons: object[], more: { state?: string; checked?: object; nextOn?: string } = {}) =>
    `insert into place (site_id, host, reasons, state, checked, next_on) values ('${siteId}', '${site}', '${json(reasons)}', '${more.state ?? "todo"}', ${more.checked ? `'${json({ at: ago(1), pages: [more.checked] })}'` : "null"}, ${more.nextOn ? `'${more.nextOn}'` : "null"});`;
  const count = (address: string, facts: object | null) =>
    `insert into site_probe (site_id, run_id, kind, address, facts, problem, at) values ('${siteId}', '${runId}', 'links', '${address}', ${facts ? `'${json(facts)}'` : "'{}'"}, ${facts ? "null" : "'module_inactive'"}, now() - interval '2 days');`;
  const hosts = ["portal.example", "gazeta.example", "katalog.example"].map((one) => ({ host: one, rank: 40 }));
  sql(`
    delete from site_probe where site_id = '${siteId}' and kind = 'links';
    insert into run (site_id, kind, status, started_at, finished_at) values ('${siteId}', 'links', 'done', now() - interval '1 day', now() - interval '1 day');
    insert into run_step (run_id, key, position, status, finished_at) select '${runId}', 'collect_places', coalesce(max(position), 0) + 1, 'done', now() - interval '2 days' from run_step where run_id = '${runId}';
    ${count("clean", isClosed ? null : { domains: 34, isWhole: true, first: hosts })}
    ${count("new", isClosed ? null : { domains: 3, isWhole: true, first: hosts, since: ago(32).slice(0, 10) })}
    ${count("lost", isClosed ? null : { domains: 0, isWhole: true, first: [], since: ago(32).slice(0, 10) })}
    ${Array.from({ length: 9 }, (_, i) => place(`ranking-${i + 1}.example`, [cited(`ranking-${i + 1}.example`, 9 - i), { code: "rivals", firms: 2, at }])).join("\n")}
    ${place("poradnik.example", [{ code: "dead", pages: [{ url: "https://poradnik.example/kawa", to: `https://${host}/stara-oferta` }], at }], { checked: { url: "https://poradnik.example/kawa", outcome: "dead_link", to: `https://${host}/stara-oferta`, kinds: [] } })}
    ${place("gazeta.example", [{ code: "mention", pages: [{ url: "javascript:alert(1)", title: "Kawa w mieście" }, { url: "https://gazeta.example/kawa", title: "Gdzie naprawić ekspres" }], at }], { checked: { url: "https://gazeta.example/kawa", outcome: "no_link", names: true } })}
    ${place("katalog.example", [{ ...cited("katalog.example", 4), urls: ["javascript:alert(1)", "https://katalog.example/firmy"] }], { state: "linked", checked: { url: "https://katalog.example/firmy", outcome: "link", to: `https://${host}/`, kinds: ["ugc"] } })}
    ${place("blog.example", [cited("blog.example", 2)], { state: "gone", checked: { url: "https://blog.example/serwisy", outcome: "no_link", names: false } })}`);
  return { siteId };
}

test("@screen:links [N.1] [N.2] [N.3] [N.4] [N.5] the list says where the firm should be and why, and keeps what was done, by keyboard", async ({ browser }) => {
  test.setTimeout(240_000);
  // The invented set of questions needs somebody who approved it.
  const member = createMember("links", "member");
  const { siteId } = gathered(`${PREFIX}-a.example`);
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(page, member, { path: `/sites/${siteId}` });
  await menu(page).getByRole("link", { name: "Google", exact: true }).click();
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Linki", exact: true }).click();
  await expect(main.getByTestId("conclusion")).toHaveText("Linki do firmy, które zniknęły: 1");

  // The strongest reason first; what waits is a click away.
  const open = main.getByTestId("places-open").getByTestId("place");
  await expect(open).toHaveCount(8);
  await expect(open.first()).toContainText("poradnik.example");
  await expect(open.first()).toContainText("Linkuje pod adres firmy, który nie działa");
  await expect(open.nth(1)).toContainText("Pisze o firmie, ale bez linku");
  await expect(open.nth(2)).toContainText("9 z 24");
  await expect(main.getByTestId("places-taken").getByTestId("place").first()).toContainText("Link zniknął");
  await isShort(page, { words: 350, height: 1800 }, "tr, li, details");
  await inEveryLook(page, "ready-pl");
  await main.getByRole("link", { name: "Pokaż więcej miejsc (3)" }).press("Enter");
  await expect(open).toHaveCount(11);

  // Behind each figure stand the websites.
  await main.getByRole("link", { name: /^Domeny z linkami, 34/ }).press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("link", { name: /portal\.example/ })).toHaveAttribute("rel", "noopener noreferrer nofollow");
  await inEveryLook(page, "figure-pl");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // A place: what was seen there, and a message to correct.
  await main.getByRole("link", { name: "gazeta.example" }).press("Enter");
  await expect(sheet.getByTestId("place-seen")).toContainText("Jest nazwa firmy, ale bez linku.");
  // A page that the app has not opened itself says nothing about the firm.
  await expect(sheet).toContainText("Gdzie naprawić ekspres");
  await expect(sheet).not.toContainText("Kawa w mieście");
  const message = sheet.getByRole("textbox", { name: "Wiadomość do właściciela strony" });
  await expect(message).toHaveValue(/^Dzień dobry,/);
  await message.fill("Dzień dobry, proszę o link do naszej strony.");
  await sheet.getByRole("combobox", { name: "Co z tym miejscem" }).press("Enter");
  await page.getByRole("option", { name: "Wysłana wiadomość" }).press("Enter");
  await inEveryLook(page, "place-pl");
  await sheet.getByRole("textbox", { name: "Podstrona, na której ma być link" }).fill("https://inna.example/a");
  await sheet.getByRole("button", { name: "Zapisz", exact: true }).press("Enter");
  await expect(sheet).toContainText("Wpisz pełny adres podstrony w tej samej domenie.");
  await sheet.getByRole("textbox", { name: "Podstrona, na której ma być link" }).fill("https://gazeta.example/kawa");
  await sheet.getByRole("button", { name: "Zapisz", exact: true }).press("Enter");
  await expect(toast(page, "Zapisano")).toBeVisible();
  // The notification lies on top, so it goes first.
  await page.keyboard.press("Escape");
  await expect(toast(page, "Zapisano")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(main.getByTestId("places-taken")).toContainText("gazeta.example");
  await page.reload();
  await main.getByRole("link", { name: "gazeta.example" }).click();
  await expect(message).toHaveValue("Dzień dobry, proszę o link do naszej strony.");
  await page.keyboard.press("Escape");

  // Only our visit says that there is a link; an address that is no web page is text. A person says that it is paid for, and that becomes a task.
  await main.getByRole("link", { name: "katalog.example" }).press("Enter");
  await expect(sheet.getByTestId("place-seen")).toContainText("oznaczony: ugc");
  await expect(sheet).toContainText("javascript:alert(1)");
  await expect(sheet.locator('a[href^="javascript"]')).toHaveCount(0);
  await sheet.getByRole("checkbox", { name: "Ten link jest płatny" }).press("Space");
  await sheet.getByRole("button", { name: "Zapisz", exact: true }).press("Enter");
  await expect(sheet).toContainText('Ten link nie ma oznaczenia rel="sponsored"');
  expect(sql(`select state, is_paid from place where site_id = '${siteId}' and host = 'katalog.example'`)).toBe("linked|t");
});

test("@screen:links [N.1] without access to the database of links the list still works; a site before this page says when it comes", async ({ browser }) => {
  const member = createMember("links-closed", "member");
  const { siteId } = gathered(`${PREFIX}-b.example`, { isClosed: true });
  const page = await newUserPage(browser, { locale: "en-GB", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await signIn(page, member, { path: `/sites/${siteId}/google/links` });
  const main = page.getByRole("main");
  await expect(main.getByText("no access to the link database")).toHaveCount(3);
  await expect(main.getByTestId("places-open").getByTestId("place")).toHaveCount(8);
  await unfoldAll(page);
  await inEveryLook(page, "closed-en");

  const { siteId: older } = measured(`${PREFIX}-c.example`);
  await page.goto(`/sites/${older}/google/links`);
  await expect(main.getByTestId("conclusion")).toHaveText("The next measurement will gather places for links");
  await inEveryLook(page, "empty-en");
});
