import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { test as base, type Browser, type BrowserContext, type BrowserContextOptions, expect, type Locator, type Page } from "@playwright/test";
import { ImapFlow } from "imapflow";

export { expect };

export type Member = { email: string; name: string; password: string };

// Locally there is no proxy, so each browser context gets its own client address for the sign-in limits.
const clientIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

// Playwright closes only the context it made: pages left open here would keep animating and streaming under every later test.
const opened = new Set<BrowserContext>();

export const test = base.extend<{ closeOpened: void }>({
  closeOpened: [
    async ({}, provide) => {
      await provide();
      await Promise.all([...opened].map((context) => context.close()));
      opened.clear();
    },
    { auto: true },
  ],
  context: async ({ context }, provide) => {
    await context.setExtraHTTPHeaders({ "x-forwarded-for": clientIp() });
    await provide(context);
  },
});

export async function newUserPage(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ locale: "en-GB", ...options, extraHTTPHeaders: { "x-forwarded-for": clientIp() } });
  opened.add(context);
  return context.newPage();
}

/** Checks in both languages and themes at the same time. For what only reads: the four share the data of the test. */
export const inEveryLook = (check: (look: { locale: "en-GB" | "pl-PL"; colorScheme: "light" | "dark" }) => Promise<void>) =>
  Promise.all((["en-GB", "pl-PL"] as const).flatMap((locale) => (["light", "dark"] as const).map((colorScheme) => check({ locale, colorScheme }))));

export const uniqueEmail = (label: string) => `${label}.${Date.now()}.${randomBytes(3).toString("hex")}@example.com`;
export const newPassword = () => `e2e-${randomBytes(15).toString("base64url")}`;

/** Makes a member with the command an operator uses (password on stdin). */
export function createMember(label: string, role: "admin" | "member" = "admin"): Member {
  const member = { email: uniqueEmail(label), name: `${label[0].toUpperCase()}${label.slice(1)} ${randomBytes(2).toString("hex")}`, password: newPassword() };
  const command = ["compose", "exec", "-T", "web", "node", "cli.mjs", "create-member", "--email", member.email, "--name", member.name, "--role", role, "--password-stdin"];
  execFileSync("docker", command, { input: `${member.password}\n`, stdio: ["pipe", "ignore", "inherit"] });
  return member;
}

/** Signs in and, unless a failure is expected, waits until the app has left the sign-in page. */
export async function signIn(page: Page, member: Pick<Member, "email" | "password">, { path = "/sign-in", expectSuccess = true } = {}) {
  await page.goto(path);
  // Not by label: the same helper serves both languages.
  await page.locator("#email").fill(member.email);
  await page.locator("#password").fill(member.password);
  await page.locator('form button[type="submit"]').click();
  if (expectSuccess) await expect(page).not.toHaveURL(/\/sign-in/);
}

/** The form's own message (Next.js also renders an empty role=alert route announcer). */
export const formAlert = (page: Page) => page.locator("form").getByRole("alert");

/** Where "/" leads: to the only site, otherwise to the list of sites. */
export const HOME = /\/sites(\/[0-9a-f-]{36})?$/;

/** Signed in as `name`: the account menu names the member. Which page is open depends on how many sites there are. */
export async function expectSignedIn(page: Page, name: string) {
  await expect(page.getByRole("button", { name: `Account menu: ${name}` })).toBeVisible();
}

/** The menu of a site, or of the app, in both languages. */
export const menu = (page: Page) => page.getByRole("navigation", { name: /^(Main navigation|Nawigacja główna)$/ });

/** The steps of setting up a site, in both languages. They stand in the sidebar and above the page, and only one of the two is shown. */
export const steps = (page: Page) => page.getByRole("list", { name: /^(Steps of adding a site|Kroki dodawania strony)$/ });
/** The buttons and links that are filled with the colour of the one main action, by what is painted: a link has no variant to ask for. */
export const primaries = (page: Page) =>
  page.getByRole("main").evaluate((main) => {
    const probe = main.appendChild(document.createElement("i"));
    probe.style.background = "var(--primary)";
    const ink = getComputedStyle(probe).backgroundColor;
    probe.remove();
    // A chosen cell of a switch has the same ink and is no action.
    return [...main.querySelectorAll("a, button:not([role=radio])")].filter((one) => !one.hasAttribute("aria-current") && one.checkVisibility() && getComputedStyle(one).backgroundColor === ink).map((one) => one.textContent!.replace(/\s+/g, " "));
  });

/** The words somebody sees in the page, without `rows` (data to look through), the names of figures, what is closed and what only a screen reader says. */
const wordsOf = (page: Page, rows: string) =>
  page.getByRole("main").evaluate((main, rows) => {
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const words: string[] = [];
    while (texts.nextNode()) {
      const { parentElement: parent, textContent } = texts.currentNode;
      if (!parent!.checkVisibility() || parent!.closest(`.sr-only, [role=group] > p:first-child, details:not([open]) > :not(summary), ${rows}`)) continue;
      words.push(...textContent!.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)));
    }
    return words;
  }, rows);

