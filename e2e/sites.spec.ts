import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, createSite, expect, measure, newUserPage, signIn, sql, test, wcagViolations } from "./fixtures";

const newHost = (label: string) => `e2e-${label}-${randomBytes(4).toString("hex")}.example`;
const row = (page: Page, host: string) => page.getByRole("row").filter({ hasText: host });

test("a run streams to two open pages, also over a broken connection, and the sentence ends with the next run", async ({ browser }) => {
  test.setTimeout(60_000);
  const [member, host] = [createMember("live"), newHost("live")];
  const id = createSite(host);
  sql(`update site set measure_since = now() where id = '${id}'; insert into run_plan (site_id, kind, starts_at) values ('${id}', 'cycle', now() + interval '40 days')`);
  const [one, two] = [await newUserPage(browser), await newUserPage(browser)];
  try {
    for (const page of [one, two]) {
      await signIn(page, member, { path: "/sign-in?next=%2Fsites" });
      await expect(row(page, host)).toContainText("Next time:");
    }
    measure(host);
    for (const page of [one, two]) await expect(row(page, host)).toContainText(/Working.*, \d of \d/);
    await two.context().setOffline(true);
    await expect(row(one, host)).toContainText(/Asking ChatGPT, [3-6] of 6/, { timeout: 15_000 });
    await two.context().setOffline(false);
    for (const page of [one, two]) await expect(row(page, host)).toContainText(/Waiting.*Next time: .*repeat measurement/, { timeout: 25_000 });
  } finally {
    sql(`delete from site where id = '${id}'`);
  }
  for (const page of [one, two]) await expect(row(page, host)).toHaveCount(0, { timeout: 20_000 });
});

test("the list reads the same in both languages, themes and widths, and has no accessibility finding", async ({ browser }) => {
  const host = newHost("list");
  const id = createSite(host);
  // It works and needs a person: the list says the more urgent of the two.
  sql(`insert into site_source (site_id, kind, state, last_error_code) values ('${id}', 'gsc', 'needs_attention', 'timeout');
       with r as (insert into run (site_id, kind, status, started_at) values ('${id}', 'monthly', 'running', now()) returning id)
       insert into run_step (run_id, position, key, status, done, total, started_at) select id, 0, 'test_read', 'running', 1, 3, now() from r`);
  try {
    for (const [locale, colorScheme, width, sentence] of [["pl-PL", "light", 390, "Wymaga CiebieSearch Console. Powód: brak odpowiedzi na czas"], ["en-GB", "dark", 1440, "Needs youSearch Console. Reason: no answer in time"]] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, viewport: { width, height: 900 } });
      // The language of the first visit stays with the member.
      await signIn(page, createMember("list"), { path: "/sign-in?next=%2Fsites" });
      await expect(row(page, host)).toContainText(sentence);
      expect(await wcagViolations(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`list-${width}.png`) });
      await page.context().close();
    }
  } finally {
    sql(`delete from site where id = '${id}'`);
  }
});

test("the stream refuses a stranger and a wrong address, and ends for somebody who signed out elsewhere", async ({ browser, request }) => {
  expect((await request.get("/api/live")).status()).toBe(401);
  const member = createMember("stream");
  const page = await newUserPage(browser);
  await signIn(page, member, { path: "/sign-in?next=%2Fsites" });
  expect((await page.request.get("/api/live?site=nonsense")).status()).toBe(400);
  expect((await page.request.get("/api/live?after=-1")).status()).toBe(400);
  await expect(page.getByRole("heading", { level: 1, name: "All sites" })).toBeVisible();
  sql(`delete from session where user_id = (select id from "user" where email = '${member.email}')`);
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 25_000 });
});
