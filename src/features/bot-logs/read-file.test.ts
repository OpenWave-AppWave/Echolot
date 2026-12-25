import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { apache, caddy, CHATGPT, GOOGLE, nginx, PERSON, traefik, type Visit } from "./fixtures";
import { MOST_LINES, type Part, readLog } from "./read-file";
import { sendPart } from "./send";

const now = new Date("2026-12-20T12:00:00Z");
const VISITS: Visit[] = [
  { at: new Date("2026-12-18T10:00:00Z") }, { at: new Date("2026-12-18T10:00:01Z"), agent: PERSON, ip: "198.51.100.7", path: "/konto?token=secret" }, { at: new Date("2026-12-19T10:00:00Z"), agent: CHATGPT, path: "/cennik" },
  { at: new Date("2026-12-19T23:30:00Z"), agent: PERSON }, { at: new Date("2026-12-20T09:00:00Z"), agent: GOOGLE, path: "/usługi", status: 404 },
];
async function read(content: string | Buffer, more: Partial<Parameters<typeof readLog>[1]> = {}) {
  const parts: Part[] = [];
  const counts = await readLog(new Blob([content as BlobPart]), { own: [{ host: "example.com", basePath: "" }], zone: "Europe/Warsaw", now, send: async (part) => void parts.push(part), ...more });
  return { counts, parts, lines: parts.flatMap(({ lines }) => lines), days: parts.flatMap(({ days }) => days) };
}

