import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { choose, createMember, createSite, expect, newUserPage, signIn, sql, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { approved, FAKE, studied } from "./invented";

// The fake Bing of compose.dev.yaml, with what its source gives (src/test/bing/server.ts).
const KEY = "invented-bing-key";
const control = (behaviour: object) => fetch(`${FAKE}/bing/control`, { method: "POST", body: JSON.stringify(behaviour) });
const forget = () => sql("delete from site where host like 'e2e-bing-%'");
const tellIndexNow = (behaviour: object) => fetch(`${FAKE}/indexnow/control`, { method: "POST", body: JSON.stringify(behaviour) });
const website = (body: object) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify(body) });
const card = (page: Page) => page.getByTestId("bing-card");
const newHost = () => `e2e-bing-${randomBytes(4).toString("hex")}.example`;
const own = (host: string) => ({ url: `https://${host}/`, verified: true });

test.beforeEach(async () => {
  forget();
  await control({ reset: true });
  await tellIndexNow({ reset: true });
});
test.afterAll(async () => {
  forget();
  await control({ reset: true });
  await tellIndexNow({ reset: true });
});

/** The worker has read Bing to the end. */
const read = (id: string) => expect.poll(() => sql(`select count(*) from run where site_id = '${id}' and kind = 'bing' and status in ('done', 'partial')`), { timeout: 120_000 }).not.toBe("0");

test("@screen:connect [F1.2] a wrong key, another address and the right one, by keyboard; the key is never shown again", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, createMember("bing"));
  const host = newHost();
  const id = createSite(host).split("\n")[0];
  await page.goto(`/sites/${id}/connect?open=bing`);
  const key = card(page).getByLabel("API key from Bing");
  await expect(card(page)).toContainText("Not connected");
  await expect(card(page)).toContainText("Importing it there from Google Search Console takes a minute.");
  await key.fill("made-anew");
  await key.press("Enter");
  await expect(key).toHaveAccessibleDescription(/Bing does not accept this key/);
  await expect(key).toBeFocused();

  await control({ keys: { [KEY]: [{ url: "https://studio.example/", verified: true }] } });
  await key.fill(KEY);
  await key.press("Enter");
  await expect(key).toHaveAccessibleDescription(/not in the Bing account of this key/);
  await control({ keys: { [KEY]: [{ ...own(host), verified: false }] } });
  await key.press("Enter");
  await expect(key).toHaveAccessibleDescription(/not verified yet/);

  // Under another address it is offered and a person chooses.
  await control({ keys: { [KEY]: [{ url: `https://www.${host}/`, verified: true }, { url: "https://studio.example/", verified: true }] } });
  await key.press("Enter");
  await expect(card(page).getByLabel("Address in Bing")).toBeFocused();
  expect(await page.content()).not.toContain("studio.example");
  await card(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(card(page).getByRole("alert")).toContainText("Choose an address from the list.");
  await choose(card(page).getByLabel("Address in Bing"), `https://www.${host}/`);
  await card(page).getByRole("button", { name: "Connect", exact: true }).click();
  await expect(toast(page, "Bing is connected")).toBeVisible();
  await expect(card(page)).toContainText("The website answers at another address");
  await card(page).getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(card(page)).toContainText("Not connected");

  await control({ keys: { [KEY]: [own(host)] } });
  await card(page).getByLabel("API key from Bing").fill(KEY);
  await card(page).getByLabel("API key from Bing").press("Enter");
  await expect(card(page).locator("dl")).toContainText(`https://${host}/`);
  await read(id);
  await page.reload();
  await expect(card(page)).toContainText("10 today, 200 this month.");
  expect(await page.content()).not.toContain(KEY);
  await control({ revoked: [KEY] });
  sql(`insert into run_plan (site_id, kind, starts_at) values ('${id}', 'bing', date_trunc('second', now())) on conflict (site_id, kind) do update set starts_at = excluded.starts_at`);
  await expect.poll(() => sql(`select state from site_source where site_id = '${id}' and kind = 'bing'`), { timeout: 90_000 }).toBe("needs_attention");
  await page.reload();
  await expect(card(page)).toContainText("Reason: Bing refused the key.");
  await expect(card(page).getByLabel("API key from Bing")).toBeVisible();
});

