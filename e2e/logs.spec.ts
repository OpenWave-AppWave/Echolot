import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { createMember, expect, inEveryLook, newUserPage, signIn, sql, test, unfold, unfoldAll, wcagViolations } from "./fixtures";
import { approved, studied } from "./invented";

// Logs of an invented website. The fake lists of compose.dev.yaml give 192.0.2.0/24 to every bot.
const forget = () => sql("delete from site where host like 'e2e-logs-%'");
const card = (page: Page) => page.getByTestId("logs-card");
const bots = (page: Page) => page.getByTestId("traffic-bots");
/** One way to give the logs: the proposed one stands open, the others under "Another way". */
const way = (page: Page, one: "server" | "app" | "wordpress" | "upload") => card(page).getByTestId(`logs-way-${one}`);
const other = (page: Page) => unfold(page, /^(Another way|Inny sposób)$/);
/** The connections of a site whose server is proposed, so the upload of files stands under "Another way". */
async function toUpload(page: Page, id: string) {
  await page.goto(`/sites/${id}/connect?open=logs`);
  await other(page);
}
const GPT = "Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)";
const CHATGPT = "Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)";
const GOOGLE = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const PERSON = "Mozilla/5.0 (Macintosh) Chrome/143.0.0.0 Safari/537.36";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 86_400_000;

