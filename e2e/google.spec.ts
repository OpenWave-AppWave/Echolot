import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { choose, createMember, createSite, expect, menu, newUserPage, signIn, sql, steps, test, toast, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { approved, FAKE as PROVIDERS, studied } from "./invented";

// The fake Google of compose.dev.yaml, with what its source gives (src/test/google/server.ts).
const FAKE = `${PROVIDERS}/google`;
const CLIENT = { id: "invented-client.apps.googleusercontent.com", secret: "invented-client-secret" };
const ADDRESS = "echolot-e2e@example.iam.gserviceaccount.com";
const KEY_FILE = JSON.stringify({ type: "service_account", client_email: ADDRESS, private_key: generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey });
const control = (behaviour: object) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify(behaviour) });
const forget = () => sql("delete from app_setting where name in ('google_account', 'google_oauth'); delete from site where host like 'e2e-google-%'");

const card = (page: Page) => page.getByTestId("google-card");
const gsc = (page: Page) => page.getByTestId("google-gsc");
const ga4 = (page: Page) => page.getByTestId("google-ga4");
const dataStep = (page: Page) => steps(page).getByRole("listitem").nth(2);
const row = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

function newSite() {
  const host = `e2e-google-${randomBytes(4).toString("hex")}.example`;
  const access = { sites: [`https://${host}/`, `sc-domain:${host}`], properties: [{ id: "111", name: "Serwis Kowalski", uri: `https://www.${host}`, timeZone: "Europe/Warsaw" }] };
  return { host, access, id: createSite(host).split("\n")[0] };
}

/** Both ways set up, as an admin does it on the screen. */
async function setUp(page: Page, ways: ("address" | "button")[] = ["address"]) {
  const admin = createMember("google");
  await signIn(page, admin, { path: "/settings/tools" });
  const google = row(page, "Google");
  if (ways.includes("address")) {
    await google.getByLabel("Contents of the JSON key file").fill(KEY_FILE);
    await google.getByLabel("Your Echolot password").first().fill(admin.password);
    await google.getByRole("button", { name: "Check and save" }).first().click();
    await expect(google.getByLabel("Address of the service account")).toHaveValue(ADDRESS);
  }
  if (ways.includes("button")) {
    await google.getByLabel("Client ID").fill(CLIENT.id);
    await google.getByLabel("Client secret").fill(CLIENT.secret);
    await google.getByLabel("Your Echolot password").last().fill(admin.password);
    await google.getByRole("button", { name: "Check and save" }).last().click();
    await expect(google.getByRole("button", { name: "Change: Google OAuth client" })).toBeVisible();
  }
  return admin;
}

test.beforeEach(async () => {
  forget();
  await control({ reset: true });
});
test.afterAll(async () => {
  forget();
  await control({ reset: true });
});

/** The worker has read both sources of a site. */
const read = (id: string) => expect.poll(() => sql(`select count(*) from google_source where site_id = '${id}' and data_until is not null`), { timeout: 120_000 }).toBe("2");

const connect = (page: Page) => card(page).getByRole("button", { name: "Connect", exact: true });

