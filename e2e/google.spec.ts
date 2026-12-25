import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { choose, createMember, createSite, expect, newUserPage, signIn, sql, test, toast, wcagViolations } from "./fixtures";
import { approved } from "./invented";

// The fake Google of compose.dev.yaml, with what its source gives (src/test/google/server.ts).
const FAKE = "http://127.0.0.1:3009/google";
const CLIENT = { id: "invented-client.apps.googleusercontent.com", secret: "invented-client-secret" };
const ADDRESS = "echolot-e2e@example.iam.gserviceaccount.com";
const KEY_FILE = JSON.stringify({ type: "service_account", client_email: ADDRESS, private_key: generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey });
const control = (behaviour: object) => fetch(`${FAKE}/control`, { method: "POST", body: JSON.stringify(behaviour) });
const forget = () => sql("delete from app_setting where name in ('google_account', 'google_oauth'); delete from site where host like 'e2e-google-%'");

const card = (page: Page) => page.getByTestId("google-card");
const gsc = (page: Page) => page.getByTestId("google-gsc");
const ga4 = (page: Page) => page.getByTestId("google-ga4");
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

const connect = (page: Page) => card(page).getByRole("button", { name: "Connect", exact: true });

test("@screen:connect [K.1] [K.3] [F1.2] the address is added at Google, what is found is proposed and a member confirms it", async ({ page }) => {
  await setUp(page);
  expect(await page.content()).not.toContain("BEGIN PRIVATE KEY");
  const { id, access } = newSite();
  await page.goto(`/sites/${id}`);
  await expect(page.getByTestId("next-step")).toContainText("Step 2 of 4: connect the site's data");
  await page.getByRole("link", { name: "Next: connect data" }).click();
  await expect(card(page).getByText("Step 2 of 4: connect the site's data")).toBeVisible();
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
  await expect(gsc(page)).toContainText(`Access as: ${ADDRESS}. Data is not read yet.`);
  await expect(ga4(page)).toContainText("Serwis Kowalski");
  await expect(card(page).getByText("Time zone: Europe/Warsaw")).toBeVisible();

  await page.goto(`/sites/${id}/data`);
  await expect(page.getByText("Connected, no data yet").first()).toBeVisible();
  await expect(page.getByText("Sources ready: 0 of 2")).toBeVisible();
  // Also the opened row does not call it done.
  await page.getByText("Search Console", { exact: true }).first().click();
  await expect(page.getByText(/^Connected, no data yet: /).first()).toBeVisible();

  await page.goto(`/sites/${id}/connect`);
  await ga4(page).getByRole("button", { name: "Disconnect: Google Analytics" }).click();
  await expect(page.getByRole("alertdialog")).not.toContainText("collected");
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(ga4(page)).toContainText("Disconnected.");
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

  // The same card lies in the settings of the site.
  await page.goto(`/sites/${id}/settings`);
  await expect(gsc(page)).toContainText("Connected");

  // A source that lost its access can be checked again, disconnected or skipped.
  await control({ service: { sites: [], properties: [] } });
  await page.goto(`/sites/${id}/connect`);
  await expect(gsc(page)).toContainText("Needs attention");
  await expect(gsc(page)).not.toContainText("collected");
  await expect(gsc(page).getByRole("button", { name: "Disconnect: Search Console" })).toBeVisible();
  await gsc(page).getByRole("button", { name: "Skip: Search Console" }).click();
  await expect(gsc(page)).toContainText("Skipped");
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
  await expect(card(page).getByText("Ask an admin to add a Google key in the settings.")).toBeVisible();
  await expect(card(page).getByText(/Without Search Console it will not be known what people search for/)).toBeVisible();
  // Left and resumed: the step is still the first unfinished one.
  await page.goto(`/sites/${id}`);
  await page.getByRole("link", { name: "Next: connect data" }).click();
  await card(page).getByRole("button", { name: "Skip and go on to the questions" }).click();
  await expect(page).toHaveURL(/\/questions$/);
  await page.goto(`/sites/${id}`);
  await expect(page.getByTestId("next-step")).toContainText("Step 3 of 4");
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
