import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createMember, expect, isShort, newUserPage, primaries, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { createAuditedSite } from "./invented";

// Everything here is put in the database, so that it runs beside the other specs: no tool, no fake server, no worker.
const newPrefix = () => `e2e-task-${randomBytes(4).toString("hex")}`;
const remove = (prefix: string) => sql(`delete from site where host like '${prefix}%'`);
/** What the page of a task may take in Polish on a large screen. */
const MOST = { words: 350, height: 1600 };
const LONG = "180 zł brutto za przegląd ekspresu kolbowego z odbiorem i dowozem na terenie całego Krakowa";

const reason = (code: string, stage: number, details: object) => ({ code, stage, details, evidence: "confirmed", tool: "read_website", measuredAt: new Date().toISOString(), rawResponseId: null });
/** Two prices of one service, and an assistant that repeats the second. */
const prices = (service: string, other: string) => [
  reason("answer_from_page", 4, { wrong: [other], services: [service], types: ["price"], routes: ["/cennik", "/oferta/przeglad"] }),
  reason("price_differs", 4, { subject: service, sides: [{ factId: null, value: "240 zł", address: "/cennik" }, { factId: null, value: other, address: "/oferta" }] }),
];

/** A site on WordPress with three tasks: one that has to ask, one whose price a confirmed fact says, and one for a developer. A member has to be there. */
function seeded(host: string) {
  const { siteId, runId } = createAuditedSite(host);
  const [askId, readyId, robotsId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const task = (id: string, matter: string, place: string, stage: number, owner: string, area: string, reasons: object[]) =>
    `('${id}', '${siteId}', '${matter}', '${place}', ${stage}, 'strong', 3, 's', '${owner}', '${area}', 'F5', false, '${JSON.stringify(reasons)}', '${runId}')`;
  sql(`
    update site set platform = 'wordpress' where id = '${siteId}';
    insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at) values ('${siteId}', 'price', 'Wymiana uszczelek', 'od 90 zł brutto za komplet uszczelek z dojazdem w granicach Krakowa', 'owner', 'cennik', '2026-12-01', now());
    insert into task (id, site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id) values
      ${task(askId, "price_truth", "Przegląd ekspresu", 4, "us", "content", prices("Przegląd ekspresu", LONG))},
      ${task(readyId, "price_truth", "Wymiana uszczelek", 4, "us", "content", prices("Wymiana uszczelek", "120 zł"))},
      ${task(robotsId, "robots", "", 3, "developer", "technical", [reason("robots_blocks_bot", 3, { bots: ["GPTBot", "OAI-SearchBot"], rules: ["GPTBot: /", "OAI-SearchBot: /"] })])};`);
  return { siteId, askId, readyId, robotsId };
}

/** A member on a large screen, in Polish, who may use the clipboard. */
async function polish(browser: Parameters<typeof newUserPage>[0]) {
  const page = await newUserPage(browser, { locale: "pl-PL", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  return page;
}
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test("[U.10] [U.11] a task asks first, then gives the text, opens the page and checks it, by keyboard and within its words and height", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const member = createMember("taskflow", "member");
    const { siteId, askId } = seeded(host);
    const page = await polish(browser);
    // The website is invented: what would open there is answered here.
    await page.context().route(`https://${host}/**`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Cennik</title>" }));
    await signIn(page, member, { path: `/sites/${siteId}/tasks/${askId}` });

    const task = page.getByTestId("task");
    const title = task.getByRole("heading", { level: 1 });
    await expect(title).toHaveText("Która cena jest prawdziwa?");
    await expect(task.getByRole("heading", { name: "Kto to wprowadzi?" })).toHaveCount(0);
    expect(await primaries(page)).toEqual([]);
    await isShort(page, MOST);

    await task.getByRole("button", { name: "240 zł, to prawda", exact: true }).press("Enter");
    await expect(toast(page, "Zapisane w faktach")).toBeVisible();
    await expect(title).toHaveText("Podaj wszędzie jedną cenę");
    await expect(task.getByTestId("task-state")).toBeFocused();
    expect(sql(`select value from fact where site_id = '${siteId}' and subject = 'Przegląd ekspresu' and until is null`)).toBe("240 zł");

    await expect(task.locator("input[readonly]")).toHaveValue("240 zł");
    await task.getByRole("button", { name: "Kopiuj", exact: true }).press("Enter");
    await expect.poll(() => clipboard(page)).toBe("240 zł");
    expect(await primaries(page)).toEqual([expect.stringMatching(/^Zrobione, sprawdź/)]);
    await isShort(page, MOST);

    await expect(task.getByRole("link", { name: "Otwórz panel WordPressa (otwiera się w nowej karcie)", exact: true })).toHaveAttribute("href", `https://${host}/wp-admin/`);
    const [opened] = await Promise.all([page.context().waitForEvent("page"), task.getByRole("link", { name: "Otwórz /cennik (otwiera się w nowej karcie)", exact: true }).press("Enter")]);
    await expect(opened).toHaveURL(`https://${host}/cennik`);
    await opened.close();

    // Nothing of this website was ever read, so the look says so and closes nothing.
    await task.getByRole("button", { name: "Zrobione, sprawdź" }).press("Enter");
    await expect(task.getByTestId("task-checked")).toContainText("Nie udało się tego sprawdzić");
    await expect(task.getByTestId("task-state")).toContainText("Do zrobienia");
    expect(sql(`select count(*) from task_decision where task_id = '${askId}' and kind = 'checked'`)).toBe("1");
    await isShort(page, MOST);
    expect(await wcagViolations(page)).toEqual([]);
  } finally {
    remove(prefix);
  }
});

test("[U.10] [U.11] a task for a developer opens as a message to send, shown as it is copied", async ({ browser }) => {
  test.setTimeout(120_000);
  const prefix = newPrefix();
  const host = `${prefix}.example`;
  try {
    const member = createMember("taskother", "member");
    const { siteId, robotsId } = seeded(host);
    const page = await polish(browser);
    await signIn(page, member, { path: `/sites/${siteId}/tasks/${robotsId}` });

    const task = page.getByTestId("task");
    const who = task.getByRole("navigation", { name: "Kto to wprowadzi?" });
    await expect(who.getByRole("link", { name: "Ktoś inny", exact: true })).toHaveAttribute("aria-current", "page");
    const message = task.getByTestId("task-message");
    await expect(message).toContainText("Co zrobić: ");
    await expect(message).toContainText(host);
    await expect(message).toContainText("GPTBot; OAI-SearchBot");
    expect(await primaries(page)).toEqual(["Kopiuj wiadomość"]);
    await isShort(page, MOST);

    await task.getByRole("button", { name: "Kopiuj wiadomość", exact: true }).press("Enter");
    await expect(toast(page, "Skopiowano").first()).toBeVisible();
    expect(await clipboard(page)).toBe(await message.innerText());
    await task.getByRole("button", { name: "Kopiuj wersję dla Claude Code", exact: true }).press("Enter");
    await expect.poll(() => clipboard(page)).toContain("# Wpuść boty w pliku robots.txt");
    await expect(task.getByRole("button", { name: "Zrobione, sprawdź" })).toBeVisible();

    // The other way is one press away, and the address keeps the choice.
    await who.getByRole("link", { name: "Ja, w panelu strony", exact: true }).press("Enter");
    await expect(page).toHaveURL(/\?who=me$/);
    await expect(message).toHaveCount(0);
    expect(await primaries(page)).toEqual([expect.stringMatching(/^Zrobione, sprawdź/)]);
    await isShort(page, MOST);
  } finally {
    remove(prefix);
  }
});

for (const [locale, colorScheme] of [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const)
  test(`the page of a task passes axe and never scrolls sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const prefix = newPrefix();
    try {
      const member = createMember("tasklooks", "member");
      const { siteId, askId, readyId, robotsId } = seeded(`${prefix}.example`);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, member, { path: `/sites/${siteId}` });
      for (const [state, id, shown] of [["decision", askId, "task-question"], ["steps", readyId, "task"], ["request", robotsId, "task-message"]])
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sites/${siteId}/tasks/${id}`);
          await expect(page.getByTestId(shown)).toBeVisible();
          const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
          const isWhole = async () => {
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
            expect(await wcagViolations(page), at).toEqual([]);
          };
          await isWhole();
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/task-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
          // What is folded has to fit too.
          await page.getByTestId("task").locator("details").evaluateAll((all) => all.forEach((one) => void ((one as HTMLDetailsElement).open = true)));
          await isWhole();
        }
    } finally {
      remove(prefix);
    }
  });