test("@screen:connect [K.1] [K.3] [F1.2] the address is added at Google, what is found is proposed and a member confirms it", async ({ page }) => {
  test.setTimeout(240_000);
  await setUp(page);
  expect(await page.content()).not.toContain("BEGIN PRIVATE KEY");
  const { id, access } = newSite();
  await page.goto(`/sites/${id}`);
  await expect(page.getByTestId("next-step")).toContainText("Step 3 of 4: connect the site's data");
  await page.getByRole("link", { name: "Next: connect data" }).click();
  await expect(card(page).getByText("Step 3 of 4: connect the site's data")).toBeVisible();
  await expect(card(page).getByLabel("Address to add in Search Console")).toHaveValue(ADDRESS);
  await expect(card(page).getByLabel("Address to add in Google Analytics")).toHaveValue(ADDRESS);
  await expect(card(page).getByText(/try again tomorrow: this is a known error of Google/)).toBeVisible();
  await expect(gsc(page)).toContainText("Waiting for access.");
  await expect(card(page).getByRole("button", { name: "Connect with Google" })).toHaveCount(0);

  await control({ service: access });
  await card(page).getByRole("button", { name: "Check now" }).focus();
  await page.keyboard.press("Enter");
  // Found, proposed with name and number, and not connected.
  await expect(gsc(page)).toContainText("Found. Check the property below and press Connect to confirm.");
  await expect(gsc(page)).toContainText("Not connected");
  await expect(card(page).getByLabel("Google Analytics property")).toContainText("Serwis Kowalski (111)");
  await expect(card(page).getByText(/We check every minute/)).toHaveCount(0);
  await connect(page).focus();
  await page.keyboard.press("Enter");
  await expect(toast(page, "Connected")).toBeVisible();
  await expect(gsc(page)).toContainText(`Access as: ${ADDRESS}.`);
  await expect(ga4(page)).toContainText("Serwis Kowalski");
  await expect(card(page).getByText("Time zone: Europe/Warsaw")).toBeVisible();
  // While a site is set up its sources are a step of the menu, which follows without loading the page again.
  await expect(dataStep(page)).toHaveText(/^3 ?Data ?done$/);

  // Connecting plans a reading at once; "read" is said only after it has stored what it read.
  await read(id);
  await page.reload();
  await expect(gsc(page)).toContainText(/Data until [A-Z]/);
  // Bing is the third once the hourly look has given the site its row: optional, and not connected here.
  await page.goto(`/sites/${id}/data`);
  await expect(page.getByText(/^Sources ready: 2 of [23]$/)).toBeVisible();

  await page.goto(`/sites/${id}/connect`);
  const disconnect = async () => {
    await ga4(page).getByRole("button", { name: "Disconnect: Google Analytics" }).click();
    // Said only now that something was read.
    await expect(page.getByRole("alertdialog")).toContainText("What was collected stays.");
    await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
    await expect(ga4(page)).toContainText("Disconnected.");
  };
  await disconnect();
  await expect(dataStep(page)).toHaveText(/^3 ?Data$/);
  await card(page).getByLabel("GA4 property number, if we do not suggest it").fill("G-ABC123");
  await connect(page).click();
  await expect(card(page).getByLabel("GA4 property number, if we do not suggest it")).toHaveAccessibleDescription(/This is a Measurement ID/);
  await expect(card(page).getByLabel("GA4 property number, if we do not suggest it")).toBeFocused();
  await card(page).getByLabel("GA4 property number, if we do not suggest it").fill("");
  await choose(card(page).getByLabel("Google Analytics property"), "Serwis Kowalski (111)");
  await connect(page).click();
  await expect(ga4(page)).toContainText("Connected");
  await card(page).getByRole("link", { name: "Next: questions" }).click();
  await expect(page).toHaveURL(/\/questions$/);

  // The sources stand on Connections alone. After audit zero that page says how many of them are connected.
  await page.goto(`/sites/${id}/settings`);
  await expect(page.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  sql(`insert into run (site_id, kind, status) values ('${id}', 'point_zero', 'done')`);
  await page.goto(`/sites/${id}/connect?open=google`);
  await expect(gsc(page)).toContainText("Connected");
  const connected = (count: number) => expect(page.getByRole("main").getByText(`${count} of 4 sources connected.`)).toBeVisible();
  await connected(2);
  await disconnect();
  await connected(1);
  await choose(card(page).getByLabel("Google Analytics property"), "Serwis Kowalski (111)");
  await connect(page).click();
  await connected(2);

  // A source that lost its access can be checked again, disconnected or skipped.
  await control({ service: { sites: [], properties: [] } });
  await page.goto(`/sites/${id}/connect?open=google`);
  await expect(gsc(page)).toContainText("Needs attention");
  await expect(gsc(page)).toContainText("What was collected stays.");
  await expect(gsc(page).getByRole("button", { name: "Disconnect: Search Console" })).toBeVisible();
  await gsc(page).getByRole("button", { name: "Skip: Search Console" }).click();
  await expect(gsc(page)).toContainText("Skipped");
});

const HOSTILE = `<img src=x onerror=alert(1)> [click](javascript:alert(1)) ${"a".repeat(120)}`;

/** A studied, approved site with both sources connected by a member and read by the worker. */
async function readSite(page: Page, behaviour: object = {}) {
  const host = `e2e-google-${randomBytes(4).toString("hex")}.example`;
  const access = { sites: [`sc-domain:${host}`], properties: [{ id: "111", name: "Serwis Kowalski", uri: `https://${host}`, timeZone: "Europe/Warsaw" }] };
  const id = approved(host);
  studied(id, ["/", "/cennik"]);
  await control({ service: access, ...behaviour });
  await page.goto(`/sites/${id}/connect`);
  await expect(gsc(page)).toContainText("Found.");
  await connect(page).click();
  await expect(gsc(page)).toContainText(`Access as: ${ADDRESS}.`);
  await read(id);
  return { id, host };
}

test("@screen:traffic [F9.4] [F9.5] [F8.5] [X.6] [X.8] what was read, each figure with its freshness; a test visit; two figures of enquiries", async ({ page }) => {
  test.setTimeout(240_000);
  await setUp(page);
  const { id } = await readSite(page, { queries: [HOSTILE, "naprawa ekspresu cena"], outOfIndex: ["/cennik"] });
  let dialogs = 0;
  page.on("dialog", (dialog) => (dialogs++, dialog.dismiss()));
  await page.goto(`/sites/${id}`);
  await menu(page).getByRole("link", { name: /^Traffic and bots/ }).click();

  const search = page.getByTestId("traffic-search");
  // How the numbers are counted waits closed under them.
  await expect(page.getByTestId("traffic-state")).toContainText(/Data until .*Pacific time/);
  await expect(search).toContainText(/28 days before:/);
  await expect(search).toContainText(/Part of [\d,]+ impressions in total\./);
  await expect(page.getByTestId("traffic")).toContainText("Google leaves rare and private queries out");
  // Text of a visitor is text: no element and no link comes of it.
  await unfold(page, /^Top queries/);
  await expect(search.getByRole("rowheader", { name: HOSTILE })).toBeVisible();
  await expect(search.getByRole("table", { name: /^Top queries/ }).locator("img, a")).toHaveCount(0);
  const index = page.getByTestId("traffic-index");
  await expect(index.getByRole("alert")).toContainText("1 studied page is not in Google’s index.");
  await expect(index.getByRole("link", { name: "Request indexing in Search Console" })).toHaveAttribute("href", /^https:\/\/search\.google\.com\/search-console\/inspect\?resource_id=sc-domain/);
  const [first, tabs] = [page.getByTestId("traffic-first"), page.getByRole("navigation", { name: "Traffic sources" })];
  await expect(first).toContainText(/At least [\d,]+ of [\d,]+ sessions came from AI\./);
  await expect(first.getByRole("link", { name: "Connect: Server logs" })).toBeVisible();
  await tabs.getByRole("link", { name: "Analytics" }).click();
  const analytics = page.getByTestId("traffic-analytics");
  await expect(page.getByTestId("traffic")).toContainText("at least this many");
  await expect(analytics).toContainText("generate_lead");

  // A figure says what it means and which days it is made of.
  await page.locator("#read-figure-google_clicks").press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Clicks from Google Search");
  await expect(sheet.getByRole("table", { name: "What it is counted from" }).getByRole("row")).toHaveCount(29);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // The figure opened the part it belongs to.
  await expect(search).toBeVisible();
  await tabs.getByRole("link", { name: "Analytics" }).click();
  const visit = page.getByTestId("traffic-test");
  await visit.getByRole("button", { name: "Start the test" }).focus();
  await page.keyboard.press("Enter");
  await expect(visit).toContainText("Analytics can take up to 48 hours");
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
  await control({ visit: { day: today, time: "2359" } });
  await visit.getByRole("button", { name: "Check now" }).click();
  await expect(visit).toContainText("A ChatGPT session after the test started has arrived: page /cennik");

  await tabs.getByRole("link", { name: "Enquiries" }).click();
  const enquiries = page.getByTestId("traffic-enquiries");
  await enquiries.getByLabel("How many customers named an AI assistant").fill("x");
  await enquiries.getByRole("button", { name: "Save" }).click();
  await expect(enquiries).toContainText("Type a whole number");
  await enquiries.getByLabel("How many customers named an AI assistant").fill("3");
  await page.keyboard.press("Enter");
  await expect(enquiries.getByRole("table", { name: "By month" }).getByRole("row")).toHaveCount(2);
  await expect(enquiries).toContainText("They are never added up");
  expect(dialogs).toBe(0);
});

test("[K.2] the traffic page of a site without Google says what stays unknown and shows no figure", async ({ page }) => {
  await signIn(page, createMember("notraffic", "member"));
  const { id } = newSite();
  await page.goto(`/sites/${id}/traffic`);
  const first = page.getByTestId("traffic-first");
  await expect(first).toContainText("Without Google Analytics it is not known how many sessions came from AI.");
  for (const name of ["Google Analytics", "Google Search Console"]) await expect(first.getByRole("link", { name: `Connect: ${name}` })).toHaveAttribute("href", `/sites/${id}/connect?open=google`);
  await expect(first.getByText("no data")).toHaveCount(3);
  await expect(page.getByTestId("traffic").getByRole("table")).toHaveCount(0);
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`the traffic page passes axe and fits (${locale}, ${colorScheme})`, async ({ page: admin, browser }) => {
      test.setTimeout(240_000);
      await setUp(admin);
      const { id } = await readSite(admin, { queries: [HOSTILE, "naprawa ekspresu cena"], outOfIndex: ["/cennik"] });
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      await signIn(page, createMember("trafficscreens"));
      for (const width of [390, 1440]) for (const part of ["google", "analytics", "enquiries"]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/sites/${id}/traffic?part=${part}`);
        await expect(page.getByTestId(`traffic-${part === "google" ? "search" : part}`)).toBeVisible();
        await unfoldAll(page);
        await page.waitForLoadState("networkidle");
        await expect(page.getByRole("heading", { level: 1, name: locale === "pl-PL" ? "Ruch i boty" : "Traffic and bots" })).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${part} at ${width} px`).toBe(0);
        const cut = await page.locator("[data-testid=traffic] [data-slot=table-container]").evaluateAll((tables) => tables.filter((table) => table.scrollWidth > table.clientWidth).map((table) => `${table.querySelector("table")?.getAttribute("aria-label")} ${table.scrollWidth}/${table.clientWidth}`));
        expect(cut, `${part} at ${width} px`).toEqual([]);
        expect(await wcagViolations(page), `${part} at ${width} px`).toEqual([]);
        await page.screenshot({ path: `e2e/results/google/${locale}-${colorScheme}-${width}-traffic-${part}.png`, fullPage: true });
      }
    });

test("[F1.2] the connect page of a site with approved questions leads back to the site", async ({ page }) => {
  await signIn(page, createMember("approved", "member"));
  const id = approved(`e2e-google-${randomBytes(4).toString("hex")}.example`);
  await page.goto(`/sites/${id}/connect`);
  await expect(card(page).getByRole("link", { name: "Next: questions" })).toHaveCount(0);
  await card(page).getByRole("button", { name: "Skip and go back to the site" }).click();
  await expect(page).toHaveURL(new RegExp(`/sites/${id}$`));
  await page.goto(`/sites/${id}/connect`);
  await card(page).getByRole("link", { name: "See the next step" }).click();
  await expect(page).toHaveURL(new RegExp(`/sites/${id}$`));
});

test("@screen:connect [F1.2] [S.3] the button: an account without the site, another one, a withdrawn access and a reconnection", async ({ page }) => {
  await setUp(page, ["button"]);
  const { id, access } = newSite();
  await control({ accounts: { "owner@example.com": access, "private@example.com": { sites: [], properties: [] } } });
  await page.goto(`/sites/${id}/connect`);
  await expect(gsc(page)).toContainText("Sign in with Google to choose a property.");
  await card(page).getByRole("button", { name: "Connect with Google" }).click();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(card(page).getByRole("alert")).toContainText("Access was not given.");
  await card(page).getByRole("button", { name: "Connect with Google" }).click();
  await page.getByRole("link", { name: "private@example.com" }).click();
  await expect(card(page).getByText("The account private@example.com sees no property of this website in: Search Console, Google Analytics.")).toBeVisible();
  await card(page).getByRole("button", { name: "Connect another account" }).click();
  await page.getByRole("link", { name: "owner@example.com" }).click();
  await connect(page).click();
  await expect(gsc(page)).toContainText("Access as: owner@example.com.");
  await expect(ga4(page)).toContainText("Connected");

  await control({ revoked: ["owner@example.com"] });
  await page.reload();
  await expect(gsc(page)).toContainText("Needs attention");
  await expect(gsc(page)).toContainText("the access was withdrawn at Google. Echolot has no access to Search Console now.");
  await control({ revoked: [] });
  await gsc(page).getByRole("button", { name: "Connect again: Search Console" }).click();
  await page.getByRole("link", { name: "private@example.com" }).click();
  await expect(gsc(page)).toContainText("The account private@example.com does not see the property");
  await gsc(page).getByRole("button", { name: "Connect another account: Search Console" }).click();
  await page.getByRole("link", { name: "owner@example.com" }).click();
  await expect(gsc(page)).toContainText("Connected");
  await expect(ga4(page)).toContainText("Connected");
});

test("[E.2] [K.2] without a Google key the step says what is missing, and skipping says what stays unknown and leads on", async ({ page }) => {
  await signIn(page, createMember("nogoogle", "member"));
  const { id } = newSite();
  await page.goto(`/sites/${id}/connect`);
  await expect(card(page).getByText("Ask an admin to add a Google key in the app settings.")).toBeVisible();
  await expect(card(page).getByText(/Without Search Console it will not be known what people search for/)).toBeVisible();
  // Left and resumed: the step is still the first unfinished one.
  await page.goto(`/sites/${id}`);
  await page.getByRole("link", { name: "Next: connect data" }).click();
  await card(page).getByRole("button", { name: "Skip and go on to the questions" }).click();
  await expect(page).toHaveURL(/\/questions$/);
  await page.goto(`/sites/${id}`);
  await expect(page.getByTestId("next-step")).toContainText("Step 4 of 4");
  await expect(dataStep(page)).toHaveText(/^3 ?Data ?skipped$/);
  await page.goto(`/sites/${id}/connect`);
  await expect(gsc(page)).toContainText("Skipped");
  await expect(ga4(page)).toContainText("Without Google Analytics it will not be known");
  await ga4(page).getByRole("button", { name: "Add: Google Analytics" }).click();
  await expect(ga4(page)).toContainText("Not connected");
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`every state of the Google card passes axe and fits (${locale}, ${colorScheme})`, async ({ page: admin, browser }) => {
      test.setTimeout(180_000);
      await setUp(admin, ["address", "button"]);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      // Not the one who set it up: a member keeps the language of the first sign-in.
      await signIn(page, createMember("googlescreens"));
      const { id, access } = newSite();
      const look = async (state: string, paths = [`/sites/${id}/connect`]) => {
        for (const width of [390, 1440])
          for (const path of paths) {
            await page.setViewportSize({ width, height: 900 });
            await page.goto(path);
            await page.waitForLoadState("networkidle");
            // What waits closed is checked open.
            if (path.endsWith("/connect")) await unfoldAll(page);
            const at = `${state}: ${path} at ${width} px`;
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
            const cut = await page.locator("[data-slot=table-container], [data-testid=google-card] td").evaluateAll((tables) => tables.filter((table) => table.scrollWidth > table.clientWidth).length);
            expect(cut, at).toBe(0);
            expect(await wcagViolations(page), at).toEqual([]);
            await page.screenshot({ path: `e2e/results/google/${locale}-${colorScheme}-${width}-${state}${path.replaceAll(id, "id").replaceAll("/", "-")}.png`, fullPage: true });
          }
      };
      await look("waiting");
      await control({ service: { properties: [...access.properties, { ...access.properties[0], id: "112", name: "Second" }] } });
      await look("choose");
      await control({ service: access });
      await look("found");
      await page.goto(`/sites/${id}/connect`);
      await card(page).getByRole("button", { name: locale === "pl-PL" ? "Połącz" : "Connect", exact: true }).click();
      await expect(card(page).locator("dl")).toBeVisible();
      await look("connected", [`/sites/${id}/connect`, `/sites/${id}/settings`, "/settings/tools", `/sites/${id}/data`]);
      await control({ service: { sites: [], properties: [] } });
      await look("attention", [`/sites/${id}/connect`, `/sites/${id}`, `/sites/${id}/data`]);
      sql(`update google_source set property = null, name = null, grant_id = null, confirmed_at = null, confirmed_by = null, facts = '{"disconnected":true}' where site_id = '${id}'; update site_source set state = 'skipped', last_error_code = null where site_id = '${id}'`);
      await look("skipped");
      sql("delete from app_setting where name in ('google_account', 'google_oauth')");
      await look("no-key", [`/sites/${id}/connect`, "/settings/tools"]);
    });

const ownerLink = (page: Page) => page.getByTestId("owner-link");
/** A member makes the link on the page of a site; it is shown once. */
async function linkFrom(page: Page, id: string, words = { make: "Make a link", field: "Link for the owner of the website" }) {
  // The address asks for the row of the link to stand open, also after the page is loaded again.
  await page.goto(`/sites/${id}/connect?open=owner`);
  await ownerLink(page).getByRole("button", { name: words.make }).click();
  await expect(ownerLink(page).getByRole("textbox", { name: words.field })).toBeFocused();
  return ownerLink(page).getByRole("textbox", { name: words.field }).inputValue();
}

test("@screen:owner [K.3] the owner of a website, without an account, adds the address and connects; the link works once", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await setUp(page);
  const { id, host, access } = newSite();
  const first = await linkFrom(page, id);
  await page.reload();
  await expect(ownerLink(page).getByRole("textbox")).toHaveCount(0);
  await ownerLink(page).getByRole("button", { name: "Make a new link" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Make a new link" }).click();
  await expect(ownerLink(page).getByRole("textbox")).toHaveValue(/\/connect\/[\w-]{43}$/);
  const link = await ownerLink(page).getByRole("textbox").inputValue();
  expect(link).not.toBe(first);

  const owner = await newUserPage(browser);
  await owner.goto(first);
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText("This link was withdrawn");
  expect(await owner.content()).not.toContain(host);
  await owner.goto(link);
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText(`Connect the data of ${host}`);
  await expect(owner.getByLabel("Address to add in Search Console")).toHaveValue(ADDRESS);
  expect(await owner.content()).not.toContain(id);
  await expect(owner.getByTestId("owner-gsc")).toContainText("Last checked:");

  // A property of another website that the shared address sees is not there.
  await control({ service: { ...access, properties: [...access.properties, { id: "222", name: "Studio", uri: "https://studio.example" }] } });
  await owner.getByRole("button", { name: "Check now" }).focus();
  await owner.keyboard.press("Enter");
  await expect(owner.getByTestId("owner-ga4")).toContainText("Found.");
  await expect(owner.getByLabel("Google Analytics property")).toContainText("Serwis Kowalski (111)");
  expect(await owner.content()).not.toContain("Studio");
  await expect(owner.getByLabel("Address to add in Search Console")).toHaveCount(0);
  await owner.getByRole("button", { name: "Connect", exact: true }).focus();
  await owner.keyboard.press("Enter");
  // Bing is left, and whoever does not have it finishes without.
  await expect(owner.getByTestId("owner-ga4")).toContainText("Connected");
  await expect(owner.getByText("No access to Bing? Finish without it.")).toBeVisible();
  await owner.getByRole("button", { name: "Finish" }).click();
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText("Thank you, the data is connected");
  await expect(owner.locator("#main")).toBeFocused();
  await owner.reload();
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText("Thank you, the data is connected");
  // The link opened one page and nothing else.
  await owner.goto(`/sites/${id}`);
  await expect(owner).toHaveURL(/\/sign-in/);

  await page.reload();
  await expect(gsc(page)).toContainText(`Access as: ${ADDRESS}.`);
  await expect(ga4(page)).toContainText("Connected");
  await expect(ownerLink(page)).toContainText("The last link was used on");
});

test("@screen:owner [K.3] the owner signs in with Google, tries another account and finishes with one source", async ({ page, browser }) => {
  await setUp(page, ["button"]);
  const { id, host } = newSite();
  await control({ accounts: { "owner@example.com": { sites: [`sc-domain:${host}`, "sc-domain:private.example"], properties: [] }, "private@example.com": { sites: [], properties: [] } } });
  const link = await linkFrom(page, id);
  const owner = await newUserPage(browser);
  await owner.goto(link);
  const start = owner.getByRole("button", { name: "Connect with Google" });
  await start.click();
  await owner.getByRole("link", { name: "Cancel" }).click();
  await expect(owner.getByRole("alert").filter({ hasText: "Access was not given." })).toBeVisible();
  await start.click();
  await owner.getByRole("link", { name: "private@example.com" }).click();
  await expect(owner.getByText("The account private@example.com sees no property of this website in: Search Console, Google Analytics.")).toBeVisible();
  await owner.getByRole("button", { name: "Connect another account" }).click();
  await owner.getByRole("link", { name: "owner@example.com" }).click();
  await expect(owner.getByTestId("owner-gsc")).toContainText("Found.");
  expect(await owner.content()).not.toContain("private.example");
  await owner.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(owner.getByTestId("owner-gsc")).toContainText("Connected");
  await owner.getByRole("button", { name: "Finish" }).click();
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText("Thank you, the data is connected");

  await page.reload();
  await expect(gsc(page)).toContainText("Access as: owner@example.com.");
  await expect(ownerLink(page)).toContainText("The last link was used on");
  // Withdrawn by a member, the next one stops at once.
  const next = await linkFrom(page, id);
  await owner.goto(next);
  await expect(owner.getByTestId("owner-page")).toBeVisible();
  await ownerLink(page).getByRole("button", { name: "Withdraw the link" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Withdraw the link" }).click();
  await expect(toast(page, "The link was withdrawn")).toBeVisible();
  await expect(ownerLink(page).getByRole("textbox")).toHaveCount(0);
  await start.click();
  await expect(owner.getByRole("heading", { level: 1 })).toHaveText("This link was withdrawn");
});

test("@screen:connect [P.4] a member confirms a setting no API shows, with the date and the name, and takes it back", async ({ page }) => {
  const member = createMember("panels", "member");
  await signIn(page, member);
  const { id } = newSite();
  // They stand under the sources, also while connecting data is the next step.
  await page.goto(`/sites/${id}/connect`);
  await expect(card(page)).toContainText("Step 3 of 4");
  await unfold(page, "Other sources, can wait");
  await unfold(page, "Settings to look at by hand");
  await expect(page.getByTestId("panel-settings")).toBeVisible();
  const setting = page.getByTestId("panel-gsc_ai");
  await expect(setting).toContainText("Not confirmed");
  await setting.getByRole("button", { name: "Confirm: Generative AI in Search Console" }).focus();
  await page.keyboard.press("Enter");
  await expect(setting).toContainText(member.name);
  await expect(setting).toContainText(`${new Date().getFullYear()}`);
  await page.reload();
  await unfold(page, "Other sources, can wait");
  await unfold(page, "Settings to look at by hand");
  await setting.getByRole("button", { name: "Take back: Generative AI in Search Console" }).click();
  await expect(setting).toContainText("Not confirmed");
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`the page of a connect link and the panels of a member pass axe and fit (${locale}, ${colorScheme})`, async ({ page: admin, browser }) => {
      test.setTimeout(180_000);
      await setUp(admin, ["address", "button"]);
      const isPolish = locale === "pl-PL";
      const [member, owner] = [await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" }), await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" })];
      await signIn(member, createMember("ownerscreens"));
      const { id, access } = newSite();
      const look = async (page: Page, state: string, path?: string) => {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          if (path) await page.goto(path);
          await page.waitForLoadState("networkidle");
          if (path?.endsWith("/connect")) await unfoldAll(page);
          const at = `${state} at ${width} px`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          await page.screenshot({ path: `e2e/results/google/${locale}-${colorScheme}-${width}-owner-${state}.png`, fullPage: true });
        }
      };
      const link = await linkFrom(member, id, isPolish ? { make: "Utwórz link", field: "Link dla właściciela strony" } : undefined);
      await look(member, "member-made");
      await look(owner, "waiting", link);
      await control({ service: access });
      await owner.getByRole("button", { name: isPolish ? "Sprawdź teraz" : "Check now" }).click();
      await expect(owner.getByTestId("owner-gsc")).toContainText(isPolish ? "Znaleziono." : "Found.");
      await look(owner, "found");
      sql(`update google_source set property = 'sc-domain:x.example', confirmed_at = now(), facts = '{}' where site_id = '${id}' and kind = 'gsc'; insert into site_source (site_id, kind, state) values ('${id}', 'gsc', 'connected') on conflict (site_id, kind) do update set state = 'connected'`);
      await look(owner, "one-connected", link);
      sql(`update connect_link set used_at = now() where site_id = '${id}'`);
      await look(owner, "used", link);
      sql(`update connect_link set used_at = null, expires_at = now() where site_id = '${id}'`);
      await look(owner, "expired", link);
      await look(member, "member-settings", `/sites/${id}/connect`);
    });
