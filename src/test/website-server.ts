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
/** The real handler behind a server, with what came to it. `refuse`: answers this instead. */
async function echolot() {
  const there = { url: "", bodies: [] as string[], refuse: 0 };
  const server = createServer(async (request, response) => {
    const body = Buffer.concat(await Array.fromAsync(request));
    if (there.refuse) return void response.writeHead(there.refuse).end();
    const { status } = await receiveLogs(new Request(`http://localhost:3004${request.url}`, { method: request.method, headers: request.headers as Record<string, string>, body }));
    // What came in a batch; signs of life are apart.
    if (body.length) there.bodies.push(gunzipSync(body).toString());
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
