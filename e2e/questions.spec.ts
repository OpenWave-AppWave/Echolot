import type { Page } from "@playwright/test";
import { choose, createMember, expect, hydrated, menu, newUserPage, signIn, sql, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { add, anew, approved, connected, editQuestions, forget, skipData } from "./invented";

/** A confirmed profile with its tools, and the questions collected from it. */
async function collected(page: Page) {
  await connected(page);
  await add(page, "kowalski.example");
  await page.getByRole("button", { name: "All of it is right" }).click();
  await skipData(page);
  await page.getByRole("button", { name: "Collect questions" }).click();
  await expect(page.getByRole("heading", { name: "Version 1: to approve" })).toBeVisible({ timeout: 60_000 });
}
const questions = (page: Page) => page.getByTestId("draft").getByRole("textbox");
/** The rows of the draft, closed or open. */
const listed = (page: Page) => page.getByTestId("draft").getByRole("listitem");
const bankName = /^Question bank/;
const filter = (page: Page, name: "On the list" | "Set aside" | "Not sorted yet") => page.getByRole("radiogroup", { name: "Which questions to show" }).getByRole("radio", { name: new RegExp(`^${name}`) });
/** Questions found on search engines that nothing has sorted yet. */
const unsorted = (siteId: string, ...texts: string[]) => sql(texts.map((text, i) => `insert into topic (site_id, question, key, subject, source, source_text) values ('${siteId}', '${text}', 'u${i}', 'other', 'people_also_ask', '${text}');`).join(" "));
const approve = (page: Page) => page.getByRole("button", { name: "Only approve" });

test.beforeEach(anew);
test.afterAll(forget);

test("@screen:questions [W3.6] [W3.7] [D.2] collected questions are corrected, approved, and changed only as a new version", async ({ page }) => {
  test.setTimeout(180_000);
  await collected(page);
  const count = await listed(page).count();
  expect(count).toBeGreaterThanOrEqual(15);
  expect(count).toBeLessThanOrEqual(20);
  await editQuestions(page);
  await expect(questions(page)).toHaveCount(count);
  for (const field of await questions(page).all()) await expect(field).toHaveAccessibleDescription(/\S/);
  await expect(page.getByText(/Searches a month.*Poland.*12 months, Google Ads/).filter({ visible: true }).first()).toBeVisible();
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
  // Saved once more without leaving the page: a question that was saved reads as a row again.
  await page.getByRole("button", { name: `Edit question P${count}` }).click();
  await page.getByLabel(`Question P${count}`, { exact: true }).fill("Jak często trzeba czyścić ekspres w biurze?");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
  await page.reload();
  await expect(listed(page).last()).toContainText("Jak często trzeba czyścić ekspres w biurze?");
  await editQuestions(page);
  await expect(page.getByLabel(`Question P${count}`, { exact: true })).toHaveValue("Jak często trzeba czyścić ekspres w biurze?");
  await expect(page.getByTestId("draft").getByText("Added by the team")).toBeVisible();

  // Leaving with unsaved words asks first.
  // Before React takes the page over, a field loses its selection and the words land next to the old ones.
  await hydrated(first);
  await first.fill(`${was} `);
  await menu(page).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect(first).toHaveValue(`${was} `);
  await page.getByRole("button", { name: "Discard unsaved changes" }).click();

  await approve(page).click();
  await expect(toast(page, "Questions approved")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Version 1: approved/ })).toBeVisible();
  await expect(page.getByTestId("approved").getByRole("listitem")).toHaveCount(count);
  await expect(page.getByText("The questions are approved, audit zero is left.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start audit zero" })).toBeEnabled();
  await expect(page.getByText("Results of versions 1 and 2 are not compared.")).toBeVisible();

  await page.getByRole("button", { name: "Change the questions" }).click();
  await expect(page.getByRole("heading", { name: "Version 2: to approve" })).toBeVisible();
  await expect(listed(page)).toHaveCount(count);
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
  await expect(page.getByTestId("next-step")).toContainText("Audit zero is under way");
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
  await unfold(page, bankName);
  await page.getByLabel("Questions from customers").fill("Czy naprawiacie ekspresy na miejscu?\nProszę dzwonić: 600 700 800, ile to potrwa?\nCzy naprawiacie ekspresy na miejscu?");
  await page.getByRole("button", { name: "Add to the bank" }).click();
  await expect(page.getByText(/^Added: 1\./)).toBeVisible();
  await expect(page.getByText(/^Line 1: it has an e-mail address or a phone number/)).toBeVisible();
  await expect(page.getByLabel("Questions from customers")).toHaveValue("Proszę dzwonić: 600 700 800, ile to potrwa?");
  const pasted = page.getByTestId("bank").getByRole("listitem").filter({ hasText: "Czy naprawiacie ekspresy na miejscu?" });
  await expect(pasted).toContainText("Question from a customer");
  await choose(pasted.getByLabel(/^Subject of the question/), "problems");
  await expect.poll(() => sql("select subject from topic where source = 'customer'")).toBe("problems");
  const count = await listed(page).count();
  await pasted.getByRole("button", { name: /^Add to the set/ }).click();
  await expect(listed(page)).toHaveCount(count + 1);
  await expect(page.locator("textarea:focus")).toHaveValue("Czy naprawiacie ekspresy na miejscu?");
  await expect(pasted).toContainText("In the set");
});

