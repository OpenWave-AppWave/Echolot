import { randomBytes } from "node:crypto";
import { createMember, createSite, expect, measure, newUserPage, signIn, sql, test, web, worker } from "./fixtures";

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
  await signIn(page, createMember("restart"));
  const home = page.getByRole("heading", { level: 1, name: "Home" });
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
