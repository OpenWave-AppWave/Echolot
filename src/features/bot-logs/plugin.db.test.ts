import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, indexNow, session, user } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { cleanUp, echolot, newWordPress } from "@/test/website-server";
import { PERSON } from "./fixtures";
import { revokeToken } from "./ingest";
import { makePlugin } from "./plugin";
import { liveSource } from "./view";

// The real plugin in a real WordPress (src/test/website-server.ts), against the real address and database.

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

const GPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.4; +https://openai.com/gptbot)";
let by: { id: string; sessionId: string };
let wp: Awaited<ReturnType<typeof newWordPress>>;
let there: Awaited<ReturnType<typeof echolot>>;
let id: string;

const pathsOf = async (siteId = id) => (await db.select({ path: botHit.path, status: botHit.status }).from(botHit).where(eq(botHit.siteId, siteId))).map(({ path, status }) => `${path} ${status}`).sort();
/** A new copy of the plugin for a site, which sends to the test. */
async function zipFor(siteId: string) {
  vi.stubEnv("BETTER_AUTH_URL", there.url);
  const made = await makePlugin(siteId, by);
  vi.unstubAllEnvs();
  if (!made.ok) throw new Error(made.error);
  return Buffer.from(made.zip, "base64");
}
const waiting = async () => Number(await wp.php("global $wpdb; echo $wpdb->get_var(\"SELECT COUNT(*) FROM {$wpdb->prefix}echolot_visits\");"));
/** As if the last try were long ago, so that the next visit of a bot sends. */
const later = () => wp.php("$s = (array) get_option('echolot_logs_state', []); $s['tried'] = 0; update_option('echolot_logs_state', $s, false);");
const pageOf = () => wp.php("Echolot\\Logs\\show_page();");
const cron = () => wp.php("do_action('echolot_logs_send');");

