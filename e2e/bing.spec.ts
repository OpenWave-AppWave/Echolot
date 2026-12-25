import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { choose, createMember, createSite, expect, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { approved, FAKE, studied } from "./invented";

// The fake Bing of compose.dev.yaml, with what its source gives (src/test/bing/server.ts).
const KEY = "invented-bing-key";
const control = (behaviour: object) => fetch(`${FAKE}/bing/control`, { method: "POST", body: JSON.stringify(behaviour) });
const forget = () => sql("delete from site where host like 'e2e-bing-%'");
const card = (page: Page) => page.getByTestId("bing-card");
const newHost = () => `e2e-bing-${randomBytes(4).toString("hex")}.example`;
const own = (host: string) => ({ url: `https://${host}/`, verified: true });

test.beforeEach(async () => {
  forget();
  await control({ reset: true });
});
test.afterAll(async () => {
  forget();
  await control({ reset: true });
});

/** The worker has read Bing to the end. */
const read = (id: string) => expect.poll(() => sql(`select count(*) from run where site_id = '${id}' and kind = 'bing' and status in ('done', 'partial')`), { timeout: 120_000 }).not.toBe("0");

test("@screen:connect [F1.2] a wrong key, another address and the right one, by keyboard; the key is never shown again", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, createMember("bing"));
  const host = newHost();
  const id = createSite(host).split("\n")[0];
  await page.goto(`/sites/${id}/connect`);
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
  await page.goto(`/sites/${id}/connect`);
  await expect(card(page)).toContainText("Only an admin can paste the key.");
  await expect(card(page).getByRole("textbox")).toHaveCount(0);
});

test("@screen:owner [F1.2] the owner of the website pastes the key through the link", async ({ page, browser }) => {
  await signIn(page, createMember("binglink"));
  const host = newHost();
  const id = createSite(host).split("\n")[0];
  await control({ keys: { [KEY]: [own(host)] } });
  await page.goto(`/sites/${id}/connect`);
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
  await page.reload();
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
          const at = `${state} at ${width} px`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await page.locator("[data-slot=table-container]").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          await page.screenshot({ path: `e2e/results/bing/${locale}-${colorScheme}-${width}-${state}.png`, fullPage: true });
        }
      };
      const traffic = `/sites/${id}/traffic`;
      await look("card-empty", `/sites/${id}/connect`);
      await page.getByTestId("owner-link").getByRole("button", { name: isPolish ? "Utwórz link" : "Make a link" }).click();
      await look("owner", new URL(await page.getByTestId("owner-link").getByRole("textbox").inputValue()).pathname);
      await look("traffic-empty", traffic);
      await control({ keys: { [KEY]: [own(host)] }, unknown: ["/nowa"], unvisited: ["/oferta"], broken: ["/stara"], silent: ["/cennik"] });
      await page.goto(`/sites/${id}/connect`);
      await card(page).getByLabel(isPolish ? "Klucz API z Bing" : "API key from Bing").fill(KEY);
      await card(page).getByRole("button", { name: isPolish ? "Sprawdź i połącz" : "Check and connect" }).click();
      await expect(card(page).locator("dl")).toBeVisible();
      await read(id);
      await look("card-connected", `/sites/${id}/connect`);
      await look("traffic", traffic);
      const pages = page.getByTestId("bing-pages");
      for (const words of isPolish ? ["Bing nie zna adresu.", "Bing zna adres i jeszcze go nie odwiedził.", /odpowiedź 200\./, /odpowiedź 404\./, "brak danych"] : ["Bing does not know the address.", "Bing knows the address and has not visited it.", /answer 200\./, /answer 404\./, "no data"]) await expect(pages).toContainText(words);
      await expect(page.getByTestId("traffic-bing")).toContainText(isPolish ? "co najmniej 120" : "at least 120");
      await look("sheet", `${traffic}?figure=bing_price_impressions`);
      await expect(page.getByRole("dialog").getByRole("row").filter({ hasText: "naprawa ekspresu cena" })).toContainText("40");
      await look("page-sheet", `/sites/${id}?page=%2Fnowa`);
      await expect(page.getByTestId("page-bing")).toContainText(isPolish ? "Bing nie zna adresu." : "Bing does not know the address.");
      sql(`update site_source set state = 'needs_attention', last_error_code = 'bing_key_refused' where site_id = '${id}' and kind = 'bing'`);
      await look("card-attention", `/sites/${id}/connect`);
      await look("traffic-attention", traffic);
      sql(`update site_source set state = 'not_connected', last_error_code = null where site_id = '${id}' and kind = 'bing'`);
      await look("traffic-gone", traffic);
    });
