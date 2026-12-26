import { randomBytes } from "node:crypto";
import { createMember, createSite, expect, measure, newUserPage, signIn, sql, test, wcagViolations, web, worker } from "./fixtures";
import { anew, auditZero, connected, firm } from "./invented";

test("a worker killed in the middle of a step loses nothing and repeats nothing", async () => {
  test.setTimeout(180_000);
  const prefix = `e2e-kill-${randomBytes(4).toString("hex")}`;
  // Four at once, each cut at another moment.
  const hosts = [1, 2, 3, 4].map((n) => `${prefix}-${n}.example`);
  const ours = `site_id in (select id from site where host like '${prefix}-%')`;
  const count = (query: string) => Number(sql(`select count(*) from ${query}`));
  try {
    for (const host of hosts) {
      createSite(host);
      measure(host);
    }
    expect(() => measure(hosts[3])).toThrow(/already under way/);
    await expect.poll(() => count(`run_event where type = 'result_stored' and ${ours}`), { intervals: [100] }).toBeGreaterThanOrEqual(8);
    worker("kill", "-s", "KILL");
    expect(count(`run where status = 'running' and ${ours}`)).toBeGreaterThan(0);
    worker("start");
    await expect.poll(() => count(`run where status = 'done' and ${ours}`), { timeout: 120_000, intervals: [1000] }).toBe(4);
    // 3 + 6 + 2 units in each run.
    expect(count(`run_event where type = 'result_stored' and ${ours}`)).toBe(44);
    expect(count(`(select distinct run_step_id, unit from run_event where type = 'result_stored' and ${ours}) stored`)).toBe(44);
    expect(count(`run_event where type = 'run_finished' and ${ours}`)).toBe(4);
    expect(sql(`select distinct s.done = s.total from run_step s join run r on r.id = s.run_id where ${ours}`)).toBe("t");
  } finally {
    worker("start");
    sql(`delete from site where host like '${prefix}-%'`);
  }
});

/** Audit zero as the rules before this version left it: Google was said not to hold a website that a daily reading shows. */
function countedByOlderRules(siteId: string, runId: string) {
  const others = JSON.stringify({ state: "found", organic: [{ rank: 1, url: "https://inna.example/", host: "inna.example", title: "Inna firma", text: null }], total: 1 });
  sql(`update site_probe set facts = facts || '${others}' where run_id = '${runId}' and (kind = 'phrase' or (kind = 'google' and address in ('brand', 'brand_service')));
    update site_probe set facts = facts || '{"state":"empty","organic":[],"total":null}' where run_id = '${runId}' and kind = 'google' and address = 'site';
    with p as (insert into phrase (site_id, text, country, language, origin) values ('${siteId}', 'projekt ogrodu kraków', 'PL', 'pl', 'made') returning id),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, location_code, core, on_maps, added_by) select id, '${siteId}', 'offer', 9000002, false, false, (select id from "user" limit 1) from p returning id)
      insert into position_reading (followed_id, surface, day, site_id, rank, url, depth) select id, 'google', current_date, '${siteId}', 3, 'https://ogrody.example/oferta/projekt', 20 from f;
    insert into task (site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id)
      values ('${siteId}', 'google_missing', '', 1, 'strong', 3, 's', 'us', 'technical', 'F8', false, jsonb_build_array(jsonb_build_object('code', 'google_missing', 'stage', 1, 'details', '{}'::jsonb, 'evidence', 'confirmed', 'tool', 'read_website', 'measuredAt', now(), 'rawResponseId', null)), '${runId}');
    update run_score set rules_version = 2 where run_id = '${runId}'`);
}

