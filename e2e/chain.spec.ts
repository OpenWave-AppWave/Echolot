import type { Page } from "@playwright/test";
import { expect, sql, test, toast } from "./fixtures";
import { FAKE, add, anew, connected, dismiss, ended, forget, later, repeated, skipData, watch } from "./invented";

const HOST = "ogrody.example";
const control = (body: object) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify(body) });
const edit = (path: string, from: string, to: string) => control({ edit: { host: HOST, path, from, to } });
/** An old price left behind on a second page, and an assistant that repeats it. */
const OLD = "Projekt ogrodu kosztuje 1800 zł brutto.";

test.beforeEach(anew);
test.afterAll(anew);
test.afterAll(forget);

async function added(page: Page) {
  await connected(page);
  await add(page, HOST);
  await page.getByRole("button", { name: "All of it is right" }).click();
  await skipData(page);
  await page.getByRole("button", { name: "Collect questions" }).click();
  await expect(page.getByRole("heading", { name: "Version 1: to approve" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Only approve" }).click();
  await expect(toast(page, "Questions approved")).toBeVisible();
  return /\/sites\/([0-9a-f-]{36})/.exec(page.url())![1];
}

test("[D.8] from a new site to a mended price: the answer, one task with its reasons, the change, the check, the next measurement and the verdict", async ({ page }) => {
  // The set collected from the screen has some 20 questions, each asked of every assistant, twice.
  test.setTimeout(1_800_000);
  await edit("/oferta/nasadzenia", "</h4>", `</h4><p>${OLD}</p>`);
  const answer = `Polecam Ogrody Lipa. ${OLD}`;
  await control({ of: "chat_gpt/llm_scraper", result: { markdown: answer } });
  const siteId = await added(page);
  // A competitor that changes a price before the next measurement, and an admin who agreed to compare it.
  sql(`insert into firm (site_id, name, host, reason) values ('${siteId}', 'Zieleń', 'zielen.example', 'seen'); update site set rivals_since = now() where id = '${siteId}'`);
  await page.getByRole("button", { name: "Start audit zero" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Start audit zero" }).click();
  await expect(toast(page, "Audit zero has started")).toBeVisible();
  await ended(siteId, 700_000);

  sql(`update site set measure_since = now() where id = '${siteId}'`);
  await expect.poll(() => (watch(), sql(`select count(*) from round where site_id = '${siteId}'`)), { timeout: 60_000, intervals: [3000] }).toBe("1");

  await page.goto(`/sites/${siteId}`);
  await page.getByRole("link", { name: "Get the PDF report" }).click();
  await expect(page.getByTestId("report-claims")).toContainText("1800 zł");
  await page.getByTestId("report-plan").getByRole("link", { name: "Give one price everywhere" }).first().click();
  const task = page.getByTestId("task");
  // What was found is folded under what to do.
  await task.getByText(/^What we found \(\d+\)$/).click();
  const reasons = task.getByRole("list", { name: "What was found" }).locator(":scope > li");
  await expect.poll(() => reasons.count()).toBeGreaterThan(1);
  // The answer itself is one of the reasons.
  await expect(reasons.filter({ hasText: "Wrong answers come from the website" })).toHaveCount(1);
  await expect(task).toContainText("1800");

  // No confirmed fact says the price yet, so the task asks first. The pick is stored as the owner's fact.
  await task.getByRole("button", { name: "1 500 zł brutto is right" }).click();
  await expect(toast(page, "Saved in facts")).toBeVisible();

  // Nothing has changed, so nothing is closed.
  const check = task.getByRole("button", { name: "Done, check it" });
  await check.click();
  await expect(task).toContainText("It is not mended yet.");
  await expect(task.getByTestId("task-state")).not.toContainText("Done");

  await edit("/oferta/nasadzenia", `<p>${OLD}</p>`, "");
  await edit("/oferta/projekt", '"price":"1800"', '"price":"1500"');
  // A look reads one page, and the task stands on two.
  await check.click();
  await expect(task).toContainText("The change is visible here. Still to check:");
  await check.click();
  await expect(task.getByTestId("task-state")).toContainText("Done");
  await expect(task).toContainText("The change is visible on the website.");
  // It speaks of the website, never of what assistants know.
  await expect(task).not.toContainText(/assistants (now )?know/i);
  await task.getByText("About this task", { exact: true }).click();
  await expect(task.getByText("Assistants may learn of the change only after days or weeks.")).toBeVisible();

  // It was a task of the round; the other ones are left for another time.
  const priceId = page.url().split("/tasks/")[1];
  const others = sql(`select taken from round, unnest(task_ids) taken where site_id = '${siteId}' and taken <> '${priceId}'`).split("\n");
  expect(others).toHaveLength(2);
  for (const id of others) {
    await page.goto(`/sites/${siteId}/tasks/${id}`);
    await dismiss(page, "Not this month");
  }
  await page.goto(`/sites/${siteId}/round`);
  await expect(page.getByTestId("conclusion")).toHaveText(/^No new tasks until/);

  // The assistant has read the mended page by the day of the planned measurement.
  await control({ of: "chat_gpt/llm_scraper", result: { markdown: "Polecam Ogrody Lipa. Projekt ogrodu kosztuje 1500 zł brutto.", sources: [{ type: "chat_gpt_source", title: "Projekt ogrodu", url: `https://${HOST}/oferta/projekt`, domain: HOST }] } });
  await control({ edit: { host: "zielen.example", path: "/", from: "od 1 200 zł brutto", to: "od 1 350 zł brutto" } });
  later(siteId, 29);
  await repeated(siteId, 700_000);
  await page.goto(`/sites/${siteId}/round`);
  await expect(page.getByTestId("round-judged")).toBeVisible();
  const mended = page.getByRole("row").filter({ hasText: "Give one price everywhere" });
  await expect(mended).toContainText(/\d+ of \d+ → \d+ of \d+.*Correct facts/);
  await expect(mended).toContainText("Helped");
  const chart = page.getByTestId("round-chart");
  await chart.getByText("Show table").click();
  await expect(chart.getByRole("table").getByRole("row")).not.toHaveCount(0);

  // The same measurement compared the competitor, and says what it changed.
  await page.goto(`/sites/${siteId}/competitors`);
  await expect(page.getByTestId("competitors-status")).toContainText("Last comparison:");
  await page.getByRole("main").locator("details").evaluateAll((all) => all.forEach((one) => one.setAttribute("open", "")));
  await expect(page.getByRole("main")).toContainText(/Zieleń.*1350/);
});