test("[F1.2] a member who is not an admin sees whom to ask, and no field", async ({ page }) => {
  await signIn(page, createMember("bingmember", "member"));
  const id = createSite(newHost()).split("\n")[0];
  await page.goto(`/sites/${id}/connect?open=bing`);
  await expect(card(page)).toContainText("Only an admin can paste the key.");
  await expect(card(page).getByRole("textbox")).toHaveCount(0);
});

test("@screen:owner [F1.2] the owner of the website pastes the key through the link", async ({ page, browser }) => {
  await signIn(page, createMember("binglink"));
  const host = newHost();
  const id = createSite(host).split("\n")[0];
  await control({ keys: { [KEY]: [own(host)] } });
  await page.goto(`/sites/${id}/connect?open=owner`);
  await page.getByTestId("owner-link").getByRole("button", { name: "Make a link" }).click();
  const link = await page.getByTestId("owner-link").getByRole("textbox").inputValue();
  const owner = await newUserPage(browser);
  await owner.goto(link);
  await expect(owner.getByRole("button", { name: "Finish" })).toHaveCount(0);
  await owner.getByLabel("API key from Bing").fill(KEY);
  await owner.getByLabel("API key from Bing").press("Enter");
  await expect(owner.getByTestId("owner-bing")).toContainText("There is nothing more to do here.");
  await owner.getByRole("button", { name: "Finish" }).press("Enter");
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText("Thank you, the data is connected");
  await page.goto(`/sites/${id}/connect?open=bing`);
  await expect(card(page)).toContainText("Connected through the link for the owner of the website.");
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`@screen:traffic [F9.5] [F8.4] Bing on every screen says what is known, passes axe and fits (${locale}, ${colorScheme})`, async ({ browser }) => {
      test.setTimeout(240_000);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      const isPolish = locale === "pl-PL";
      await signIn(page, createMember("bingscreens"));
      const host = newHost();
      const id = approved(host);
      studied(id, ["/", "/cennik", "/nowa", "/oferta", "/stara"]);
      const look = async (state: string, path: string) => {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          await page.waitForLoadState("networkidle");
          if (path.includes("/traffic")) await unfoldAll(page);
          const at = `${state} at ${width} px`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await page.locator("[data-slot=table-container]").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          await page.screenshot({ path: `e2e/results/bing/${locale}-${colorScheme}-${width}-${state}.png`, fullPage: true });
        }
      };
      const traffic = `/sites/${id}/traffic?part=bing`;
      await look("card-empty", `/sites/${id}/connect?open=bing`);
      await page.goto(`/sites/${id}/connect?open=owner`);
      await page.getByTestId("owner-link").getByRole("button", { name: isPolish ? "Utwórz link" : "Make a link" }).click();
      await look("owner", new URL(await page.getByTestId("owner-link").getByRole("textbox").inputValue()).pathname);
      await look("traffic-empty", traffic);
      await control({ keys: { [KEY]: [own(host)] }, unknown: ["/nowa"], unvisited: ["/oferta"], broken: ["/stara"], silent: ["/cennik"] });
      await page.goto(`/sites/${id}/connect?open=bing`);
      await card(page).getByLabel(isPolish ? "Klucz API z Bing" : "API key from Bing").fill(KEY);
      await card(page).getByRole("button", { name: isPolish ? "Sprawdź i połącz" : "Check and connect" }).click();
      await expect(card(page).locator("dl")).toBeVisible();
      await read(id);
      await look("card-connected", `/sites/${id}/connect?open=bing`);
      await look("traffic", traffic);
      const pages = page.getByTestId("bing-pages");
      await expect(page.getByTestId("bing-sitemaps")).toContainText(isPolish ? "Stan: Success. Adresów w mapie: 14." : "State: Success. Addresses in it: 14.");
      for (const words of isPolish ? ["Bing nie zna adresu.", "Bing zna adres i jeszcze go nie odwiedził.", /odpowiedź 200\./, /odpowiedź 404\./, "brak danych"] : ["Bing does not know the address.", "Bing knows the address and has not visited it.", /answer 200\./, /answer 404\./, "no data"]) await expect(pages).toContainText(words);
      await expect(page.getByTestId("traffic-bing")).toContainText(isPolish ? "co najmniej 120" : "at least 120");
      await look("sheet", `/sites/${id}/traffic?figure=bing_price_impressions`);
      await expect(page.getByRole("dialog").getByRole("row").filter({ hasText: "naprawa ekspresu cena" })).toContainText("40");
      await look("page-sheet", `/sites/${id}?page=%2Fnowa`);
      await expect(page.getByTestId("page-bing")).toContainText(isPolish ? "Bing nie zna adresu." : "Bing does not know the address.");
      sql(`update site_source set state = 'needs_attention', last_error_code = 'bing_key_refused' where site_id = '${id}' and kind = 'bing'`);
      await look("card-attention", `/sites/${id}/connect?open=bing`);
      await look("traffic-attention", traffic);
      sql(`update site_source set state = 'not_connected', last_error_code = null where site_id = '${id}' and kind = 'bing'`);
      await look("traffic-gone", traffic);
    });