describe("[F1.2] a log read in the browser", () => {
  it.each([["nginx", nginx, 5], ["Apache", apache, 0], ["Caddy", caddy, 0], ["Traefik", traefik, 0]])("%s gives the same counts, and no line of a person leaves", async (_, write, hostless) => {
    const { counts, lines, days, parts } = await read(VISITS.map((visit) => write(visit)).join("\n"));
    expect(counts).toEqual({ read: 5, bots: 3, hostless, nameless: 0, elsewhere: 0, future: 0, old: 0, unreadable: 0 });
    // The evening of a person is a day the log covers, in the zone of the site.
    expect(days).toEqual(["2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(parts[0].until).toBe("2026-12-20T09:00:00.000Z");
    expect(lines.join("\n")).not.toMatch(/198\.51|konto|secret|Macintosh/);
    expect(lines.map((line) => line.split("\t").slice(6, 8))).toEqual([["/", "200"], ["/cennik", "200"], ["/us%C5%82ugi", "404"]]);
  });
  it("reads gzip by what it is, Windows line ends, empty lines, a line cut by rotation and one that is far too long", async () => {
    const text = `10:00:00Z] "GET\r\n${nginx(VISITS[0])}\r\n\r\n${"x".repeat(300_000)}\r\n${nginx(VISITS[2])}\r\n${nginx(VISITS[4]).slice(0, 50)}`;
    for (const content of [text, gzipSync(text)]) expect((await read(content)).counts).toMatchObject({ read: 5, bots: 2, unreadable: 3 });
  });
  it("leaves out what names another website and says how much", async () => {
    const { counts, lines } = await read([caddy(VISITS[0]), caddy({ ...VISITS[2], host: "example.pl" })].join("\n"));
    expect(counts).toMatchObject({ bots: 1, elsewhere: 1 });
    expect(lines).toHaveLength(1);
  });
  it("a line that does not say who asked covers no day, and is counted", async () => {
    const { counts, days, parts } = await read([nginx(VISITS[0]), '198.51.100.7 - - [19/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 512'].join("\n"));
    expect(counts).toMatchObject({ read: 2, bots: 1, nameless: 1, hostless: 1 });
    expect(days).toEqual(["2026-12-18"]);
    expect(parts[0].until).toBe("2026-12-18T10:00:00.000Z");
  });
  it("a cookie in the place of the forwarded addresses stays on the computer", async () => {
    const { lines } = await read(nginx(VISITS[0], ' "session=secret, 192.0.2.10, 999.1.1.1, 2001:db8::1"'));
    expect(lines.map((line) => line.split("\t").slice(3, 5))).toEqual([["192.0.2.10", "192.0.2.10, 2001:db8::1"]]);
    expect((await read(nginx({ ...VISITS[0], ip: "bot.example.com" }, ' "id=1"'))).lines[0].split("\t").slice(3, 5)).toEqual(["-", "-"]);
  });
  it("sends a large log in parts that the server takes", async () => {
    const many = Array.from({ length: 12_000 }, (_, i) => nginx({ at: new Date(VISITS[0].at.getTime() + i * 1000), path: `/${"ż".repeat(i % 60)}` })).join("\n");
    let bytes = 0;
    const { parts, counts, lines } = await read(many, { onRead: (more) => (bytes += more) });
    expect(counts.bots).toBe(12_000);
    expect(lines).toHaveLength(12_000);
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) {
      expect(part.lines.length).toBeLessThanOrEqual(MOST_LINES);
      expect(Buffer.byteLength(JSON.stringify(part))).toBeLessThan(1024 * 1024);
    }
    expect(bytes).toBe(Buffer.byteLength(many));
  });
  it("refuses an unknown format with three of its lines, before anything is sent", async () => {
    const send = vi.fn();
    await expect(read("a;b;c\n\n1;2;3\n4;5;6\n7;8;9", { send })).rejects.toMatchObject({ code: "unknown", sample: ["a;b;c", "1;2;3", "4;5;6"] });
    await expect(read("192.0.2.10 - - [18/Dec/2026:10:00:00 +0000] \"GET / HTTP/1.1\" 200 512\n", { send })).rejects.toMatchObject({ code: "no_agent" });
    await expect(read("", { send })).rejects.toMatchObject({ code: "empty" });
    await expect(read("PK\u0003\u0004", { send })).rejects.toMatchObject({ code: "archive" });
    await expect(read("a\0b", { send })).rejects.toMatchObject({ code: "not_text" });
    expect(send).not.toHaveBeenCalled();
  });
  it("gives what it could read of a file that ends too early, and says so", async () => {
    const packed = gzipSync(Array.from({ length: 3000 }, (_, i) => nginx({ at: new Date(VISITS[0].at.getTime() + i * 1000), path: `/${Math.sin(i)}` })).join("\n"));
    const parts: Part[] = [];
    await expect(read(packed.subarray(0, packed.length - 4000), { send: async (part) => void parts.push(part) })).rejects.toMatchObject({ code: "broken" });
    expect(parts.flatMap(({ lines }) => lines).length).toBeGreaterThan(100);
  });

  it("[F1.2] says that a folder or a file that is gone cannot be opened", async () => {
    const folder = Object.assign(new Blob(), { slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException("", "NotFoundError")) }) });
    await expect(readLog(folder, { own: [], zone: "UTC", send: async () => {} })).rejects.toMatchObject({ code: "no_access" });
  });
});

it("[F1.2] a part is sent again when nobody answered, waits as long as it is told, and stops when sending again cannot help", async () => {
  const answers = [null, new Response(null, { status: 503, headers: { "retry-after": "10" } }), Response.json({ added: 1 })];
  const wait = vi.fn(async () => {});
  vi.stubGlobal("fetch", vi.fn(async () => answers.shift() ?? Promise.reject(new TypeError("failed"))));
  const part = { days: [], until: "", lines: [] };
  expect(await sendPart("x", part, wait)).toEqual({ added: 1 });
  expect(wait.mock.calls).toEqual([[1000], [10_000]]);
  await expect(sendPart("x", part, wait)).rejects.toMatchObject({ code: "failed" });
  for (const [status, code] of [[401, "signed_out"], [404, "gone"], [400, "failed"]] as const) {
    const fetched = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", fetched);
    await expect(sendPart("x", part, wait)).rejects.toMatchObject({ code });
    expect(fetched).toHaveBeenCalledTimes(1);
  }
  vi.unstubAllGlobals();
});
