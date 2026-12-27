import { createMember, choose, expect, hydrated, isShort, menu, newUserPage, primaries, signIn, sql, test, toast, unfoldAll, wcagViolations } from "./fixtures";
import { anew, approved, auditZero, connected, createAuditedSite, FAKE, forget, studied, watch } from "./invented";

const HOST = "wzor.example";
const OFFER = "/oferta/stoly";

test.beforeEach(anew);
test.afterAll(forget);

/** The daily look, as if it were six in the morning. The app stores times to the millisecond and takes a plan by its time. */
const look = (siteId: string) => sql(`insert into run_plan (site_id, kind, starts_at) values ('${siteId}', 'drift', date_trunc('milliseconds', now())) on conflict (site_id, kind) do update set starts_at = excluded.starts_at`);
const looks = (siteId: string) => expect.poll(() => sql(`select count(*) from run where site_id = '${siteId}' and kind = 'drift' and status = 'done'`), { timeout: 90_000 });
/** How many days there are from today to the planned measurement, on the calendar of the site. */
const daysToCycle = (siteId: string) => expect.poll(() => (watch(), sql(`select (starts_at at time zone 'Europe/Warsaw')::date - (now() at time zone 'Europe/Warsaw')::date || ' ' || to_char(starts_at at time zone 'Europe/Warsaw', 'HH24:MI') from run_plan where site_id = '${siteId}' and kind = 'cycle'`)), { timeout: 60_000, intervals: [3000] });

test("@screen:changes [F9.7] [U.8] repeating is switched on, a changed title raises an alert, is checked and marked as planned, and the next measurement moves, by keyboard", async ({ page }) => {
  test.setTimeout(600_000);
  await connected(page);
  const siteId = approved(HOST);
  studied(siteId, ["/", OFFER]);
  await auditZero(page, siteId);

  // The cost and the first date come before the yes, and a no changes nothing.
  await page.goto(`/sites/${siteId}/cost`);
  const rhythm = page.getByRole("combobox", { name: "Repeating the measurement" });
  const dialog = page.getByRole("alertdialog");
  const turnOn = async () => {
    await hydrated(rhythm);
    await rhythm.press("Enter");
    await page.getByRole("option", { name: "After changes and every month" }).press("Enter");
    await expect(dialog).toContainText("The first time:");
    await expect(dialog).toContainText("$");
  };
  await expect(rhythm).toContainText("Off");
  await turnOn();
  await page.keyboard.press("Escape");
  await expect(rhythm).toBeFocused();
  expect(sql(`select measure_since is null from site where id = '${siteId}'`)).toBe("t");
  await turnOn();
  await dialog.getByRole("button", { name: "Switch repeating on" }).press("Enter");
  await expect(toast(page, "The measurement will be repeated")).toBeVisible();
  await expect(rhythm).toContainText("After changes and every month");
  await daysToCycle(siteId).toBe("30 06:00");

  // The first look has nothing to compare with. The visit of the home page is on the screen.
  await looks(siteId).toBe("1");
  await page.goto(`/sites/${siteId}/changes`);
  await expect(page.getByTestId("watch-status")).toContainText(/The website answers in .*checked/);
  await expect(page.getByTestId("conclusion")).toHaveText("Nothing needs your attention.");
  await expect(page.getByRole("main")).toContainText("We have not seen a change yet");

  // A member was here before the owner of the website changes a title.
  await page.goto(`/sites/${siteId}`);
  await expect(page.getByTestId("conclusion")).toBeVisible();
  await expect(page.getByTestId("since-visit")).toHaveCount(0);
  await expect.poll(() => sql(`select count(*) from site_visit where site_id = '${siteId}'`)).toBe("1");
  sql(`update site_visit set seen_at = now() - interval '2 hours' where site_id = '${siteId}'`);
  await fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify({ edit: { host: HOST, path: OFFER, from: "Stoły na wymiar", to: "Stoły dębowe na wymiar" } }) });
  look(siteId);
  await looks(siteId).toBe("2");
  await expect.poll(() => sql(`select string_agg(distinct field, ' ' order by field) || ' ' || bool_and(checked is not null) from site_change where site_id = '${siteId}'`), { timeout: 90_000 }).toMatch(/title true$/);

  await page.reload();
  const since = page.getByTestId("since-visit");
  // Audit zero ended within those two hours as well.
  await expect(since.getByRole("listitem")).toHaveCount(2);
  await since.getByRole("link", { name: "1 finished measurement" }).press("Enter");
  await expect(page.getByTestId("report")).toBeVisible();
  await page.goBack();
  await since.getByRole("link", { name: /to look at$/ }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`/sites/${siteId}/changes$`));
  const item = menu(page).getByRole("link", { name: /^Changes and alerts/ });
  await expect(item).toContainText("1");
  const list = page.getByRole("list", { name: "Changes on the website" });
  const change = list.getByRole("listitem").filter({ hasText: "The title changed" }).filter({ hasText: OFFER });
  await expect(change).toContainText("Stoły na wymiar");
  await expect(change).toContainText("Stoły dębowe na wymiar");
  await expect(change).toContainText("Change checked");

  const decide = change.getByRole("button", { name: /^Decide/ });
  await hydrated(decide);
  await decide.press("Enter");
  await expect(dialog).toContainText("Was this change planned?");
  await page.keyboard.press("Escape");
  await expect(decide).toBeFocused();
  await decide.press("Enter");
  await dialog.getByLabel("Note (optional)").fill("Nowy cennik stołów");
  await dialog.getByRole("button", { name: "Planned", exact: true }).press("Enter");
  await expect(toast(page, "Marked as planned: 1")).toBeVisible();
  await expect(change).toContainText("Planned");
  await expect(change).toContainText("Nowy cennik stołów");
  await expect(item).not.toContainText("1");
  await daysToCycle(siteId).toBe("14 06:00");

  // Off is off at once.
  await page.goto(`/sites/${siteId}/cost`);
  await expect(page.getByTestId("next-measurement")).toContainText("Planned for");
  await hydrated(rhythm);
  await choose(rhythm, "Off");
  await expect(toast(page, "The measurement is no longer repeated")).toBeVisible();
  expect(sql(`select count(*) from run_plan where site_id = '${siteId}' and kind = 'cycle'`)).toBe("0");
  expect(sql(`select count(*) from run where site_id = '${siteId}' and kind = 'cycle'`)).toBe("0");
});