const changed = (id: string, address: string) => sql(`insert into site_change (site_id, page_id, at, field, before, after, planned) select site_id, id, date_trunc('milliseconds', now()), 'title', 'Stary', 'Nowy', false from page where site_id = '${id}' and address = '${address}'`);
/** The worker sends what waits now, not in its own time. */
const submitted = async (id: string, channel: string, url: string) => {
  sql(`insert into run_plan (site_id, kind, starts_at) values ('${id}', 'submission', date_trunc('second', now())) on conflict (site_id, kind) do update set starts_at = excluded.starts_at`);
  await expect.poll(() => sql(`select count(*) from change_submission where site_id = '${id}' and channel = '${channel}' and url = '${url}'`), { timeout: 90_000 }).toBe("1");
};

test("@screen:connect [F8.3] [F8.4] [C10] the key file, a missing and a valid one, changed pages sent, and switched off, by keyboard", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page, createMember("indexnow"));
  const host = newHost();
  const id = createSite(host).split("\n")[0];
  studied(id, ["/", "/oferta", "/cennik"]);
  const panel = page.getByTestId("submit-indexnow");
  await page.goto(`/sites/${id}/connect?open=changes`);
  await expect(page.getByTestId("submit-bing")).toContainText("Connect Bing Webmaster Tools first.");
  await panel.getByRole("button", { name: "Make the key" }).press("Enter");
  const key = await panel.getByLabel("Content of the file").inputValue();
  await expect(panel.getByLabel("File name")).toHaveValue(`${key}.txt`);
  await expect(panel.getByLabel("Address at which it has to open")).toHaveValue(`https://${host}/${key}.txt`);
  const check = panel.getByRole("button", { name: "Check the file and switch on" });
  await check.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("tick the box");
  await expect(panel.getByRole("checkbox")).toBeFocused();
  await expect(panel.getByRole("checkbox")).toHaveAccessibleDescription(/tick the box/);
  await panel.getByRole("checkbox").press("Space");
  await check.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("the file does not open under this address");
  await website({ files: { [`${host}/${key}.txt`]: key } });
  // The answer is on the screen a moment before the button takes the next press.
  await expect(check).toBeEnabled();
  await check.press("Enter");
  await expect(toast(page, "IndexNow is on")).toBeVisible();
  await expect(panel).toContainText("The key file was in order on");
  // Switching it on sends at once; a change that comes before that is over would go with it and never wait.
  await expect.poll(() => sql(`select count(*) from run where site_id = '${id}' and kind = 'submission' and finished_at is not null`), { timeout: 90_000 }).toBe("1");

  await tellIndexNow({ status: 202 });
  changed(id, "/oferta");
  await page.reload();
  await expect(panel).toContainText("Addresses waiting to be sent: 1.");
  await submitted(id, "indexnow", `https://${host}/oferta`);
  await page.reload();
  await expect(page.getByTestId("submissions-last")).toContainText("accepted, the key was still being checked");
  await expect(page.getByTestId("submissions-last")).toContainText("It does not mean that the page is in the index.");
  await expect(panel).toContainText("Addresses waiting to be sent: 0.");
  const log = (await (await fetch(`${FAKE}/indexnow/log`)).json()) as { body: { host: string } }[];
  expect(log.filter(({ body }) => body.host === host)).toMatchObject([{ body: { key, keyLocation: `https://${host}/${key}.txt`, urlList: [`https://${host}/oferta`] } }]);

  await control({ keys: { [KEY]: [own(host)] }, quota: 1 });
  // After a reload the page shows its header first; a key pressed on a row that is not shown yet goes nowhere.
  await expect(page.locator("#bing summary").first()).toBeVisible();
  await page.locator("#bing summary").first().press("Enter");
  await card(page).getByLabel("API key from Bing").fill(KEY);
  await card(page).getByLabel("API key from Bing").press("Enter");
  await page.getByTestId("submit-bing").getByRole("button", { name: "Switch on for Bing" }).press("Enter");
  await expect(toast(page, "Changed pages will be sent to Bing")).toBeVisible();
  changed(id, "/cennik");
  changed(id, "/oferta");
  await submitted(id, "bing", `https://${host}/cennik`);
  await page.reload();
  await expect(page.getByTestId("submit-bing")).toContainText("Addresses waiting to be sent: 1.");
  await panel.getByRole("button", { name: "Switch off IndexNow" }).press("Enter");
  await expect(toast(page, "IndexNow is off")).toBeVisible();
  await expect(panel.getByRole("checkbox")).toBeVisible();
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`@screen:connect [F8.3] telling search engines passes axe and fits in every state (${locale}, ${colorScheme})`, async ({ browser }) => {
      test.setTimeout(240_000);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("submitscreens"));
      const host = newHost();
      const id = createSite(host).split("\n")[0];
      const look = async (state: string) => {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${id}/connect?open=changes`);
          await page.waitForLoadState("networkidle");
          const at = `${state} at ${width} px`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          await page.getByTestId("submissions").screenshot({ path: `e2e/results/bing/${locale}-${colorScheme}-${width}-submissions-${state}.png` });
        }
      };
      await look("empty");
      sql(`insert into indexnow (site_id, key) values ('${id}', '0123456789abcdef0123456789abcdef')`);
      await look("key");
      // Ahead of the worker's plans, so that nothing changes while it is looked at.
      sql(`update indexnow set enabled_at = now(), checked_at = now(), sitemap_at = now() where site_id = '${id}';
        insert into bing_source (site_id, site_url, sealed_key, confirmed_at, submit_since, quota_day, quota_month, quota_read_at) values ('${id}', 'https://${host}/', 'sealed', now(), now(), 0, 120, now());
        insert into site_source (site_id, kind, state) values ('${id}', 'bing', 'connected') on conflict (site_id, kind) do update set state = 'connected';
        insert into run_plan (site_id, kind, starts_at) values ('${id}', 'submission', now() + interval '1 day'), ('${id}', 'bing', now() + interval '1 day') on conflict do nothing;
        insert into change_submission (site_id, channel, url, covers, accepted, code, sent_at) select '${id}', 'indexnow', 'https://${host}/oferta/bardzo-dlugi-adres-podstrony-' || n, now(), true, null, '2026-12-20 08:00Z' from generate_series(1, 1200) n;
        insert into change_submission (site_id, channel, url, covers, accepted, code, sent_at) values ('${id}', 'indexnow', 'https://${host}/', now(), true, 'indexnow_key_pending', '2026-12-19 08:00Z'), ('${id}', 'bing', 'https://${host}/cennik', now(), false, 'too_many', '2026-12-21 08:00Z')`);
      await look("on");
      await expect(page.getByTestId("submissions-last")).toContainText(/(?:and|i\sjeszcze) 1.?199/);
      // Paused, partly read, with an answer that never came, and with Bing under another address.
      sql(`update indexnow set retry_at = now() + interval '1 hour', sitemap_partly = true where site_id = '${id}';
        update bing_source set site_url = 'https://www.${host}/' where site_id = '${id}';
        update change_submission set code = 'no_answer' where site_id = '${id}' and channel = 'bing'`);
      await look("held");
      await expect(page.getByTestId("submissions-last")).toContainText(/no clear answer: it is not known whether it was taken|brak jasnej odpowiedzi: nie wiadomo, czy zgłoszenie przyjęto/);
      await expect(page.getByTestId("submit-bing")).toContainText(/Needs attention|Wymaga uwagi/);
      await expect(page.getByTestId("submit-bing")).toContainText(`https://www.${host}/`);
      await expect(page.getByTestId("submit-indexnow")).toContainText(/A pause was asked for|poprosiła o\sprzerwę/);
      await expect(page.getByTestId("submit-indexnow")).toContainText(/Only a part of the sitemap|tylko część mapy/);
      await expect(page.getByTestId("submit-indexnow").getByRole("button")).toHaveText([/Switch off IndexNow|Wyłącz IndexNow/]);
      sql(`update bing_source set submit_since = null where site_id = '${id}'; update indexnow set retry_at = null, all_at = now() where site_id = '${id}'`);
      await look("cannot");
      await expect(page.getByTestId("submit-bing").getByRole("button")).toHaveCount(0);
      await expect(page.getByTestId("submit-indexnow")).toContainText(/can be submitted again on|można zgłosić ponownie/);
      sql(`update bing_source set submit_since = now(), site_url = 'https://${host}/' where site_id = '${id}';
        insert into page (site_id, address, kind, studied) values ('${id}', '/cennik', 'pricing', true);
        insert into site_change (site_id, page_id, at, field, before, after, planned) select site_id, id, now() + interval '1 minute', 'title', 'a', 'b', false from page where site_id = '${id}'`);
      await page.reload();
      await expect(page.getByTestId("submit-bing")).toContainText(/the quota of Bing was used up|limit Bing był wyczerpany/);
      sql(`update indexnow set problem = 'indexnow_key_refused', sitemap_at = null where site_id = '${id}';
        update site_source set state = 'needs_attention', last_error_code = 'bing_key_refused' where site_id = '${id}' and kind = 'bing'`);
      await look("stopped");
      await expect(page.getByTestId("submit-bing")).toContainText(/Reason: Bing refused the key\.|Powód: Bing odrzucił klucz\./);
      // Nothing is sent now, so nothing offers to send.
      await expect(page.getByTestId("submit-indexnow").getByRole("button")).toHaveText([/Check the file again|Sprawdź plik ponownie/, /Switch off IndexNow|Wyłącz IndexNow/]);
    });

