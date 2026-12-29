import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { db } from "@/platform/db/client";
import { botHit } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { makeToken } from "@/features/bot-logs/ingest";
import { installText } from "@/features/bot-logs/install";
import { receiveLogs } from "@/features/bot-logs/receive";

// The server of a website, for the tests of the script: containers of two systems (GNU tools with mawk, and busybox), against the
// real address and database. Only systemctl is a stand-in: it notes what it is asked and runs what the unit names.

export const DEBIAN = "nginx:1.29.4@sha256:9dd288848f4495869f76676e419ae2d767ca99fece2ec37ec0261f9fdaab5204";
export const ALPINE = "nginx:1.29.4-alpine@sha256:4870c12cd2ca986de501a804b4f506ad3875a0b1874940ba0a2c7f763f1855b2";
export const LOG = "/var/log/nginx/access.log";
const isLinux = process.platform === "linux";
const SYSTEMCTL = `#!/bin/sh
echo "$*" >>/tmp/systemctl
[ ! -e "/tmp/fail-$1" ] || exit 1
[ "$1" = start ] || exit 0
[ -e "/etc/systemd/system/$2" ] || exit 5
exec env -i $(sed -n 's/^ExecStart=//p' "/etc/systemd/system/$2")
`;
/** Notes what other processes of the server could see of it. */
export const CURL = `#!/bin/sh
{ echo "$*"; env; } >>/tmp/curl
exec /usr/bin/curl "$@"
`;