/** Alerts of every kind that a screen shows, changes of every field, and a member who was here two hours ago. The website is not invented, so it stays down. */
function full(host: string, email: string) {
  const { siteId } = createAuditedSite(host);
  studied(siteId, ["/", "/oferta/przeglad-ekspresow-automatycznych"]);
  sql(`
    update site set measure_since = now(), probed_at = now(), language = 'pl' where id = '${siteId}';
    update run set finished_at = now() - interval '20 days', created_at = now() - interval '20 days' where site_id = '${siteId}';
    insert into site_outage (site_id, agent, since, confirmed_at, status, second) values ('${siteId}', 'browser', now() - interval '25 minutes', now() - interval '20 minutes', 503, 'blocked');
    insert into site_outage (site_id, agent, since, confirmed_at, until, status) values ('${siteId}', 'browser', now() - interval '90 minutes', now() - interval '85 minutes', now() - interval '70 minutes', 503);
    insert into site_source (site_id, kind, state) values ('${siteId}', 'gsc', 'connected') on conflict (site_id, kind) do update set state = 'connected';
    insert into page_inspection (site_id, page_id, day, verdict) select site_id, id, current_date - d, 'NEUTRAL' from page cross join (values (1), (4)) days (d) where site_id = '${siteId}' and kind = 'offer';
    insert into run_plan (site_id, kind, starts_at) values ('${siteId}', 'cycle', now() + interval '10 days'), ('${siteId}', 'drift', now() + interval '9 hours') on conflict (site_id, kind) do update set starts_at = excluded.starts_at;
    insert into run (site_id, kind, status, created_at) select '${siteId}', 'drift', 'done', now() - d * interval '1 day' from generate_series(1, 12) d where d <> 5;
    insert into site_change (site_id, page_id, at, field, before, after, planned, note, marked_at, checked)
      select '${siteId}', case when field in ('robots', 'sitemap') then null else p.id end, now() - n * interval '26 minutes', field, old, new, meant, note, case when marked then now() end, checked::jsonb
      from (values
        (1, 'title', 'Przegląd ekspresu w Krakowie', 'Przegląd ekspresu automatycznego w Krakowie i okolicach, z dojazdem do biura', false, null, false, '{"at":"2026-12-20T06:00:00Z","ok":true,"codes":[],"stale":[]}'),
        (2, 'price', '90 pln', '120 pln', false, null, false, '{"at":"2026-12-20T06:00:00Z","ok":false,"codes":["numbers_unregistered","price_in_data"],"stale":["/cennik"]}'),
        (3, 'robots', 'Allow: /', 'Disallow: /oferta', false, null, false, null),
        (4, 'sitemap', '/oferta/stara', null, true, 'Stara oferta zniknęła ze strony', true, null),
        (5, 'jsonld', 'Service', 'Service, Offer', false, null, true, '{"at":"2026-12-20T06:00:00Z","ok":true,"codes":[],"stale":[]}'),
        (6, 'date', '2026-11-02', '2026-12-20', false, null, false, null)) c (n, field, old, new, meant, note, marked, checked)
      join page p on p.site_id = '${siteId}' and p.kind = 'offer';
    insert into site_visit (site_id, user_id, seen_at) select '${siteId}', id, now() - interval '2 hours' from "user" where email = '${email}';`);
  return siteId;
}

for (const [locale, colorScheme] of [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const)
  test(`@screen:changes changes and alerts pass axe, keep to their words and never scroll sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const member = createMember("changes");
    const [siteId, early] = [full("zgubiona.example", member.email), approved("wpis.example")];
    const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
    await signIn(page, member);
    for (const [state, path, shown] of [["open", `/sites/${siteId}/changes`, "alerts"], ["all", `/sites/${siteId}/changes?view=all`, "changes"], ["before", `/sites/${early}/changes`, "conclusion"], ["overview", `/sites/${siteId}`, "since-visit"], ["cost", `/sites/${siteId}/cost`, "next-measurement"]])
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expect(page.getByTestId(shown)).toBeVisible();
        if (state === "open") await expect(page.getByTestId("changes-by-day")).toBeVisible();
        const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
        expect((await primaries(page)).length, at).toBeLessThanOrEqual(1);
        if (width === 1440 && path.includes("/changes")) await isShort(page, { words: 600, height: 1800 }, ".no-row");
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/changes-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        await unfoldAll(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
        expect(await wcagViolations(page), at).toEqual([]);
      }
    // Both dialogs, with what they ask about.
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/sites/${siteId}/changes`);
      const decide = page.getByTestId("changes").getByRole("listitem").getByRole("button").first();
      await hydrated(decide);
      await decide.click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      expect(await wcagViolations(page), `dialog at ${width} px, ${locale}, ${colorScheme}`).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/changes-dialog-${width}-${locale}-${colorScheme}.png` });
    }
  });
