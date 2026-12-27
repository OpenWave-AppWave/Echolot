import type { Page } from "@playwright/test";
import { choose, createMember, expect, menu, newUserPage, signIn, sql, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { add, anew, connected, forget, skipData } from "./invented";

const notes = (page: Page) => page.getByTestId("reading-notes");
const brand = (page: Page) => page.getByLabel("Brand", { exact: true });
test.beforeEach(anew);
test.afterAll(forget);

test("@screen:new [W0.1] [E.1] [E.2] a pasted address becomes a confirmed profile, by keyboard, and can be left halfway", async ({ page }) => {
  test.setTimeout(90_000);
  await connected(page);
  await page.goto("/sites");
  await page.getByRole("link", { name: "Add a site" }).click();
  await expect(page.getByText("Step 1 of 4: give the address of your website.")).toBeVisible();
  await page.getByLabel("Address of the website").fill("localhost");
  await page.keyboard.press("Enter");
  await expect(page.getByText("This is not the address of a website.")).toBeVisible();
  await expect(page.getByLabel("Address of the website")).toBeFocused();
  await add(page, "http://stary.example/");

  await expect(page.getByRole("heading", { level: 1, name: "Firm", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("kowalski.example", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Step 2 of 4: check the profile of the firm")).toBeVisible();
  await expect(notes(page)).toContainText("stary.example leads to kowalski.example.");
  await expect(brand(page)).toHaveValue("Serwis Kowalski");
  await expect(page.getByLabel("Pages that are read")).toHaveValue(/^\/\n[^]*\/cennik/);
  // Nobody is a competitor until a member says so.
  await expect(page.getByLabel(/^rywal\.example|^Rywal/)).not.toBeChecked();
  await expect(page.getByText(/Among the first ten in Google: 2 of 2 searches/).first()).toBeVisible();

  // Left halfway: the page of the site and the list lead back.
  await page.goto("/sites");
  await expect(page.getByText("The profile waits to be checked")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "kowalski.example" }).click();
  await page.getByRole("link", { name: "Finish the profile" }).click();
  // What was read is a list to check, and the fields wait under "Correct".
  await expect(page.getByRole("main").locator("dl").getByText("Serwis Kowalski", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(brand(page)).toBeHidden();
  await unfold(page, "Correct");
  await brand(page).fill("");
  await page.getByRole("button", { name: "All of it is right" }).click();
  await expect(page.getByText("Enter the brand.")).toBeVisible();
  await expect(brand(page)).toBeFocused();
  await page.keyboard.type("Serwis Kowalski Kraków");
  await page.keyboard.press("Enter");
  await expect(toast(page, "The profile is saved")).toBeVisible();
  // Step 3 opens first, can be skipped, and the way goes on to step 4.
  await expect(page.getByRole("link", { name: "Next: connect data" })).toBeVisible();
  await expect(page.getByText("Step 3 of 4: connect the site's data from Google, or skip it.")).toBeVisible();
  await skipData(page);
  await expect(page.getByText("Step 4 of 4: put together the questions your customers ask.")).toBeVisible();
  // The same address again opens the site.
  await page.goto("/sites/new");
  await page.getByLabel("Address of the website").fill("www.kowalski.example");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sites\/[0-9a-f-]{36}$/);
  await page.goto("/sites");
  await expect(page.getByText("Serwis Kowalski Kraków")).toBeVisible();
});

test("[F0.1] [W1.3] [C2] the register shows contradictions side by side, takes the owner's answer, and gives the questions to copy", async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await connected(page);
  await add(page, "kowalski.example");
  await page.getByRole("button", { name: "All of it is right" }).click();
  await expect(toast(page, "The profile is saved")).toBeVisible();
  await page.goto("/sites");
  await page.getByRole("main").getByRole("link", { name: "kowalski.example" }).click();
  await menu(page).getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("link", { name: /^See the facts/ }).click();
  await expect(page.getByTestId("contradictions")).toContainText(/Two prices: Naprawa ekspresu[^]*od 200 zł brutto[^]*od 250 zł brutto/);
  await page.getByRole("navigation", { name: "List of facts" }).getByRole("link", { name: /^All/ }).click();
  const [person, sheet] = [page.getByRole("row").getByRole("link", { name: "Jan Kowalski", exact: true }), page.getByRole("dialog")];
  await person.press("Enter");
  await sheet.getByRole("button", { name: "The owner confirms: Jan Kowalski" }).click();
  await expect(toast(page, "The fact is confirmed")).toBeVisible();
  await expect(sheet).toBeHidden();
  await person.press("Enter");
  await expect(sheet.getByRole("button", { name: "No longer true: Jan Kowalski" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "The owner confirms: Jan Kowalski" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await page.getByRole("link", { name: "Add a fact" }).press("Enter");
  await page.getByLabel("What it is about").fill("Wynajem");
  await page.getByLabel("Fact", { exact: true }).fill("50 zł za dzień");
  await page.getByLabel("Where it is written").fill("email");
  await page.getByRole("button", { name: "Add the fact" }).click();
  await expect(page.getByRole("row", { name: /Wynajem: 50 zł za dzień/ })).toContainText("Owner: email");
  await page.getByRole("link", { name: "Questions to the owner" }).press("Enter");
  await page.getByRole("button", { name: "Copy the questions" }).click();
  await expect(toast(page, "Copied")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/1\. What is the full name[^]*3\. What does each service cost[^]*Naprawa ekspresu: od 200 zł brutto[^]*14\. /);
});

test("a website that is hard to read reaches the same screen, with a note instead of an error", async ({ page }) => {
  test.setTimeout(240_000);
  await connected(page);
  await add(page, "skrypt.example");
  await expect(notes(page)).toContainText("Pages that are empty until JavaScript runs: / and /oferta/logo.");
  await expect(notes(page)).toContainText("The database of Google listings has no firm with the address skrypt.example.");
  await expect(brand(page)).toHaveValue("Pracownia Skrypt");

  await add(page, "brama.example");
  await expect(notes(page)).toContainText("The website did not let our reader in.");
  await expect(brand(page)).toHaveValue("");
  await expect(page.getByText(/^Competitors have not been checked yet/)).toBeVisible();

  await add(page, "zgubiona.example");
  await expect(notes(page)).toContainText("The home page could not be read: ");

  await add(page, "bezmapy.example");
  await expect(notes(page)).toContainText("The website names no city");

  await add(page, "studio.example");
  await expect(notes(page)).toContainText("For “Studio” Google does not show this website among the first ten.");
  await expect(notes(page)).toContainText("The website names other cities too: Łodzi.");
  // Two cities of one name: a person says which. The field that is wrong is opened.
  await page.getByRole("button", { name: "All of it is right" }).click();
  await expect(page.getByText("There are several cities of this name.")).toBeVisible();
  await choose(page.getByLabel("Which of them?"), "Dabrowka, Podlaskie Voivodeship");
  await page.getByRole("button", { name: "All of it is right" }).click();
  await expect(toast(page, /^The profile is saved/)).toBeVisible();
});

test("without the tools the profile can be filled in by hand, and what comes later does not touch it", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, createMember("byhand"), { path: "/sites/new" });
  await add(page, "kowalski.example");
  await expect(page.getByTestId("site-status")).toContainText("the tool is not connected");
  await brand(page).fill("Typed by hand");
  await expect(page.getByRole("button", { name: "Save the profile" })).toBeVisible();
  await page.getByLabel("Country of the customers").click();
  await page.getByPlaceholder("Search").fill("Pola");
  await page.getByRole("option", { name: "Poland" }).click();
  await page.getByLabel("Language of the website").click();
  await page.getByPlaceholder("Search").fill("Polish");
  await page.getByRole("option", { name: "Polish" }).click();
  await page.getByRole("button", { name: "Save the profile" }).click();
  await expect(page.getByRole("link", { name: "Next: connect data" })).toBeVisible();
  expect(sql("select brand, country, language from site where host = 'kowalski.example'")).toBe("Typed by hand|PL|pl");
});

test("the screens of a new site pass axe and never scroll sideways, in both languages and themes", async ({ browser }) => {
  test.setTimeout(240_000);
  const first = await newUserPage(browser);
  await connected(first);
  await add(first, "kowalski.example");
  const unfinished = new URL(first.url()).pathname;
  await add(first, "studio.example");
  const id = new URL(first.url()).pathname.split("/")[2];
  sql(`update site set brand = 'Studio', country = 'PL', language = 'pl', confirmed_at = now() where id = '${id}'`);
  for (const locale of ["en-GB", "pl-PL"])
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("newscreens"));
      for (const path of ["/sites/new", unfinished, `/sites/${id}/profile`, `/sites/${id}`, `/sites/${id}/settings`, `/sites/${id}/facts`])
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          // What waits closed is checked open.
          if (path === unfinished) await unfoldAll(page);
          const at = `${path} at ${width} px, ${locale}, ${colorScheme}`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          if (width !== 320) expect(await wcagViolations(page), at).toEqual([]);
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${path.replace(id, "id").replace(/[0-9a-f-]{36}/, "unfinished").replace(/\W+/g, "_")}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        }
    }
});