export function docker(args: string[], input = "") {
  return new Promise<{ code: number | null; out: string }>((done, fail) => {
    const child = spawn("docker", args);
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (piece) => (out += piece));
    child.on("error", fail);
    child.on("close", (code) => done({ code, out }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
const containers: string[] = [];
const servers: Server[] = [];
/** After each test: nothing it started stays. */
export async function cleanUp() {
  if (containers.length) await docker(["rm", "-f", ...containers.splice(0)]);
  for (const server of servers.splice(0)) server.close();
}
/** The real handler behind a server, with what came to it. `refuse`: answers this instead. `signs`: calls without a line. */
export async function echolot() {
  const there = { url: "", bodies: [] as string[], signs: 0, refuse: 0 };
  const server = createServer(async (request, response) => {
    const body = Buffer.concat(await Array.fromAsync(request));
    if (there.refuse) return void response.writeHead(there.refuse).end();
    const { status } = await receiveLogs(new Request(`http://localhost:3004${request.url}`, { method: request.method, headers: request.headers as Record<string, string>, body }));
    // What came in a batch; signs of life are apart.
    if (body.length) there.bodies.push((body[0] === 0x1f ? gunzipSync(body) : body).toString());
    else there.signs++;
    expect(request.headers["content-type"]).toBe("text/plain");
    response.writeHead(status).end();
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  there.url = `http://${isLinux ? "127.0.0.1" : "host.docker.internal"}:${(server.address() as AddressInfo).port}/api/ingest/logs`;
  return there;
}

/** A server with a website, its token made by this administrator, and Echolot to send to. */
export async function newServer(by: { id: string; sessionId: string }, image = DEBIAN) {
  const host = `logi-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { timeZone: "UTC", confirmedAt: new Date() });
  const made = await makeToken(id, "server", by);
  if (!made.ok) throw new Error(made.error);
  const there = await echolot();
  const { out } = await docker(["run", "-d", "--rm", ...(isLinux ? ["--network", "host"] : []), "--entrypoint", "sleep", image, "900"]);
  const container = out.trim();
  containers.push(container);
  const sh = async (script: string, input = "") => {
    const { code, out } = await docker(["exec", "-i", container, "sh", "-c", script], input);
    return { code, out };
  };
  /** Must work. */
  const run = async (script: string, input = "") => {
    const { code, out } = await sh(script, input);
    expect(code, `${script}\n${out}`).toBe(0);
    return out;
  };
  const put = (path: string, text: string, mode = "644") => run(`cat >${path} && chmod ${mode} ${path}`, text);
  await run("rm -f /var/log/nginx/*; mkdir -p /run/systemd/system /etc/systemd/system");
  await put("/usr/local/bin/systemctl", SYSTEMCTL, "755");
  await put("/usr/local/bin/curl", CURL, "755");
  await put("/tmp/echolot-logs.sh", await installText(there.url));
  return {
    id, host, token: made.token, there, sh, run, put,
    unit: `echolot-logs-${host}`, folder: `/var/lib/echolot-logs/${host}`,
    install: (answers: string[]) => sh(`token=x sh /tmp/echolot-logs.sh install ${host}`, `${answers.join("\n")}\n`),
    /** What the timer does every minute. */
    tick: () => sh(`systemctl start echolot-logs-${host}.service`),
    write: (lines: string[], path = LOG) => run(`cat >>${path}`, lines.map((line) => `${line}\n`).join("")),
    /** Every file outside /tmp, with what is in it. */
    files: () => run("find /etc /var /usr /root /home /opt | sort; find /etc /var /usr/local /root /home -type f -exec cksum {} +"),
    paths: async () => (await db.select({ path: botHit.path }).from(botHit).where(eq(botHit.siteId, id))).map(({ path }) => path).sort(),
  };
}

const WORDPRESS = "wordpress:php8.3-fpm-alpine@sha256:4346c4597e9b531f8681d1263daf6b42e135755fba2dd44155a7963f09cc570a";
const MARIADB = "mariadb:lts@sha256:b34e1f2b9d369e43e98f3345357ad009bbbe05ccba97c83f1ee616b6f614d021";
/** Runs PHP inside WordPress as its administrator, with the code of the admin pages at hand. */
const WP = `<?php
$_SERVER['HTTP_HOST'] = getenv('AS_HOST') ?: 'wp.example'; $_SERVER['REQUEST_URI'] = getenv('AS_PATH') ?: '/'; $_SERVER['REQUEST_METHOD'] = 'GET';
define('WP_ADMIN', true);
require '/var/www/html/wp-load.php';
foreach (['admin', 'class-wp-upgrader'] as $one) require_once ABSPATH . "wp-admin/includes/$one.php";
wp_set_current_user(1);
eval(stream_get_contents(STDIN));
`;
/** A WordPress with its own database, served by PHP alone. */
export async function newWordPress() {
  for (const image of [WORDPRESS, MARIADB]) if ((await docker(["image", "inspect", image])).code) expect((await docker(["pull", "-q", image])).code, "Docker has to run").toBe(0);
  const start = async (...args: string[]) => {
    const { code, out } = await docker(["run", "-d", "--rm", ...args]);
    expect(code, out).toBe(0);
    containers.push(out.trim());
    return out.trim();
  };
  const database = await start(...(isLinux ? ["--network", "host"] : []), "--tmpfs", "/var/lib/mysql", "-e", "MARIADB_ROOT_PASSWORD=test", "-e", "MARIADB_DATABASE=wp", MARIADB, "--port=33069", "--bind-address=127.0.0.1");
  const container = await start(...(isLinux ? ["--network", "host"] : ["--network", `container:${database}`]), "--entrypoint", "sleep", WORDPRESS, "900");
  const run = async (script: string, input = "", env: string[] = []) => {
    const { code, out } = await docker(["exec", "-i", ...env.flatMap((one) => ["-e", one]), container, "sh", "-c", script], input);
    expect(code, `${script}\n${out}`).toBe(0);
    return out;
  };
  const php = (code: string, env: string[] = []) => run("php /tmp/wp.php", code, env);
  const constants = (more = "") => run("cat >/var/www/html/wp-config.php", `<?php
define('DB_NAME', 'wp'); define('DB_USER', 'root'); define('DB_PASSWORD', 'test'); define('DB_HOST', '127.0.0.1:33069'); define('DB_CHARSET', 'utf8mb4'); define('DB_COLLATE', '');
define('FS_METHOD', 'direct'); define('WP_DEBUG', true); define('WP_DEBUG_DISPLAY', false); define('WP_DEBUG_LOG', '/tmp/debug.log'); define('ECHOLOT_LOGS_HTTP', true);
${more}
$table_prefix = 'wp_';
if (!defined('ABSPATH')) define('ABSPATH', __DIR__ . '/');
require_once ABSPATH . 'wp-settings.php';
`);
  await run("cp -r /usr/src/wordpress/. /var/www/html/ && cat >/tmp/wp.php", WP);
  await constants("define('WP_INSTALLING', true);");
  await run(`until php -r 'mysqli_report(0); exit(@mysqli_connect("127.0.0.1", "root", "test", "wp", 33069) ? 0 : 1);'; do sleep 0.3; done`);
  await run("php", `<?php $_SERVER['HTTP_HOST'] = 'wp.example'; require '/var/www/html/wp-load.php'; require ABSPATH . 'wp-admin/includes/upgrade.php'; wp_install('Test', 'admin', 'a@example.com', true, '', 'test'); update_option('siteurl', 'http://wp.example'); update_option('home', 'http://wp.example'); update_option('permalink_structure', '/%postname%/');`);
  await constants();
  await run("nohup php -d opcache.enable=0 -S 127.0.0.1:8089 -t /var/www/html /tmp/router.php >/tmp/server.log 2>&1 &");
  await run("cat >/tmp/router.php", `<?php $path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH); if ($path !== '/' && is_file('/var/www/html' . $path)) return false; $_SERVER['SCRIPT_NAME'] = '/index.php'; $_SERVER['SCRIPT_FILENAME'] = '/var/www/html/index.php'; require '/var/www/html/index.php';`);
  return {
    run, php, constants,
    /** Opens an address as somebody, and gives the status and the body. */
    visit: async (path: string, agent: string, host = "wp.example") => {
      const out = await run(`curl -s -m 20 -A "$AGENT" -H "Host: ${host}" -w '\n%{http_code}' "http://127.0.0.1:8089$WHERE"`, "", [`AGENT=${agent}`, `WHERE=${path}`]);
      const at = out.lastIndexOf("\n");
      return { status: Number(out.slice(at + 1)), body: out.slice(0, at) };
    },
    /** Uploads a zip and switches the plugin on, as the page of plugins does. */
    install: async (zip: Buffer, more = "") => {
      await run("base64 -d >/tmp/plugin.zip", zip.toString("base64"));
      return php(`$up = new Plugin_Upgrader(new Automatic_Upgrader_Skin()); var_dump($up->install('/tmp/plugin.zip', ['overwrite_package' => true])); ${more || "echo is_wp_error($e = activate_plugin('echolot-logs/echolot-logs.php')) ? $e->get_error_message() : 'active';"}`);
    },
  };
}