function line(ago: number, second: number, agent: string, path = "/", { ip = "192.0.2.10", status = 200 } = {}) {
  const noon = new Date(Math.floor(Date.now() / DAY) * DAY - ago * DAY + DAY / 2 + second * 1000);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${ip} - - [${two(noon.getUTCDate())}/${MONTHS[noon.getUTCMonth()]}/${noon.getUTCFullYear()}:12:${two(noon.getUTCMinutes())}:${two(noon.getUTCSeconds())} +0000] "GET ${path} HTTP/2.0" ${status} 512 "-" "${agent}" "-"`;
}
/** A visit made this moment, as the test visit has to be. */
function lineNow(agent: string, path = "/") {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `192.0.2.10 - - [${two(now.getUTCDate())}/${MONTHS[now.getUTCMonth()]}/${now.getUTCFullYear()}:${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())} +0000] "GET ${path} HTTP/2.0" 200 512 "-" "${agent}" "-"`;
}
const LOG = [
  line(1, 1, CHATGPT, "/cennik"), line(1, 2, GPT, "/cennik?klucz=tajne"), line(1, 3, GOOGLE, "/oferta"), line(1, 4, GOOGLE, "/stara", { status: 404 }), line(1, 5, PERSON, "/konto/sekret", { ip: "203.0.113.9" }),
  line(1, 6, GPT, "/", { ip: "198.51.100.7" }), line(1, 7, "Bytespider/1.0"), line(1, 8, GPT, "/robots.txt"), line(1, 9, GPT, "/llms.txt"), line(2, 1, PERSON), line(4, 1, CHATGPT), line(10, 1, GOOGLE),
];
const file = (name: string, content: string | Buffer) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(content) });
const newHost = () => `e2e-logs-${randomBytes(4).toString("hex")}.example`;
const outcomes = (page: Page) => page.getByTestId("log-outcomes").getByRole("listitem");

// The worker reads the fake lists every five minutes at most; the tests do not wait for it.
test.beforeAll(() => sql(`insert into bot_address_list (name, ranges, read_at, tried_at) select unnest(array['gptbot', 'chatgpt_user', 'google']), array['192.0.2.0/24'], now(), now() on conflict (name) do update set ranges = excluded.ranges, read_at = now(), tried_at = now(), error = null`));
test.beforeEach(forget);
test.afterAll(forget);

test("@screen:connect [F1.2] [F9.3] a log is read in the browser by keyboard, only bots leave it, and the same file twice changes nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, createMember("logs", "member"));
  const id = approved(newHost());
  await page.goto(`/sites/${id}/traffic?part=bots`);
  await expect(bots(page)).toContainText("There are no logs yet");
  await bots(page).getByRole("link", { name: "Add logs" }).click();
  await expect(way(page, "server")).toBeVisible();
  await expect(way(page, "upload")).toBeHidden();
  await card(page).locator("summary").filter({ hasText: "Another way" }).press("Enter");
  const [files, own, submit] = [card(page).getByLabel("Log files"), card(page).getByRole("checkbox"), card(page).getByRole("button", { name: "Read the logs" })];
  await submit.press("Enter");
  await expect(files).toBeFocused();
  await expect(files).toHaveAccessibleDescription(/Choose a file first/);
  await files.setInputFiles([file("access.log", LOG.slice(0, 6).join("\r\n")), file("access.log.1.gz", gzipSync(LOG.join("\n")))]);
  await submit.press("Enter");
  await expect(own).toBeFocused();
  await expect(own).toHaveAccessibleDescription(/tick the box/);
  const sent: string[] = [];
  page.on("request", (request) => request.url().endsWith("/logs") && sent.push(request.postData() ?? ""));
  await own.press("Space");
  await submit.press("Enter");
  await expect(outcomes(page)).toHaveCount(2);
  await expect(outcomes(page).nth(0)).toContainText("Lines in the file: 6, of them bots: 5. Bot visits added: 5.");
  await expect(outcomes(page).nth(0)).toContainText("Lines in which this log names no website: 6. All of them were counted as e2e-logs-");
  await expect(outcomes(page).nth(1)).toContainText("Lines in the file: 12, of them bots: 10. Bot visits added: 5. The same ones were there before: 5.");
  expect(sent.join()).toContain("GPTBot");
  expect(sent.join()).not.toMatch(/203\.0\.113|sekret|tajne|Macintosh/);
  await expect(card(page)).toContainText("Logs added");

  await files.setInputFiles(file("again.log", LOG.join("\n")));
  await own.press("Space");
  await submit.press("Enter");
  await expect(outcomes(page)).toHaveCount(1);
  await expect(outcomes(page)).toContainText("Bot visits added: 0. The same ones were there before: 10.");
  expect(sql(`select count(*) from bot_hit where site_id = '${id}'`)).toBe("10");

  await card(page).getByRole("link", { name: "See which bots visit the website" }).press("Enter");
  await expect(bots(page)).toBeInViewport();
  const first = page.getByTestId("traffic-first");
  await expect(first.getByRole("link", { name: /^Opened by assistants, at least 2, / })).toBeVisible();
  await expect(bots(page).getByRole("row", { name: /^Visits under a false name of a bot/ })).toContainText("at least 1");
  await expect(bots(page).getByRole("row", { name: /^Pages that answered bots with an error/ })).toContainText("All requests for pages: 5.");
  await bots(page).getByRole("link", { name: /^Pages that answered bots with an error, / }).press("Enter");
  await expect(page.getByTestId("figure-rows")).toContainText("/stara");
  await expect(page.getByTestId("figure-rows")).toContainText("404");
  await page.goto(`/sites/${id}/traffic?part=bots`);
  await page.waitForLoadState("networkidle");
  await bots(page).locator("summary").filter({ hasText: "Other requests of bots" }).press("Enter");
  await bots(page).getByRole("link", { name: /^Requests for robots\.txt, / }).press("Enter");
  await expect(page.getByTestId("figure-rows")).toContainText("/robots.txt");
});

test("[F1.2] a file that is no log is refused with its first lines, and nothing is sent", async ({ page }) => {
  await signIn(page, createMember("logsbad"));
  const id = approved(newHost());
  await toUpload(page, id);
  await card(page).getByLabel("Log files").setInputFiles([file("orders.csv", "id;name\n1;x\n2;<b>y</b>\n3;z"), file("common.log", '192.0.2.1 - - [01/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 5'), file("logs.zip", "PK\u0003\u0004")]);
  await card(page).getByRole("checkbox").check();
  await card(page).getByRole("button", { name: "Read the logs" }).click();
  await expect(outcomes(page)).toHaveCount(3);
  await expect(outcomes(page).nth(0)).toContainText("This format is not known");
  await expect(outcomes(page).nth(0).locator("code")).toHaveText(["id;name", "1;x", "2;<b>y</b>"]);
  await expect(outcomes(page).nth(1)).toContainText("does not hold the name of the browser");
  await expect(outcomes(page).nth(2)).toContainText("cannot unpack this archive");
  await expect(outcomes(page).getByText("Not read", { exact: true })).toHaveCount(3);
  // Nothing went in: no way on, and the files stay chosen.
  await expect(card(page).getByRole("link", { name: "See which bots" })).toHaveCount(0);
  await expect(card(page).getByRole("checkbox")).toBeChecked();
  expect(sql(`select count(*) from log_day where site_id = '${id}'`)).toBe("0");
});

test("[W2.6] visits from the address of a proxy are not confirmed, and are not called false", async ({ page }) => {
  await signIn(page, createMember("logsproxy"));
  const id = approved(newHost());
  await toUpload(page, id);
  await card(page).getByLabel("Log files").setInputFiles(file("access.log", [line(1, 1, GPT, "/", { ip: "172.18.0.2" }), line(1, 2, GPT, "/", { ip: "198.51.100.7" })].join("\n")));
  await card(page).getByRole("checkbox").check();
  await card(page).getByRole("button", { name: "Read the logs" }).click();
  await expect(outcomes(page)).toContainText("Not confirmed: 2. The log may hold the address of a proxy");
  await expect(outcomes(page)).not.toContainText("false name");
});

test("[F1.2] a session that ended is said on the page, and the files stay chosen", async ({ page, context }) => {
  await signIn(page, createMember("logsout"));
  const id = approved(newHost());
  await toUpload(page, id);
  await card(page).getByLabel("Log files").setInputFiles(file("access.log", LOG.join("\n")));
  await card(page).getByRole("checkbox").check();
  await context.clearCookies();
  await card(page).getByRole("button", { name: "Read the logs" }).click();
  await expect(outcomes(page)).toContainText("Your session has ended");
  await expect(card(page).getByRole("checkbox")).toBeChecked();
});

test("[W2.6] the address that takes logs asks for a member, this origin and a known form", async ({ page, request }) => {
  const id = approved(newHost());
  const [path, data] = [`/api/sites/${id}/logs`, { days: [], until: new Date().toISOString(), lines: [] }];
  expect((await request.post(path, { data })).status()).toBe(401);
  await signIn(page, createMember("logsapi"));
  const origin = new URL(page.url()).origin;
  const post = async (body: object, from: string, at = path) => (await page.request.post(at, { data: body, headers: { origin: from } })).status();
  expect(await post(data, "https://example.com")).toBe(403);
  expect(await post(data, origin)).toBe(200);
  expect(await post({ ...data, lines: Array(5001).fill("x") }, origin)).toBe(400);
  expect(await post({ ...data, lines: ["x".repeat(1_100_000)] }, origin)).toBe(413);
  expect(await post(data, origin, `/api/sites/${crypto.randomUUID()}/logs`)).toBe(404);
});

test("[F1.2] an admin makes a token by keyboard, it is shown once, takes visits without a session, and ends when it is withdrawn", async ({ page, request }) => {
  await signIn(page, createMember("logstoken", "admin"));
  const id = approved(newHost());
  await page.goto(`/sites/${id}/connect?open=logs`);
  await other(page);
  // It moves to the proposed place once the token is made.
  const live = way(page, "app").getByTestId("logs-live");
  const send = async (token: string, data = "") => (await request.post("/api/ingest/logs", { data, headers: { authorization: `Bearer ${token}`, "content-type": "text/plain" } })).status();
  expect(await send("x")).toBe(401);
  await live.getByRole("button", { name: "Make a token" }).press("Enter");
  const field = live.getByRole("textbox", { name: "Token" });
  await expect(field).toBeFocused();
  const token = await field.inputValue();
  await expect(live.getByLabel("File proxy.ts")).toHaveValue(/ECHOLOT_LOG_TOKEN/);
  await live.getByRole("radio", { name: "Another Node.js app" }).click();
  await expect(live.getByLabel("File echolot-logs.mjs")).toHaveValue(/reportBots/);
  await expect(live.getByLabel("File echolot-logs.mjs")).not.toHaveValue(new RegExp(token));
  await expect(live).toContainText("Last signalno data");
  expect(await send(token)).toBe(204);
  await page.reload();
  await expect(live).not.toContainText("Last signalno data");
  await expect(live).toContainText("Last line of a botno data");
  await expect(field).toHaveCount(0);
  expect(await send(token, line(1, 1, GPT))).toBe(204);
  await page.reload();
  await expect(live).not.toContainText("no data");
  await expect(card(page)).toContainText("Last GPTBot:");
  await live.getByRole("button", { name: "Withdraw the token" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Withdraw the token" }).click();
  await expect(way(page, "server").getByRole("button", { name: "Make a token" })).toBeVisible();
  expect(await send(token)).toBe(401);
});

test("[F1.2] an admin makes a token for a server, gets commands without it, and anybody can read the script", async ({ page, request }) => {
  await signIn(page, createMember("logsserver", "admin"));
  const host = newHost();
  const id = approved(host);
  await page.goto(`/sites/${id}/connect?open=logs`);
  const live = way(page, "server").getByTestId("logs-live");
  const link = live.getByRole("link", { name: "Read the script" });
  const script = await request.get((await link.getAttribute("href"))!);
  expect([script.status(), script.headers()["content-type"]]).toEqual([200, "text/plain; charset=utf-8"]);
  expect(await script.text()).toMatch(/^#!\/bin\/sh\n[^]*ECHOLOT='http[^']+\/api\/ingest\/logs'\nBOTS='[^']*GPTBot/);
  await live.getByRole("button", { name: "Make a token" }).press("Enter");
  const token = await live.getByRole("textbox", { name: "Token" }).inputValue();
  const commands = live.getByLabel("Commands for the server");
  await expect(commands).toHaveValue(new RegExp(`install\\.sh\nless echolot-logs\\.sh\nsudo sh echolot-logs\\.sh install ${host}$`));
  await expect(commands).not.toHaveValue(new RegExp(token));
  await expect(live).toContainText("The log was written lastno data");
  expect((await request.post("/api/ingest/logs", { headers: { authorization: `Bearer ${token}`, "content-type": "text/plain", "x-log-age": "60", "x-log-backlog": "2500000" } })).status()).toBe(204);
  await page.reload();
  await expect(live).not.toContainText("The log was written lastno data");
  await expect(live).toContainText("Of the log not sent yet2.5 MB");
  // The app needs a token of its own.
  await other(page);
  const app = way(page, "app").getByTestId("logs-live");
  await expect(app).toContainText("The present token is for the server");
  await expect(app.getByLabel("File proxy.ts")).toHaveCount(0);
});

test("@screen:connect [F1.2] an admin downloads the WordPress plugin by keyboard, its token works, and a new copy asks first", async ({ page, request, browser }) => {
  const member = createMember("logsplugin", "admin");
  await signIn(page, member);
  const host = newHost();
  const id = approved(host);
  sql(`update site set platform = 'wordpress' where id = '${id}'`);
  await page.goto(`/sites/${id}/connect?open=logs`);
  const live = way(page, "wordpress").getByTestId("logs-live");
  const button = live.getByRole("button", { name: "Download the plugin" });
  const tokenOf = async (press: () => Promise<void>) => {
    const [download] = await Promise.all([page.waitForEvent("download"), press()]);
    expect(download.suggestedFilename()).toBe(`echolot-logs-${host}.zip`);
    const config = execFileSync("unzip", ["-p", await download.path(), "echolot-logs/config.php"], { encoding: "utf8" });
    expect(config).toContain(`'${host}'`);
    expect(config).toMatch(/'url' {3}=> 'http[^']+\/api\/ingest\/logs'/);
    return /'token' => '([\w-]{43})'/.exec(config)![1];
  };
  const send = async (token: string) => (await request.post("/api/ingest/logs", { data: line(1, 1, GPT), headers: { authorization: `Bearer ${token}`, "content-type": "text/plain" } })).status();
  const first = await tokenOf(() => button.press("Enter"));
  await expect(card(page)).toContainText("Waiting for the first signal");
  expect(await page.content()).not.toContain(first);
  expect(await send(first)).toBe(204);
  await page.reload();
  await expect(card(page)).toContainText("Last GPTBot:");
  await inEveryLook(async ({ locale, colorScheme }) => {
    const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
    await signIn(page, member, { path: `/sites/${id}/connect?open=logs` });
    await expect(way(page, "wordpress")).toBeVisible();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      expect(await wcagViolations(page)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/plugin-${width}-${locale}-${colorScheme}.png`, fullPage: true });
    }
    await page.context().close();
  });
  await button.press("Enter");
  const second = await tokenOf(() => page.getByRole("alertdialog").getByRole("button", { name: "Download the plugin" }).press("Enter"));
  expect([await send(first), await send(second)]).toEqual([401, 204]);
});