test("[U.3] the bank keeps apart what no customer asks and what is not sorted, and a question brought back stays", async ({ page }) => {
  test.setTimeout(180_000);
  await connected(page);
  const siteId = approved("kowalski.example");
  await page.goto(`/sites/${siteId}/questions`);
  await page.getByRole("navigation", { name: "Parts of the page Questions" }).getByRole("link", { name: bankName }).press("Enter");
  const [bank, out] = [page.getByTestId("bank"), page.getByTestId("bank-out")];
  await expect(bank.getByRole("listitem")).toHaveCount(3);
  // Nothing is out of the list, so there is nothing to choose from.
  await expect(filter(page, "Set aside")).toHaveCount(0);

  const PAY = "Ile zarabia serwisant ekspresów?";
  await page.getByLabel("Questions from customers").fill(PAY);
  await page.getByRole("button", { name: "Add to the bank" }).click();
  await filter(page, "Set aside").click();
  await expect(out.getByRole("listitem")).toHaveCount(1);
  await expect(out).toContainText(PAY);
  await expect(out).toContainText("About pay");
  expect(await wcagViolations(page)).toEqual([]);
  await filter(page, "On the list").click();
  await expect(bank.getByRole("listitem")).toHaveCount(3);
  await expect(bank).not.toContainText(PAY);

  const [WEATHER, WHERE] = ["Jaka będzie pogoda w weekend?", "Gdzie w Krakowie oddać młynek?"];
  unsorted(siteId, WEATHER, WHERE);
  await page.reload();
  await filter(page, "Not sorted yet").click();
  await expect(page.getByText("Until then no new task comes from them.")).toBeVisible();
  await expect(out.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: `Add to the list: ${WHERE}` }).press("Enter");
  await expect(out.getByRole("listitem")).toHaveCount(1);
  await expect(out).toContainText(WEATHER);

  await filter(page, "Set aside").click();
  await page.getByRole("button", { name: `Bring back: ${PAY}` }).press("Enter");
  await expect(page.getByText("There are no questions here.")).toBeVisible();
  await filter(page, "On the list").click();
  await expect(bank.getByRole("listitem")).toHaveCount(5);
  await expect(bank).toContainText(PAY);

  // The next collecting sorts what waits, and does not take back what a person said.
  await page.getByRole("button", { name: "Collect questions again" }).click();
  await expect(page.getByRole("heading", { name: "Version 2: to approve" })).toBeVisible({ timeout: 60_000 });
  await filter(page, "Set aside").click();
  await expect(out.getByRole("listitem").filter({ hasText: WEATHER })).toContainText("Not about this offer");
  await expect(out).not.toContainText(PAY);
  expect(sql(`select count(*) from topic where site_id = '${siteId}' and scope = 'kept' and scope_by is not null`)).toBe("2");
});

test("the questions pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(300_000);
  const first = await newUserPage(browser);
  await connected(first);
  await add(first, "studio.example");
  const empty = new URL(first.url()).pathname.split("/")[2];
  sql(`update site set brand = 'Studio', services = '{logo}', country = 'PL', language = 'pl', confirmed_at = now() where id = '${empty}'`);
  await first.goto("/settings/tools");
  await add(first, "kowalski.example");
  await first.getByRole("button", { name: "All of it is right" }).click();
  await skipData(first);
  const path = await first.waitForURL(/\/questions$/).then(() => new URL(first.url()).pathname);
  const id = path.split("/")[2];
  await first.getByRole("button", { name: "Collect questions" }).click();
  await expect(first.getByRole("heading", { name: "Version 1: to approve" })).toBeVisible({ timeout: 60_000 });
  for (const state of ["empty", "draft", "approved", "aside", "unsorted"]) {
    if (state === "approved") {
      await approve(first).click();
      await expect(first.getByRole("heading", { name: /^Version 1: approved/ })).toBeVisible();
    }
    if (state === "aside") {
      unsorted(id, "Jaka będzie pogoda w weekend?", "Przepis na sernik bez pieczenia?", "Gdzie w Krakowie oddać młynek?");
      sql(`update topic set scope = 'off_topic' where site_id = '${id}' and key = 'u0'; update topic set scope = 'salary' where site_id = '${id}' and key = 'u1'`);
    }
    // The four looks do not depend on each other.
    await Promise.all((["en-GB", "pl-PL"] as const).flatMap((locale) =>
      (["light", "dark"] as const).map(async (colorScheme) => {
        const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
        await signIn(page, createMember("questionscreens"));
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(state === "empty" ? `/sites/${empty}/questions` : state === "aside" || state === "unsorted" ? `${path}?part=bank` : path);
          // Rows and parts that wait closed are checked open, once the page stands.
          await page.waitForLoadState("networkidle");
          if (state === "draft") await editQuestions(page);
          await unfoldAll(page);
          const out = state === "aside" ? 1 : state === "unsorted" ? 2 : 0;
          if (out) {
            await page.getByRole("radiogroup", { name: /^(Which questions to show|Które pytania pokazać)/ }).getByRole("radio").nth(out).click();
            await expect(page.getByTestId("bank-out")).toBeVisible();
          }
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/questions-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        }
        await page.context().close();
      })));
  }
});