beforeAll(async () => {
  by = { id: await newMember(), sessionId: crypto.randomUUID() };
  await db.update(user).set({ role: "admin" }).where(eq(user.id, by.id));
  await db.insert(session).values({ id: by.sessionId, token: crypto.randomUUID(), userId: by.id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  ({ id } = await newSite("wp.example", { timeZone: "UTC", platform: "wordpress", confirmedAt: new Date() }));
  there = await echolot();
  wp = await newWordPress();
});
beforeEach(async () => {
  await db.delete(botAddressList);
  await db.insert(botAddressList).values({ name: "gptbot", ranges: ["127.0.0.0/8"], readAt: new Date(), triedAt: new Date() });
  there.refuse = 0;
  there.bodies.length = 0;
  there.signs = 0;
});
afterAll(async () => {
  await cleanUp();
  await db.$client.end();
});

it("[F1.2] [F9.3] a bot reaches the app with its final status, and a person writes nothing", async () => {
  const before = await wp.php("global $wpdb; echo implode(',', $wpdb->get_col('SHOW TABLES')), count(wp_load_alloptions());");
  expect(await wp.install(await zipFor(id))).toContain("active");
  expect(await wp.run("ls /var/www/html/wp-content/mu-plugins")).toContain("echolot-logs-loader.php");
  await later();
  for (const [path, agent] of [["/?q=GPTBot/1.4", PERSON], ["/konto", `${PERSON} openai.com/gptbot`]]) await wp.visit(path, agent);
  expect([await waiting(), there.bodies]).toEqual([0, []]);

  expect((await wp.visit("/?utm_source=chatgpt.com&e=anna@example.com", GPT)).status).toBe(200);
  expect(await pathsOf()).toEqual(["/?utm_source=chatgpt.com 200"]);
  expect(there.bodies.join()).not.toMatch(/anna|wp-login/);
  expect(there.bodies.join()).toContain("utm_source=chatgpt.com");
  // The next one waits: the last batch has just gone. A sign of life takes it along, and comes also when nothing waits.
  expect((await wp.visit("/nie-ma-takiej/", GPT)).status).toBe(404);
  expect(await waiting()).toBe(1);
  await cron();
  await cron();
  expect([await waiting(), await pathsOf(), there.signs]).toEqual([0, ["/?utm_source=chatgpt.com 200", "/nie-ma-takiej/ 404"], 1]);
  expect((await liveSource(id))!.kind).toBe("wordpress");
  expect(await wp.php("echo wp_next_scheduled('echolot_logs_send') ? 'planned' : 'none';")).toBe("planned");
  expect(before).not.toContain("echolot");
  expect(await wp.run("cat /tmp/debug.log 2>/dev/null || true")).toBe("");
});

it("[F1.2] sees what a security plugin refuses", async () => {
  await wp.run("cat >/var/www/html/wp-content/plugins/guard.php", "<?php\n/* Plugin Name: Guard */\nif (strpos($_SERVER['REQUEST_URI'] ?? '', 'zakaz')) { http_response_code(403); exit('no'); }");
  await wp.php("activate_plugin('guard.php');");
  await later();
  expect((await wp.visit("/zakaz", GPT)).status).toBe(403);
  expect(await pathsOf()).toContain("/zakaz 403");
  await wp.php("deactivate_plugins('guard.php');");
});

it("[F8.3] answers for the key file of IndexNow and for no other", async () => {
  const [{ key }] = await db.select({ key: indexNow.key }).from(indexNow).where(eq(indexNow.siteId, id));
  expect(await wp.visit(`/${key}.txt`, PERSON)).toEqual({ status: 200, body: key });
  expect((await wp.visit(`/${"a".repeat(32)}.txt`, PERSON)).status).not.toBe(200);
  expect((await wp.visit("/robots.txt", PERSON)).body).not.toMatch(/echolot|GPTBot/i);
});

it("[F1.2] keeps the visits while the app does not take them, never above the limit, and says why", async () => {
  there.refuse = 503;
  await later();
  await wp.visit("/przerwa/", GPT);
  expect(await waiting()).toBe(1);
  expect(await pageOf()).toContain("answered with an error (503)");
  await wp.php("global $wpdb; $wpdb->query(\"INSERT INTO {$wpdb->prefix}echolot_visits (line) WITH RECURSIVE n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 999) SELECT line FROM {$wpdb->prefix}echolot_visits, n, (SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) m LIMIT 4999\");");
  await wp.visit("/za-duzo/", GPT);
  expect(await waiting()).toBe(5000);
  expect(await pageOf()).toContain("This is the limit");
  // Many wait, but while the app refuses, a crowd of bots does not make the website ask at every visit.
  const tried = "echo get_option('echolot_logs_state')['tried'];";
  const last = await wp.php(tried);
  await wp.visit("/tlum/", GPT);
  expect(await wp.php(tried)).toBe(last);
  there.refuse = 0;
  await cron();
  // Ten batches of five hundred, and one line that came many times is one visit.
  expect([await waiting(), there.bodies.length]).toEqual([0, 10]);
  expect(await pathsOf()).toContain("/przerwa/ 404");
  expect(await pathsOf()).not.toContain("/za-duzo/ 404");

  // The hosting lets nothing out.
  await wp.constants("define('WP_HTTP_BLOCK_EXTERNAL', true);");
  await wp.visit("/blokada/", GPT);
  await cron();
  expect(await pageOf()).toContain("could not reach");
  await wp.constants("define('DISABLE_WP_CRON', true); define('WP_CACHE', true);");
  // A page cache answers before any plugin starts, so nobody can count that visit, and the page says so.
  await wp.run("cat >/var/www/html/wp-content/advanced-cache.php", "<?php if ($_SERVER['REQUEST_URI'] === '/z-pamieci/') exit('kept');");
  expect((await wp.visit("/z-pamieci/", GPT)).body).toBe("kept");
  const page = await pageOf();
  expect(page).toContain("The numbers are a lower bound: advanced-cache.php");
  expect(page).toContain("WP-Cron");
  // Without that clock the visits go with the next bot.
  await later();
  await wp.visit("/bez-zegara/", GPT);
  expect(await pathsOf()).toEqual(expect.arrayContaining(["/blokada/ 404", "/bez-zegara/ 404"]));
  expect((await pathsOf()).join()).not.toContain("z-pamieci");
  await wp.run("rm /var/www/html/wp-content/advanced-cache.php");
  await wp.constants();
});

it("[F1.2] [F9.3] without its table it gives no sign of life, says so, and makes the table again", async () => {
  await wp.php("global $wpdb; $wpdb->query(\"DROP TABLE {$wpdb->prefix}echolot_visits\");");
  await cron();
  expect(there.signs + there.bodies.length).toBe(0);
  expect(await pageOf()).toContain("cannot store the visits");
  await cron();
  expect(there.signs).toBe(1);
  expect(await pageOf()).toContain("Works");
});

it("[F1.2] a batch that nobody can read is dropped, and the page says so", async () => {
  await wp.php("global $wpdb; $wpdb->insert($wpdb->prefix . 'echolot_visits', ['line' => 'rubbish GPTBot/1.4']);");
  await cron();
  expect(await waiting()).toBe(0);
  const page = await pageOf();
  expect(page).toContain("it was dropped");
  expect(page).not.toContain("Does not work");
  await cron();
});

it("[F1.2] a withdrawn token is said where plugins are looked at, and a new copy takes over", async () => {
  await revokeToken(id, by);
  await later();
  await wp.visit("/bez-tokenu/", GPT);
  expect(await waiting()).toBe(1);
  expect(await wp.php("set_current_screen('plugins'); do_action('admin_notices');")).toContain("no longer takes this token");
  expect(await wp.php("update_user_meta(1, 'locale', 'pl_PL'); clean_user_cache(1); wp_set_current_user(0); wp_set_current_user(1); Echolot\\Logs\\show_page(); delete_user_meta(1, 'locale');")).toContain("Echolot nie przyjmuje już tego tokenu");
  expect(await wp.install(await zipFor(id))).toContain("active");
  await wp.visit("/znowu/", GPT);
  expect(await pathsOf()).toEqual(expect.arrayContaining(["/bez-tokenu/ 404", "/znowu/ 404"]));
  expect(await pageOf()).toMatch(/Works[\s\S]*GPTBot, \/znowu\//);
});

it("[F1.2] only an administrator sends a test, and only from the page", async () => {
  const post = (user: number, nonce: string) => wp.php(`wp_set_current_user(${user}); $_REQUEST['_wpnonce'] = ${nonce}; do_action('admin_post_echolot_logs_test');`);
  await post(0, "wp_create_nonce('echolot_logs_test')");
  await post(1, "'x'");
  expect(there.signs).toBe(0);
  await post(1, "wp_create_nonce('echolot_logs_test')");
  expect(there.signs).toBe(1);
});

it("[F1.2] starts with the others where mu-plugins is closed, stops when switched off, and leaves nothing behind", async () => {
  await wp.php("deactivate_plugins('echolot-logs/echolot-logs.php');");
  await wp.visit("/wylaczona/", GPT);
  expect([await waiting(), await wp.run("ls /var/www/html/wp-content/mu-plugins")]).toEqual([0, ""]);
  await wp.run("rmdir /var/www/html/wp-content/mu-plugins && touch /var/www/html/wp-content/mu-plugins");
  await wp.php("activate_plugin('echolot-logs/echolot-logs.php');");
  await later();
  await wp.visit("/bez-loadera/", GPT);
  expect(await pathsOf()).toContain("/bez-loadera/ 404");
  expect(await pathsOf()).not.toContain("/wylaczona/ 404");
  expect(await pageOf()).toContain("mu-plugins is closed");
  await wp.run("rm /var/www/html/wp-content/mu-plugins");

  await wp.php("deactivate_plugins('echolot-logs/echolot-logs.php'); uninstall_plugin('echolot-logs/echolot-logs.php');");
  expect(await wp.php("global $wpdb; echo $wpdb->get_var(\"SELECT COUNT(*) FROM {$wpdb->options} WHERE option_name LIKE '%echolot%' OR option_value LIKE '%echolot%'\"), count($wpdb->get_col(\"SHOW TABLES LIKE '%echolot%'\"));")).toBe("00");
});

it("[F1.2] in a network every site sends with its own token", async () => {
  await wp.php("global $wpdb; require_once ABSPATH . 'wp-admin/includes/upgrade.php'; require_once ABSPATH . 'wp-admin/includes/network.php'; foreach ($wpdb->tables('ms_global') as $n => $t) $wpdb->$n = $t; install_network(); populate_network(1, 'wp.example', 'a@example.com', 'Net', '/', true);");
  await wp.constants("define('MULTISITE', true); define('SUBDOMAIN_INSTALL', true); define('DOMAIN_CURRENT_SITE', 'wp.example'); define('PATH_CURRENT_SITE', '/'); define('SITE_ID_CURRENT_SITE', 1); define('BLOG_ID_CURRENT_SITE', 1);");
  await wp.php("echo wp_insert_site(['domain' => 'drugi.example', 'path' => '/', 'network_id' => 1, 'user_id' => 1]); switch_to_blog(2); update_option('permalink_structure', '/%postname%/');");
  const second = await newSite("drugi.example", { timeZone: "UTC", platform: "wordpress", confirmedAt: new Date() });
  expect(await wp.install(await zipFor(id), "echo is_wp_error($e = activate_plugin('echolot-logs/echolot-logs.php', '', true)) ? $e->get_error_message() : 'active';")).toContain("active");
  await wp.visit("/siec/", GPT);
  // The copy belongs to the first site, so the second one stays silent until it gets its own.
  await wp.visit("/obca/", GPT, "drugi.example");
  expect(await wp.install(await zipFor(second.id), "echo 'installed';")).toContain("installed");
  await wp.visit("/swoja/", GPT, "drugi.example");
  await cron();
  expect(await pathsOf()).toContain("/siec/ 404");
  expect(await pathsOf(second.id)).toEqual(["/swoja/ 404"]);
  await wp.php("deactivate_plugins('echolot-logs/echolot-logs.php', false, true); uninstall_plugin('echolot-logs/echolot-logs.php');");
  expect(await wp.php("global $wpdb; echo count($wpdb->get_col(\"SHOW TABLES LIKE '%echolot%'\")), count($wpdb->get_col(\"SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE '%echolot%'\"));")).toBe("00");
});