test("[F1.2] a member who is no admin sees who makes the token", async ({ page }) => {
  await signIn(page, createMember("logsnotoken", "member"));
  await page.goto(`/sites/${approved(newHost())}/connect?open=logs`);
  await expect(card(page)).toContainText("An admin makes the token");
  await expect(card(page).getByTestId("logs-live").getByRole("button")).toHaveCount(0);
});

test("[F1.2] a log of 200 MB is read without stopping the page", async ({ page }, info) => {
  test.setTimeout(240_000);
  await signIn(page, createMember("logslarge"));
  const id = approved(newHost());
  await toUpload(page, id);
  // Written in the page: Playwright hands over at most 50 MB.
  const people = `${Array.from({ length: 999 }, (_, i) => line(3, i % 3000, PERSON, `/${"x".repeat(60)}${i}`)).join("\n")}\n`;
  await page.evaluate(([people, visit]) => {
    const parts = Array.from({ length: 1050 }, (_, i) => [people, visit.replace("/cennik", `/cennik/${i}`)]).flat();
    const all = new DataTransfer();
    all.items.add(new File(parts, "access.log"));
    (document.getElementById("log-files") as HTMLInputElement).files = all.files;
  }, [people, `${line(3, 1, GPT, "/cennik")}\n`] as const);
  await card(page).getByRole("checkbox").check();
  const began = Date.now();
  await card(page).getByRole("button", { name: "Read the logs" }).click();
  await expect(card(page).getByRole("progressbar")).toBeVisible();
  await expect(outcomes(page)).toContainText("Lines in the file: 1,050,000, of them bots: 1,050. Bot visits added: 1,050.", { timeout: 200_000 });
  info.annotations.push({ type: "seconds", description: `${(Date.now() - began) / 1000}` });
  console.log(`200 MB read in ${(Date.now() - began) / 1000} s`);
});

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`@screen:traffic [F9.3] the bots on every screen pass axe and fit (${locale}, ${colorScheme})`, async ({ browser }) => {
      test.setTimeout(240_000);
      const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
      const isPolish = locale === "pl-PL";
      await signIn(page, createMember("logsscreens"));
      const id = approved(newHost());
      studied(id, ["/", "/cennik", "/oferta"]);
      const look = async (state: string, path: string | null) => {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          if (path) await page.goto(path);
          await page.waitForLoadState("networkidle");
          if (path?.includes("/traffic")) await unfoldAll(page);
          const at = `${state} at ${width} px`;
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
          expect(await page.locator("[data-slot=table-container]").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length), at).toBe(0);
          expect(await wcagViolations(page), at).toEqual([]);
          await page.screenshot({ path: `e2e/results/logs/${locale}-${colorScheme}-${width}-${state}.png`, fullPage: true });
        }
      };
      const traffic = `/sites/${id}/traffic?part=bots`;
      const connect = `/sites/${id}/connect?open=logs`;
      const visitTest = page.getByTestId("logs-test");
      await look("card-empty", connect);
      await expect(way(page, "server")).toBeVisible();
      await expect(way(page, "app")).toBeHidden();
      await look("traffic-empty", traffic);
      await toUpload(page, id);
      await card(page).locator("#log-files").setInputFiles([file("access.log", LOG.join("\n")), file("zamówienia.csv", "a;b\n1;2")]);
      await card(page).getByRole("checkbox").check();
      await card(page).getByRole("button", { name: isPolish ? "Wczytaj logi" : "Read the logs" }).click();
      await expect(outcomes(page)).toHaveCount(2);
      await look("card-files", null);
      await look("traffic", traffic);
      await expect(page.getByTestId("traffic-first").getByRole("link", { name: isPolish ? /co najmniej 2/ : /at least 2/ })).toBeVisible();
      await expect(bots(page)).toContainText(isPolish ? "Brak danych z dni" : "No data for days");
      await look("sheet", `/sites/${id}/traffic?figure=bot_errors`);
      await look("page", `/sites/${id}?page=%2Fcennik`);
      await expect(page.getByTestId("page-bots")).toContainText("ChatGPT-User");

      // The server: a token, the first signal, the test visit and silence.
      await page.goto(connect);
      const server = way(page, "server").getByTestId("logs-live");
      await server.getByRole("button", { name: isPolish ? "Utwórz token" : "Make a token" }).click();
      const token = await server.getByRole("textbox", { name: "Token" }).inputValue();
      await look("card-waiting", null);
      const send = async (data: string) => expect((await page.request.post("/api/ingest/logs", { data, headers: { authorization: `Bearer ${token}`, "content-type": "text/plain", "x-log-age": "1", "x-log-backlog": "0" } })).status()).toBe(204);
      await send("");
      await look("card-working", connect);
      await visitTest.getByRole("button", { name: isPolish ? "Czekaj na wizytę" : "Watch for the visit" }).click();
      await expect(visitTest).toHaveAttribute("data-state", "pending");
      await look("test-waiting", null);
      await send(lineNow(CHATGPT, "/cennik"));
      await look("test-arrived", connect);
      await expect(visitTest).toContainText(isPolish ? "Test zaliczony" : "The test passed");
      // A quarter of an hour that brought nothing.
      sql(`update log_source set test_started_at = now() - interval '20 minutes' where site_id = '${id}'`);
      await look("test-missing", connect);
      await expect(visitTest).toHaveAttribute("data-state", "missing");
      sql(`update log_source set heartbeat_at = now() - interval '5 hours' where site_id = '${id}'`);
      await look("silent", connect);
      await expect(card(page)).toContainText(isPolish ? "Brak danych z serwera albo aplikacji od" : "No data from the server or the app since");
      await look("traffic-silent", traffic);
      await expect(page.getByTestId("traffic-first")).toContainText(isPolish ? "Brak danych z serwera albo aplikacji od" : "No data from the server or the app since");
    });
