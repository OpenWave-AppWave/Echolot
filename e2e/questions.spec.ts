import type { Page } from "@playwright/test";
import { choose, createMember, expect, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { add, anew, connected, forget } from "./invented";

/** A confirmed profile with its tools, and the questions collected from it. */
async function collected(page: Page) {
  await connected(page);
  await add(page, "kowalski.example");
  await page.getByRole("button", { name: "Save the profile" }).click();
  await page.getByRole("link", { name: "Next: questions" }).click();
  await page.getByRole("button", { name: "Collect questions" }).click();
  await expect(page.getByRole("heading", { name: "Version 1: to approve" })).toBeVisible({ timeout: 60_000 });
}
const questions = (page: Page) => page.getByTestId("draft").getByRole("textbox");
const approve = (page: Page) => page.getByRole("button", { name: "Only approve" });

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:questions [W3.6] [W3.7] [D.2] collected questions are corrected, approved, and changed only as a new version", async ({ page }) => {
  test.setTimeout(180_000);
  await collected(page);
  const count = await questions(page).count();
  expect(count).toBeGreaterThanOrEqual(15);
  expect(count).toBeLessThanOrEqual(20);
  for (const field of await questions(page).all()) await expect(field).toHaveAccessibleDescription(/\S/);
  await expect(page.getByText(/Searches a month.*Poland.*12 months, Google Ads/).first()).toBeVisible();
  await expect(approve(page)).toBeEnabled();

  // A broken rule is named with the number of the question, and keeps the set from being approved.
  const first = page.getByLabel("Question P01", { exact: true });
  const was = await first.inputValue();
  await first.fill(`${was} `.repeat(20));
  await expect(first).toHaveAccessibleDescription(/P01: the question is over 500 characters, the assistant will not take it\./);
  await expect(approve(page)).toBeDisabled();
  await first.fill(was);
  await expect(approve(page)).toBeEnabled();
  await page.getByRole("button", { name: "Discard unsaved changes" }).click();

  // By keyboard: another group moves the question, and the focus goes with it.
  const last = page.getByLabel(`Question P${count}`, { exact: true });
  const moved = await last.inputValue();
  await page.getByRole("radiogroup", { name: `Group of question P${count}` }).getByRole("radio", { name: "Informational" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("[role=radio]:focus")).toHaveText("Buying");
  await expect(page.getByRole("listitem").filter({ has: page.locator("[role=radio]:focus") }).getByRole("textbox")).toHaveValue(moved);
  await page.getByRole("button", { name: "Discard unsaved changes" }).click();

  // A question written by a person says so.
  await page.getByRole("button", { name: `Remove question P${count}` }).click();
  await page.getByRole("button", { name: "Add a question: Informational" }).click();
  await expect(page.getByLabel(`Question P${count}`, { exact: true })).toBeFocused();
  await page.keyboard.type("Jak często czyścić ekspres w biurze?");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(toast(page, "Changes saved")).toBeVisible();
  // Saved once more without leaving the page.
  await page.getByLabel(`Question P${count}`, { exact: true }).fill("Jak często trzeba czyścić ekspres w biurze?");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
  await page.reload();
  await expect(page.getByLabel(`Question P${count}`, { exact: true })).toHaveValue("Jak często trzeba czyścić ekspres w biurze?");
  await expect(page.getByTestId("draft").getByText("Added by the team")).toBeVisible();

  // Leaving with unsaved words asks first.
  // Before React takes the page over, a field loses its selection and the words land next to the old ones.
  await expect.poll(() => first.evaluate((field) => Object.keys(field).some((key) => key.startsWith("__reactProps")))).toBe(true);
  await first.fill(`${was} `);
  await page.getByRole("link", { name: "Settings", exact: true }).first().click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect(first).toHaveValue(`${was} `);
  await page.getByRole("button", { name: "Discard unsaved changes" }).click();

  await approve(page).click();
  await expect(toast(page, "Questions approved")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Version 1: approved/ })).toBeVisible();
  await expect(page.getByTestId("approved").getByRole("listitem")).toHaveCount(count);
  await expect(page.getByText("Step 4 of 4: the questions are approved, audit zero is left.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start audit zero" })).toBeEnabled();
  await expect(page.getByText("Results of versions 1 and 2 are not compared.")).toBeVisible();

  await page.getByRole("button", { name: "Change the questions" }).click();
  await expect(page.getByRole("heading", { name: "Version 2: to approve" })).toBeVisible();
  await expect(questions(page)).toHaveCount(count);
  await page.getByRole("button", { name: "Discard version 2" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard version 2" }).click();
  await expect(page.getByRole("heading", { name: /^Version 1: approved/ })).toBeVisible();
  expect(sql("select count(*) from question_set q join site s on s.id = q.site_id where s.host = 'kowalski.example'")).toBe("1");
});