/** The starts of the paragraphs with a line over 68 characters, counted as half an em each. A row laid out by flex is no line of text. */
const longLines = (page: Page) =>
  page.getByRole("main").evaluate((main) =>
    [...main.querySelectorAll("p")]
      .filter((p) => {
        const style = getComputedStyle(p);
        if (!p.checkVisibility() || style.display.endsWith("flex") || p.closest(".sr-only, details:not([open]) > :not(summary)")) return false;
        const text = document.createRange();
        text.selectNodeContents(p);
        const box = p.getBoundingClientRect();
        return Math.min(box.right, Math.max(...[...text.getClientRects()].map(({ right }) => right))) - box.left > 34 * parseFloat(style.fontSize) + 1;
      })
      .map((p) => p.textContent!.slice(0, 80)),
  );

/** Neither more words nor more height than a page may have, and no line too long to read. */
export async function isShort(page: Page, most: { words: number; height: number }, rows = "tr") {
  const words = await wordsOf(page, rows);
  expect(words.length, `${words.length} words: ${words.join(" ")}`).toBeLessThanOrEqual(most.words);
  expect(await page.evaluate(() => document.documentElement.scrollHeight), "height in px").toBeLessThanOrEqual(most.height);
  expect(await longLines(page), "lines over 68 characters").toEqual([]);
}

export async function signOut(page: Page) {
  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
}

/** Waits until React has taken a control over: a press before that is lost. */
export const hydrated = (control: Locator) => expect.poll(() => control.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps")))).toBe(true);
/** Presses the name of a closed part of a page. */
export const unfold = (page: Page, name: string | RegExp) => page.getByRole("main").locator("summary").filter({ hasText: name }).click();
/** Opens every closed part, so that what is in it is checked too. */
export const unfoldAll = (page: Page) => page.getByRole("main").locator("details").evaluateAll((all) => all.forEach((one) => one.setAttribute("open", "")));

/** Runs SQL in the local database, for a state that the screens cannot make. */
export const sql = (query: string) => execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "echolot", "-d", "echolot", "-v", "ON_ERROR_STOP=1", "-qAt"], { input: query, encoding: "utf8" }).trim();

const compose = (...args: string[]) => execFileSync("docker", ["compose", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** One container of the local stack: kill it, stop it, start it. */
export const worker = (...args: string[]) => compose(...args, "worker");
export const web = (...args: string[]) => compose(...args, "web");

/** An invented site, made in the database until a screen can add one. */
export function createSite(host: string) {
  return sql(`insert into site (host, display_url, brand, country, language, confirmed_at) values ('${host}', 'https://${host}', 'Example', 'PL', 'pl', now()) returning id`);
}
/** Starts the run of three fake steps with the command an operator uses. */
export const measure = (host: string, kind = "test") => compose("exec", "-T", "web", "node", "cli.mjs", "measure", "--site", host, "--kind", kind);

/** A toast by its text: the visible item, not Radix's announcement that lives about a second. */
export const toast = (page: Page, text: string | RegExp) => page.getByRole("region", { name: /^(Notifications|Powiadomienia)/ }).getByRole("listitem").filter({ hasText: text });

/** Picks an option of the design system's Select. */
export async function choose(trigger: Locator, option: string) {
  await trigger.click();
  await trigger.page().getByRole("option", { name: option, exact: true }).click();
}

/** WCAG 2.1 AA violations of the page, or of one part of it, once its entrance animations have finished: axe measures the contrast that is painted. */
export async function wcagViolations(page: Page, within = "html") {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
  await expect(page).toHaveTitle(/./);
  const { violations } = await new AxeBuilder({ page }).include(within).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
}

/** Messages GreenMail delivered to an address; it makes the account, with the address as password, on the first one. */
export async function inbox(address: string) {
  // GreenMail's self-signed test certificate on the loopback; never used outside e2e.
  const client = new ImapFlow({ host: "127.0.0.1", port: Number(process.env.E2E_MAIL_PORT ?? 3996), secure: true, tls: { rejectUnauthorized: false }, auth: { user: address, pass: address }, logger: false });
  const messages: { subject: string; from: string; body: string; source: string }[] = [];
  try {
    await client.connect();
  } catch {
    return messages;
  }
  try {
    await client.mailboxOpen("INBOX");
    for await (const m of client.fetch("1:*", { envelope: true, source: true })) {
      const source = m.source?.toString() ?? "";
      // Quoted-printable: soft line breaks out, bytes back.
      const bytes = source.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
      messages.push({ subject: m.envelope?.subject ?? "", from: m.envelope?.from?.[0]?.address ?? "", body: Buffer.from(bytes, "latin1").toString("utf8"), source });
    }
    return messages;
  } finally {
    await client.logout();
  }
}