/** The page as a look of today found it. */
const readToday = (id: string, address: string, title: string) => sql(`with one as (insert into run (site_id, kind, status, finished_at) values ('${id}', 'drift', 'done', now()) returning id)
  insert into site_probe (site_id, run_id, page_id, kind, address, agent, status_code, facts, at) select '${id}', one.id, page.id, 'page', page.address, 'browser', 200, jsonb_build_object('page', jsonb_build_object('title', '${title}', 'amounts', '[]'::jsonb)), now() from one, page where page.site_id = '${id}' and page.address = '${address}'`);
const connectedInBing = (id: string, host: string) => sql(`insert into bing_source (site_id, site_url, sealed_key, confirmed_at) values ('${id}', 'https://${host}/', 'sealed', now() - interval '40 days');
  insert into site_source (site_id, kind, state) values ('${id}', 'bing', 'connected') on conflict (site_id, kind) do update set state = 'connected';
  insert into run_plan (site_id, kind, starts_at) values ('${id}', 'bing', now() + interval '1 day') on conflict (site_id, kind) do update set starts_at = excluded.starts_at`);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

test("@screen:traffic [F8.4] [F8.G] a member copies the title from Bing for an offer page, by keyboard", async ({ page }) => {
  await signIn(page, createMember("bingtitle"));
  const host = newHost();
  const id = approved(host);
  studied(id, ["/", "/oferta"]);
  connectedInBing(id, host);
  readToday(id, "/oferta", "Naprawa ekspresów: cennik 2026");
  await page.goto(`/sites/${id}/traffic?part=bing`);
  await page.waitForLoadState("networkidle");
  const pages = page.getByTestId("bing-pages");
  const field = pages.getByLabel("Title that Bing shows");
  // Closed until it is asked for. The home page sells nothing by itself.
  await pages.locator("summary").filter({ hasText: "Title that Bing shows" }).press("Enter");
  await expect(field).toHaveCount(1);
  await expect(field).toHaveAccessibleName(`Title that Bing shows: https://${host}/oferta`);
  await expect(pages).toContainText("nobody knows which one Bing holds");
  await field.press("Enter");
  await expect(field).toHaveAccessibleDescription(/Paste the title/);
  await expect(field).toBeFocused();
  await field.fill("Serwis kawowy Kraków");
  await field.press("Enter");
  await expect(pages).toContainText("Bing shows another title: “Serwis kawowy Kraków”.");
  await field.fill("Naprawa ekspresów: cennik 2026");
  await field.press("Enter");
  await expect(pages).toContainText("Bing shows today’s title.");
  await expect(field).toHaveCount(0);
});