test("[E.3] one button approves the questions and starts audit zero, by keyboard, and it is measured once", async ({ page }) => {
  test.setTimeout(180_000);
  await collected(page);
  const button = page.getByRole("button", { name: "Approve and start audit zero" });
  await button.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("It is measured once.");
  // The dialog hears the key a few milliseconds after it opens, sooner than a person but not than a test.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden({ timeout: 1000 });
  }).toPass();
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Approve and start audit zero" }).press("Enter");
  await expect(toast(page, "Questions approved, audit zero has started")).toBeVisible();
  await expect(page.getByTestId("next-step")).toContainText("audit zero is under way");
  await expect(page.locator("#main")).toBeFocused();
  const runs = "select count(*) from run r join site s on s.id = r.site_id where s.host = 'kowalski.example' and r.kind = 'point_zero'";
  expect(sql(runs)).toBe("1");
  // A new version is approved, and nothing is measured a second time.
  await page.getByRole("button", { name: "Change the questions" }).click();
  await expect(page.getByRole("heading", { name: "Version 2: to approve" })).toBeVisible();
  await expect(button).toBeHidden();
  await expect(page.getByRole("button", { name: "Approve the questions" })).toBeVisible();
  expect(sql(runs)).toBe("1");
});

test("[T.1] questions pasted from customers enter the bank with their source and subject, and a line with personal data stays out", async ({ page }) => {
  test.setTimeout(120_000);
  await collected(page);
  await page.getByLabel("Questions from customers").fill("Czy naprawiacie ekspresy na miejscu?\nProszę dzwonić: 600 700 800, ile to potrwa?\nCzy naprawiacie ekspresy na miejscu?");
  await page.getByRole("button", { name: "Add to the bank" }).click();
  await expect(page.getByText(/^Added: 1\./)).toBeVisible();
  await expect(page.getByText(/^Line 1: it has an e-mail address or a phone number/)).toBeVisible();
  await expect(page.getByLabel("Questions from customers")).toHaveValue("Proszę dzwonić: 600 700 800, ile to potrwa?");
  const pasted = page.getByTestId("bank").getByRole("listitem").filter({ hasText: "Czy naprawiacie ekspresy na miejscu?" });
  await expect(pasted).toContainText("Question from a customer");
  await choose(pasted.getByLabel(/^Subject of the question/), "problems");
  await expect.poll(() => sql("select subject from topic where source = 'customer'")).toBe("problems");
  const count = await questions(page).count();
  await pasted.getByRole("button", { name: /^Add to the set/ }).click();
  await expect(questions(page)).toHaveCount(count + 1);
  await expect(page.locator("textarea:focus")).toHaveValue("Czy naprawiacie ekspresy na miejscu?");
  await expect(pasted).toContainText("In the set");
});

test("the questions pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(300_000);
  const first = await newUserPage(browser);
  await connected(first);
  await add(first, "studio.example");
  const empty = new URL(first.url()).searchParams.get("site");
  sql(`update site set brand = 'Studio', services = '{logo}', country = 'PL', language = 'pl', confirmed_at = now() where id = '${empty}'`);
  await first.goto("/settings/tools");
  await add(first, "kowalski.example");
  await first.getByRole("button", { name: "Save the profile" }).click();
  await first.getByRole("link", { name: "Next: questions" }).click();
  const path = await first.waitForURL(/\/questions$/).then(() => new URL(first.url()).pathname);
  await first.getByRole("button", { name: "Collect questions" }).click();
  await expect(first.getByRole("heading", { name: "Version 1: to approve" })).toBeVisible({ timeout: 60_000 });
  for (const state of ["empty", "draft", "approved"]) {
    if (state === "approved") {
      await approve(first).click();
      await expect(first.getByRole("heading", { name: /^Version 1: approved/ })).toBeVisible();
    }
    for (const locale of ["en-GB", "pl-PL"])
      for (const colorScheme of ["light", "dark"] as const) {
        const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
        await signIn(page, createMember("questionscreens"));
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(state === "empty" ? `/sites/${empty}/questions` : path);
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/questions-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        }
        await page.context().close();
      }
  }
});
