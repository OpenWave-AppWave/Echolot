import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, session, user } from "@/platform/db/schema";
import { newMember } from "@/test/sites";
import { apache, caddy, GPT, nginx, PERSON, traefik, type Visit } from "./fixtures";
import { ALPINE, cleanUp, CURL, DEBIAN, docker, LOG, newServer } from "@/test/website-server";
import { liveSource } from "./view";

// The real script on a server of a website (src/test/website-server.ts).

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

let by: { id: string; sessionId: string };
beforeAll(async () => {
  for (const image of [DEBIAN, ALPINE]) if ((await docker(["image", "inspect", image])).code) expect((await docker(["pull", "-q", image])).code, "Docker has to run").toBe(0);
});
beforeEach(async () => {
  await db.delete(botAddressList);
  await db.insert(botAddressList).values({ name: "gptbot", ranges: ["192.0.2.0/24"], readAt: new Date(), triedAt: new Date() });
  by = { id: await newMember(), sessionId: crypto.randomUUID() };
  await db.update(user).set({ role: "admin" }).where(eq(user.id, by.id));
  await db.insert(session).values({ id: by.sessionId, token: crypto.randomUUID(), userId: by.id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
});
afterEach(cleanUp);
afterAll(() => db.$client.end());

const HOUR_AGO = Math.floor(Date.now() / 1000) * 1000 - 3_600_000;
const at = (second = 0) => new Date(HOUR_AGO + second * 1000);
const bot = (path: string, second = 0, more: Partial<Visit> = {}) => nginx({ at: at(second), path, ...more });
const person = (path: string) => nginx({ at: at(), path, agent: PERSON, ip: "203.0.113.9" });

it.each([["Debian", DEBIAN], ["Alpine", ALPINE]])("[F1.2] on %s the script sends bots and never a person, goes on over every kind of rotation, and leaves nothing behind", async (_, image) => {
  const { id, there, token, folder, unit, install, tick, write, run, files, paths, host } = await newServer(by, image);
  // A person who opens addresses that name a bot, comes from one, or signs in under one.
  const sly = [person("/?q=GPTBot/1.2"), person("/konto").replace('"-"', `"https://example.com/GPTBot/1.4"`), person("/konto").replace("- -", "- GPTBot/1.4"), `${person("/konto")} "${GPT}"`, person('/\\"GPTBot/1.4\\"')];
  await write([bot("/najstarsza"), person("/konto")], `${LOG}.2`);
  await run(`gzip ${LOG}.2 && touch -d '2026-01-01 10:00:00' ${LOG}.2.gz`);
  await write([bot("/starsza"), ...sly], `${LOG}.1`);
  await run(`touch -d '2026-01-02 10:00:00' ${LOG}.1`);
  await write([bot("/dzis"), ...sly, "rubbish GPTBot/1.4"]);
  const tail = bot("/ogon");
  await run(`cat >>${LOG}`, tail.slice(0, -20));
  const before = await files();

  const installed = await install(["1", "y", "y", "y", token]);
  expect(installed.code, installed.out).toBe(0);
  expect(installed.out).toContain(`New folder  ${folder}`);
  expect(installed.out).toContain("ExecStart=/bin/sh");
  expect(await paths()).toEqual(["/dzis", "/najstarsza", "/starsza"]);
  // The end of the line that was on its way.
  await write([tail.slice(-20)]);
  expect((await tick()).code).toBe(0);
  expect(await paths()).toEqual(["/dzis", "/najstarsza", "/ogon", "/starsza"]);
  const batches = there.bodies.length;
  await tick();
  expect(there.bodies).toHaveLength(batches);
  const { writtenAt, backlogBytes, heartbeatAt, lineAt } = (await liveSource(id))!;
  expect([Date.now() - writtenAt!.getTime() < 60_000, backlogBytes, !!heartbeatAt, !!lineAt]).toEqual([true, 0, true, true]);

  // Renamed: the last lines of the old one come first, also those the web server writes after the rename.
  await write([bot("/przed-zmiana")]);
  await run(`rm ${LOG}.1; mv ${LOG} ${LOG}.1`);
  await write([bot("/po-zmianie")]);
  await tick();
  await write([bot("/po-nazwie")], `${LOG}.1`);
  await tick();
  expect(await paths()).toEqual(expect.arrayContaining(["/przed-zmiana", "/po-nazwie"]));
  expect((await liveSource(id))!.backlogBytes).toBeGreaterThan(0);
  await run(`touch -d '2026-01-03 10:00:00' ${LOG}.1`);
  await tick();
  expect(await paths()).toContain("/po-zmianie");
  // Copied and cut, then packed at once.
  await write([bot("/przed-cieciem")]);
  await run(`cp ${LOG} ${LOG}.1 && : >${LOG} && gzip -f ${LOG}.1 && touch -d '2026-01-04 10:00:00' ${LOG}.1.gz`);
  await write([bot("/po-cieciu")]);
  await tick();
  // Twice while nothing was sent.
  there.refuse = 503;
  await write([bot("/w-przerwie")]);
  expect((await tick()).out).toContain("tried again");
  await run(`mv ${LOG}.1.gz ${LOG}.3.gz; mv ${LOG} ${LOG}.2; gzip -f ${LOG}.2; touch -d '2026-01-05 10:00:00' ${LOG}.2.gz`);
  await write([bot("/srodek"), person("/konto")], `${LOG}.1`);
  await run(`touch -d '2026-01-06 10:00:00' ${LOG}.1`);
  await write([bot("/nowy")]);
  there.refuse = 0;
  await tick();
  expect(await paths()).toEqual(expect.arrayContaining(["/przed-cieciem", "/po-cieciu", "/w-przerwie", "/srodek", "/nowy"]));

  // Every line went once, and only lines of bots.
  const sent = there.bodies.join("").trim().split("\n");
  expect(new Set(sent).size).toBe(sent.length);
  for (const line of sent) expect(line).toMatch(/" "Mozilla[^"]*GPTBot\/1\.4[^"]*"$/);
  expect(sent.join()).not.toMatch(/konto|203\.0\.113|Macintosh|rubbish/);

  // Only root reads the token, and no command, variable or note of the service holds it.
  expect(await run(`stat -c '%a %U' ${folder} ${folder}/token`)).toBe("700 root\n600 root\n");
  expect(await run("cat /tmp/curl /tmp/systemctl")).not.toContain(token);
  expect(installed.out).not.toContain(token);
  // A token may start with a dash, which is no option of grep.
  expect(await run(`grep -rl -e '${token}' /etc /var /tmp /usr/local /root`)).toBe(`${folder}/token\n`);
  expect(await run(`ls -A ${folder}`)).toBe([`${unit}.service`, `${unit}.timer`, "echolot-logs.sh", "place", "settings", "token", ""].join("\n"));

  expect((await run(`sh ${folder}/echolot-logs.sh uninstall ${host} </dev/null || true`))).toContain("Nothing was changed");
  await run(`rm ${LOG}*`);
  await run(`echo y | sh ${folder}/echolot-logs.sh uninstall ${host}`);
  const names = (all: string) => all.split("\n").filter((one) => !one.includes("/var/log/nginx/"));
  expect(names(await files())).toEqual(names(before));
  expect(await run("tail -n 5 /tmp/systemctl")).toContain(`disable --now ${unit}.timer`);
});

it.each([["nginx", nginx], ["Apache", apache], ["Caddy", caddy], ["Traefik", traefik]])("[F1.2] a log of %s gives the same visits, and lines of other websites stay on the server", async (form, line) => {
  const { id, host, there, token, install, tick, write } = await newServer(by);
  const lines = (...all: Partial<Visit>[]) => all.map((one, second) => line({ at: at(second), host: `www.${host}`, ...one }));
  await write(lines({ agent: PERSON }));
  // Only the log of nginx names no website, so it asks whether it is this one's.
  const installed = await install(["1", ...(form === "nginx" ? ["y"] : []), "y", token]);
  expect(installed.code, installed.out).toBe(0);
  await write(lines({ path: "/a" }, { path: "/b", status: 404, ip: "2001:db8::1" }, { path: "/konto", agent: PERSON }, { path: '/"User-Agent":["GPTBot/1.4', agent: form === "nginx" || form === "Apache" ? "x" : PERSON }, ...(form === "nginx" ? [] : [{ path: "/obca", host: "www.example.org" }])));
  await tick();
  expect(there.bodies.join("").trim().split("\n")).toHaveLength(2);
  const found = await db.select().from(botHit).where(eq(botHit.siteId, id));
  expect(found.map(({ path, status, source }) => [path, status, source]).sort()).toEqual([["/a", 200, "server"], ["/b", 404, "server"]]);
});

it("[F1.2] the script never switches a log on, says how, and changes nothing before a yes", async () => {
  const { host, install, sh, run, put, files, there, token } = await newServer(by);
  const same = async (answers: string[], says: string) => {
    const before = await files();
    const { code, out } = await install(answers);
    expect([code, out]).toEqual([1, expect.stringContaining(says)]);
    expect(await files()).toBe(before);
  };
  await run("printf 'server {\n  access_log /srv/logs/strona.log;\n}\n' >/etc/nginx/conf.d/strona.conf");
  await same([], "This script never switches a log on");
  await same(["/var/log/none.log"], "There is no file");
  await same(["/var/log/a b.log"], "another sign");
  await run("mkdir -p /srv/logs");
  // Found in the settings of nginx.
  await put("/srv/logs/strona.log", "");
  await same(["1"], "The log is empty");
  await put("/srv/logs/strona.log", "id;name\n1;GPTBot/1.4\n");
  await same(["1"], "The format of this log is not known");
  await put("/srv/logs/strona.log", '192.0.2.1 - - [01/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 5\n');
  await same(["1"], "does not hold the name of the browser");
  await put("/srv/logs/strona.log", `${bot("/")}\n`);
  await same(["1", "n"], "Several websites in one log");
  await same(["1", "y", "n"], "Nothing was changed");
  await same(["1", "y"], "Nothing was changed");
  await same(["1", "y", "y", "short"], "no token");
  await put("/srv/logs/strona.log", `${apache({ at: at(), host: "www.example.org" })}\n`);
  await same(["1", "n"], "Nothing was changed");
  expect((await sh(`sh /tmp/echolot-logs.sh install '${host};id'`)).out).toContain("no name of a website");
  // From a pipe nobody has read it.
  expect((await sh(`cat /tmp/echolot-logs.sh | sh -s install ${host}`)).out).toContain("read it first");
  await run("rmdir /run/systemd/system");
  await same(["1", "y", "y", token], "does not run systemd");
  expect(there.bodies).toEqual([]);
  expect(await sh("cat /tmp/systemctl")).toMatchObject({ code: 1 });
});

it("[F1.2] whatever fails while it installs, the server is as it was, also when it was installed before", async () => {
  const { host, folder, unit, install, tick, write, run, files, paths, token } = await newServer(by);
  await write([bot("/")]);
  const tryAll = async (answers: string[]) => {
    const before = await files();
    for (const verb of ["daemon-reload", "start", "enable"]) {
      await run(`touch /tmp/fail-${verb}`);
      const { code, out } = await install([...answers, token]);
      await run(`rm /tmp/fail-${verb}`);
      expect([code, out], verb).toEqual([1, expect.stringContaining("Everything is put back as it was")]);
      expect(await files(), verb).toBe(before);
    }
    const wrong = await install([...answers, "A".repeat(43)]);
    expect([wrong.code, wrong.out]).toEqual([1, expect.stringContaining("does not know this token")]);
    expect(await files()).toBe(before);
  };
  const answers = ["1", "y", "y"];
  await tryAll(answers);
  expect((await install([...answers, token])).code).toBe(0);
  await write([bot("/pierwsza")]);
  await tick();
  await tryAll(answers);
  expect(await run("tail -n 1 /tmp/systemctl")).toBe(`enable --now ${unit}.timer\n`);
  // Installed again it goes on from the same place.
  await write([bot("/druga")]);
  expect((await install([...answers, token])).code).toBe(0);
  expect(await paths()).toEqual(["/druga", "/pierwsza"]);
  // Stopped half way by a power cut: the folder that was moved away comes back.
  await run(`mv ${folder} /var/lib/echolot-logs/.old-${host}`);
  await write([bot("/trzecia")]);
  expect((await install([...answers, token])).code).toBe(0);
  expect(await paths()).toEqual(["/druga", "/pierwsza", "/trzecia"]);
  expect(await run("ls -A /var/lib/echolot-logs")).toBe(`${host}\n`);
});

it("[W2.6] nothing is sent when the filter fails, and what waits goes later", async () => {
  const { install, tick, write, run, put, paths, there, token } = await newServer(by);
  await write([bot("/")]);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  await write([bot("/czeka"), person("/konto")]);
  // One lets everything through, one gives nothing, one breaks after it has written something.
  for (const awk of ["cat", "true", "head -n 1; exit 2", `case "$*" in *sites=example.com*) exec /usr/bin/awk "$@" ;; esac; cat; exit 2`]) {
    await put("/usr/local/bin/awk", `#!/bin/sh\n${awk}\n`, "755");
    const { code, out } = await tick();
    expect([code, out], awk).toEqual([1, expect.stringContaining("Nothing was sent")]);
  }
  expect(there.bodies).toEqual([]);
  await run("rm /usr/local/bin/awk");
  await tick();
  expect(await paths()).toEqual(["/czeka"]);
});

it("[W2.6] keeps its place when Echolot does not answer, and asks a refused token only once an hour", async () => {
  const { id, folder, install, tick, write, run, paths, there, token } = await newServer(by);
  await write([bot("/")]);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  await write([bot("/czeka")]);
  const place = await run(`cat ${folder}/place`);
  for (const refuse of [429, 500, 503, 413]) {
    there.refuse = refuse;
    expect((await tick()).code).toBe(refuse === 413 ? 1 : 0);
    expect(await run(`cat ${folder}/place`)).toBe(place);
  }
  there.refuse = 401;
  expect((await tick()).out).toContain("Make a new one");
  there.refuse = 0;
  expect(await tick()).toEqual({ code: 0, out: "" });
  expect(await paths()).toEqual([]);
  await run(`touch -d '2026-01-01 10:00:00' ${folder}/refused`);
  await tick();
  expect(await paths()).toEqual(["/czeka"]);
  // The log is gone: that is said, and no time of it is made up.
  await run(`rm ${LOG}`);
  expect((await tick()).code).toBe(0);
  expect(await liveSource(id)).toMatchObject({ writtenAt: null, backlogBytes: 0 });
});

it("[W2.6] a long log goes in parts of a few megabytes, without a file larger than one", async () => {
  const { id, install, tick, write, run, there, token } = await newServer(by);
  await write([bot("/")]);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  // 100 MB of people with 40 visits of bots, one line without an end of 4 MB, and zero bytes as after a crash.
  await run(`cat >/tmp/people && for i in $(seq 40); do cat /tmp/people; echo '${bot("/strona-NR")}' | sed "s/NR/$i/"; done >>${LOG}`, `${person(`/${"x".repeat(400)}`)}\n`.repeat(4400));
  await run(`head -c 4000000 /dev/zero | tr '\\000' x >>${LOG}; echo >>${LOG}; head -c 5000 /dev/zero >>${LOG}`);
  await write([bot("/ostatnia")]);
  await run(`(while sleep 0.05; do cat /var/lib/echolot-logs/*/work/part 2>/dev/null | wc -c; done) >/tmp/sizes 2>&1 & echo $! >/tmp/watch`);
  await tick();
  const first = (await liveSource(id))!;
  // A run ends after 90 MB, and says what is left.
  expect(first.backlogBytes).toBeGreaterThan(10_000_000);
  await tick();
  await run("kill $(cat /tmp/watch)");
  expect((await liveSource(id))!.backlogBytes).toBe(0);
  expect(there.bodies.join("").match(/GPTBot/g)).toHaveLength(41);
  const sizes = (await run("cat /tmp/sizes")).trim().split("\n").map(Number);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(3_000_000);
  expect(there.bodies.join("")).not.toContain("Macintosh");
});

it("[W2.6] a log whose time Echolot cannot read is refused, not sent and forgotten", async () => {
  const { install, run, put, there, token } = await newServer(by);
  for (const line of [
    `192.0.2.1 - - [2026-12-20T10:00:00+00:00] "GET / HTTP/1.1" 200 5 "-" "${GPT}"`,
    `{"ts":"2026/12/20 10:00:00","request":{"host":"example.com","method":"GET","uri":"/","headers":{"User-Agent":["${GPT}"]}},"status":200}`,
    `{"RequestPath":"/","RequestMethod":"GET","request_User-Agent":"${GPT}","time":"20 Dec 2026"}`,
  ]) {
    await put(LOG, `${line}\n`);
    const { code, out } = await install(["1", "y", "y", token]);
    expect([code, out]).toEqual([1, expect.stringContaining("The format of this log is not known")]);
  }
  await run("test ! -e /var/lib/echolot-logs");
  expect(there.bodies).toEqual([]);
});

it("[W2.6] in a log that names websites, a visit of the server by its address is of none of them", async () => {
  const { host, install, tick, write, paths, token } = await newServer(by);
  const named = (path: string, more: Partial<Visit> = {}) => `${host} ${bot(path, 0, more)}`;
  await write([named("/"), `198.51.100.7 ${bot("/po-adresie")}`]);
  // Nobody is asked whether the whole log is of this website: it names them.
  const { code, out } = await install(["1", "y", token]);
  expect([code, out]).toEqual([0, expect.not.stringContaining("Does it hold visits of")]);
  await write([named("/nasza"), `198.51.100.7 ${bot("/cudza")}`, bot("/bez-nazwy")]);
  await tick();
  expect(await paths()).toEqual(["/nasza"]);
});

it("[W2.6] another website's log beside it, and a link that leads out of its folder, are not read", async () => {
  const { folder, install, tick, write, run, paths, there, token } = await newServer(by);
  await write([bot("/")]);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  const other = LOG.replace(/\.log$/, "-2.log");
  await write([bot("/obca")], other);
  await write([bot("/przed-obrotem")]);
  // Turned over a while ago: a log that was just renamed is waited on, the web server may still write to it.
  await run(`mv ${LOG} ${LOG}.1 && touch -d '2026-01-02 10:00:00' ${LOG}.1`);
  await write([bot("/po-obrocie")]);
  await tick();
  expect(await paths()).toEqual(["/po-obrocie", "/przed-obrotem"]);
  await run("mkdir -p /root/b");
  await write([bot("/tajna")], "/root/b/access.log");
  await run(`ln -sfn /root/b/access.log ${LOG}`);
  const { code, out } = await tick();
  expect([code, out]).toEqual([1, expect.stringContaining("leads to another folder")]);
  expect(there.bodies.join("")).not.toContain("tajna");
  expect(await run(`cat ${folder}/settings`)).toContain("LOGDIR='/var/log/nginx'");
});

it("[W2.6] a log that is rotated while its lines are on their way loses none", async () => {
  const { install, tick, write, run, put, paths, token } = await newServer(by);
  await write([bot("/")]);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  await write([bot("/w-drodze")]);
  // The log turns over during the first request with lines.
  await put("/usr/local/bin/curl", `#!/bin/sh\ncase "$*" in *bots.gz*) [ -e /tmp/turned ] || { touch /tmp/turned; mv ${LOG} ${LOG}.1; echo '${bot("/nowa-1")}' >${LOG}; echo '${bot("/nowa-2")}' >>${LOG}; } ;; esac\nexec /usr/bin/curl "$@"\n`, "755");
  await tick();
  await run("rm /usr/local/bin/curl");
  await put("/usr/local/bin/curl", CURL, "755");
  await run(`touch -d '2026-01-02 10:00:00' ${LOG}.1`);
  await tick();
  expect(await paths()).toEqual(["/nowa-1", "/nowa-2", "/w-drodze"]);
});

it("[F1.2] installing again repairs a lost place, and what a killed installation left is removed", async () => {
  const { host, folder, install, tick, write, run, paths, token, sh } = await newServer(by);
  await write([bot("/")]);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  await run(`: >${folder}/place`);
  expect((await tick()).code).toBe(1);
  expect((await install(["1", "y", "y", token])).code).toBe(0);
  await write([bot("/naprawione")]);
  await tick();
  expect(await paths()).toEqual(["/naprawione"]);
  // A power cut after the token was written.
  await run(`mkdir /var/lib/echolot-logs/.new-${host} && echo sekret >/var/lib/echolot-logs/.new-${host}/token`);
  expect((await sh(`sh /tmp/echolot-logs.sh uninstall ${host}`, "y\n")).code).toBe(0);
  await run("test ! -e /var/lib/echolot-logs");
});