test("@screen:traffic [F9.5] the files of Copilot citations: refused, imported, replaced, dropped, and with a period", async ({ page }) => {
  await signIn(page, createMember("copilot"));
  const host = newHost();
  const id = approved(host);
  await page.goto(`/sites/${id}/traffic?part=bing`);
  const panel = page.getByTestId("traffic-copilot");
  const file = panel.getByLabel("Exported file (CSV)");
  const submit = panel.getByRole("button", { name: "Import" });
  await expect(panel.getByTestId("copilot-files")).toContainText("Citations by day: not imported yet");
  await unfold(page, "Import from Bing");
  await file.setInputFiles(csv("dni.csv", `Dzień;Cytowania\n${daysAgo(3)};4\n`));
  await submit.press("Enter");
  await expect(panel.getByRole("checkbox")).toBeFocused();
  await expect(panel.getByRole("checkbox")).toHaveAccessibleDescription(/tick the box/);
  await panel.getByRole("checkbox").press("Space");
  // The answer is on the screen a moment before the button takes the next press.
  await expect(submit).toBeEnabled();
  await submit.press("Enter");
  await expect(file).toHaveAccessibleDescription(/does not know these columns: Dzień, Cytowania\. Nothing was imported/);
  await file.setInputFiles(csv("days.csv", `Date,Citations\n${daysAgo(5)},4\n${daysAgo(3)},6\n`));
  await submit.press("Enter");
  await expect(toast(page, "Imported. Days added: 2, changed: 0")).toBeVisible();
  await expect(panel).toContainText("data for 2 of 28 days");
  await expect(panel).toContainText("Days that the files do not hold");

  // Dropped on the field, a newer file replaces the day it repeats.
  await panel.getByRole("checkbox").check();
  const data = await page.evaluateHandle((text) => {
    const all = new DataTransfer();
    all.items.add(new File([text], "days.csv", { type: "text/csv" }));
    return all;
  }, `Date,Citations\n${daysAgo(3)},9\n${daysAgo(2)},1\n`);
  await file.dispatchEvent("drop", { dataTransfer: data });
  await submit.press("Enter");
  await expect(toast(page, "Imported. Days added: 1, changed: 1")).toBeVisible();
  await expect(panel.getByRole("link", { name: /Citations in Copilot and Bing/ })).toBeVisible();
  expect(sql(`select sum(citations) from copilot_row where site_id = '${id}'`)).toBe("14");

  await panel.getByRole("checkbox").check();
  await file.setInputFiles(csv("pages.csv", `Page,Citations\nhttps://${host}/oferta,12\n`));
  await submit.press("Enter");
  await expect(panel.getByText("does not say which days it covers")).toBeVisible();
  await expect(panel.getByRole("checkbox")).toBeChecked();
  // A question, not a mistake.
  await expect(panel.getByLabel("First day")).toBeFocused();
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`@screen:traffic [F9.5] [F8.4] titles and Copilot citations pass axe and fit (${locale}, ${colorScheme})`, async ({ browser }) => {
      test.setTimeout(240_000);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      const isPolish = locale === "pl-PL";
      const member = createMember("copilotscreens");
      await signIn(page, member);
      const host = newHost();
      const id = approved(host);
      studied(id, ["/", "/oferta", "/cennik"]);
      connectedInBing(id, host);
      const look = async (state: string, query = "?part=bing") => {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${id}/traffic${query}`);
          await page.waitForLoadState("networkidle");
          await unfoldAll(page);
          const at = `${state} at ${width} px`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await page.locator("[data-slot=table-container]").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          await page.screenshot({ path: `e2e/results/bing/${locale}-${colorScheme}-${width}-copilot-${state}.png`, fullPage: true });
        }
      };
      await look("empty");
      const imported = (report: string, from: number, to: number, at: number, rows: string) => sql(`with one as (insert into copilot_import (site_id, report, from_day, to_day, added, changed, at, by) select '${id}', '${report}', '${daysAgo(from)}', '${daysAgo(to)}', 3, 1, now() - interval '${at} days', id from "user" order by created_at desc limit 1 returning id) insert into copilot_row (site_id, import_id, day, key, citations, pages, share) select '${id}', one.id, x.* from one, (${rows}) x`);
      imported("daily", 40, 16, 15, `select current_date - n, null::text, n * 7, n % 5, null::float8 from generate_series(16, 40) n where n <> 20`);
      imported("queries", 60, 31, 30, `select null::date, 'naprawa ekspresu ciśnieniowego w bardzo długim zapytaniu ' || n, 900 / n, null::int, 12.5 from generate_series(1, 14) n`);
      imported("queries", 30, 2, 1, `select null::date, 'naprawa ekspresu ciśnieniowego w bardzo długim zapytaniu ' || n, 1200 / n, null::int, 100.0 / n from generate_series(2, 15) n`);
      imported("pages", 30, 2, 1, `select null::date, 'https://${host}/oferta/bardzo-dlugi-adres-podstrony-bez-przerw-' || n, 1200 / n, null::int, null::float8 from generate_series(1, 12) n`);
      sql(`insert into bing_title (page_id, site_id, at, by, said, today) select page.id, '${id}', now(), (select id from "user" order by created_at desc limit 1), 'Zupełnie inny tytuł', 'Oferta' from page where site_id = '${id}' and address = '/oferta'`);
      await look("full");
      const panel = page.getByTestId("traffic-copilot");
      await expect(panel.getByTestId("copilot-files")).toContainText(isPolish ? "Minęło ponad 14 dni. Zaimportuj nowy plik." : "That was more than 14 days ago. Import a new file.");
      await expect(panel).toContainText(isPolish ? "Widoczne: 10 z 14." : "Shown 10 of 14.");
      await expect(page.getByTestId("bing-pages")).toContainText(isPolish ? "Bing pokazuje inny tytuł: „Zupełnie inny tytuł”." : "Bing shows another title: “Zupełnie inny tytuł”.");
      await look("sheet", "?figure=copilot_citations");
      await expect(page.getByRole("dialog").getByRole("row")).toHaveCount(25);
      await look("sheet-pages", "?figure=copilot_cited_pages");
    });