test("[U.2] after an upgrade a result is counted again for free, and a task that rested on a wrong reading says so", async ({ page }) => {
  test.setTimeout(420_000);
  await anew();
  try {
    await connected(page);
    const siteId = firm("ogrody.example");
    const runId = await auditZero(page, siteId);
    countedByOlderRules(siteId, runId);
    const paid = () => sql("select (select count(*) from provider_call), (select count(*) from model_call)");
    const before = paid();
    worker("restart");
    await expect.poll(() => sql(`select max(rules_version) from run_score where run_id = '${runId}'`), { timeout: 60_000 }).toBe("3");
    expect(paid()).toBe(before);

    await page.goto(`/sites/${siteId}`);
    const recounted = page.getByTestId("recounted");
    await recounted.getByText(/^Counted again on \w+ \d+, \d{4}$/).click();
    await expect(recounted.getByText(/We changed how results are counted and on \w+ \d+, \d{4} counted what was already stored again\. Nothing was measured anew\./)).toBeVisible();
    await expect(page.getByTestId("do-now")).not.toContainText("Get the website into Google");
    expect(await wcagViolations(page)).toEqual([]);
    // The task is named among the closed ones.
    await recounted.getByRole("link", { name: /^Withdrawn tasks: [1-9]\d*$/ }).press("Enter");
    await page.getByTestId("tasks-list").getByRole("link", { name: "Get the website into Google" }).press("Enter");
    const task = page.getByTestId("task");
    await expect(task).toContainText("This task rested on a wrong reading. Another reading from the same days shows the opposite.");
    await task.getByText(/^What happened \(\d+\)$/).click();
    await expect(task.getByText("Withdrawn, the app")).toBeVisible();
    // There is nothing to carry out: nobody is asked who will do it, and nothing is to be marked as done.
    await expect(task.getByRole("heading", { name: "Who will make the change?" })).toHaveCount(0);
    await expect(task.getByRole("button", { name: /^(I did it|Done, check it)$/ })).toHaveCount(0);
    expect(await wcagViolations(page)).toEqual([]);

    // The check itself shows both readings.
    await page.goto(`/sites/${siteId}?check=google_missing`);
    await expect(page.getByRole("dialog")).toContainText(/Positions in Google, .*projekt ogrodu kraków/);
    await page.goto(`/sites/${siteId}/runs/${runId}`);
    await expect(page.getByTestId("report-score")).toContainText("We changed how results are counted");
  } finally {
    worker("up", "-d", "--wait");
    await anew();
  }
});

test("[S.6] an open page stops its mark and says since when, once the worker is silent", async ({ browser }) => {
  test.setTimeout(90_000);
  const id = createSite(`e2e-silent-${randomBytes(4).toString("hex")}.example`);
  const page = await newUserPage(browser);
  try {
    await signIn(page, createMember("silent", "member"), { path: `/sites/${id}` });
    const status = page.getByTestId("site-status");
    await expect(status.locator(".animate-live")).toHaveCount(1);
    worker("stop");
    // As if it had stopped ten minutes ago; the page is not loaded again.
    sql(`update site set worker_seen_at = now() - interval '10 minutes' where id = '${id}'`);
    await expect(status).toContainText(/Needs you: Background work stands still, last sign: .*An administrator can repair this/, { timeout: 25_000 });
    await expect(page.locator(".animate-live")).toHaveCount(0);
  } finally {
    worker("up", "-d", "--wait");
    sql(`delete from site where id = '${id}'`);
  }
});

test("a page that is open while the web app restarts stays, and is live again afterwards", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = `e2e-restart-${randomBytes(4).toString("hex")}.example`;
  const page = await newUserPage(browser);
  await signIn(page, createMember("restart"), { path: "/sign-in?next=%2Fsites" });
  const home = page.getByRole("heading", { level: 1, name: "All sites" });
  await expect(home).toBeVisible();
  try {
    web("stop");
    // Longer than the browser waits before it connects again.
    await page.waitForTimeout(5000);
    await expect(home).toBeVisible();
  } finally {
    web("up", "-d", "--wait");
  }
  const id = createSite(host);
  try {
    await expect(page.getByRole("row").filter({ hasText: host })).toBeVisible({ timeout: 45_000 });
  } finally {
    sql(`delete from site where id = '${id}'`);
  }
});
