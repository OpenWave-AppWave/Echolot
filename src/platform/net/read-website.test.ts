import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuardError } from "./net-guard";
import { connectionProblem, readWebsite, type WebsiteError } from "./read-website";

let answer: RequestListener;
const asked: { host?: string; url?: string; headers: object }[] = [];
const server = createServer((request, response) => {
  asked.push({ host: request.headers.host, url: request.url, headers: request.headers });
  answer(request, response);
});
beforeEach(async () => {
  asked.length = 0;
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
  vi.stubEnv("WEBSITES_TEST_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});
const refused = (address: string, options = {}) => readWebsite(address, options).then(() => "read", (error: WebsiteError) => error.code);

it("[W0.1] follows redirects and shows each of them", async () => {
  answer = (request, response) => (request.headers.host === "old.example" ? response.writeHead(301, { location: "https://www.new.example/pl/#top" }).end() : response.end("<title>New</title>"));
  expect(await readWebsite("http://old.example/")).toMatchObject({ asked: "http://old.example/", hops: [{ address: "http://old.example/", status: 301 }], address: "https://www.new.example/pl/", status: 200, text: "<title>New</title>" });
  expect(asked.map(({ host, url }) => [host, url])).toEqual([["old.example", "/"], ["www.new.example", "/pl/"]]);
  expect(JSON.stringify(asked)).not.toMatch(/cookie|authorization|referer/i);

  answer = (_, response) => response.writeHead(302, { location: "/again" }).end();
  asked.length = 0;
  expect(await refused("https://loop.example/")).toBe("redirect_loop");
  expect(asked).toHaveLength(6);
});

it("[W0.1] the guard is asked about every address of the way, and only the web's ports and schemes are visited", async () => {
  const resolve = vi.fn(async (host: string): Promise<string> => { throw new GuardError(host === "inside.invalid" ? "address_not_allowed" : "host_not_found"); });
  answer = (_, response) => response.writeHead(302, { location: "http://inside.invalid/admin" }).end();
  expect(await refused("https://out.example/", { resolve })).toBe("address_not_allowed");
  expect(resolve).toHaveBeenCalledExactlyOnceWith("inside.invalid");
  expect(await refused("https://nowhere.invalid/", { resolve })).toBe("host_not_found");
  for (const location of ["http://169.254.169.254/", "http://[::1]/", "http://127.0.0.1/"]) {
    answer = (_, response) => response.writeHead(302, { location }).end();
    expect(await refused("https://out.example/")).toBe("address_not_allowed");
  }
  for (const location of ["http://out.example:5432/", "file:///etc/passwd", "ftp://out.example/", "http://name:word@out.example/"]) {
    answer = (_, response) => response.writeHead(302, { location }).end();
    expect(await refused("https://out.example/")).toBe("website_address_refused");
    expect(await refused(location)).toBe("website_address_refused");
  }
});

it("[C7] a redirect ends where the caller does not follow, and that address is never asked", async () => {
  answer = (request, response) => (request.url === "/" ? response.writeHead(302, { location: "/closed" }).end() : response.end("secret"));
  await expect(readWebsite("https://a.example/", { mayFollow: (address) => !address.endsWith("/closed") })).rejects.toMatchObject({ code: "robots_refused", address: "https://a.example/closed" });
  expect(asked.map(({ url }) => url)).toEqual(["/"]);
});

it("reads packed answers and old character sets, and stops at the limit of what unpacks", async () => {
  answer = (_, response) => response.writeHead(200, { "content-encoding": "br" }).end(brotliCompressSync("zażółć"));
  expect((await readWebsite("https://a.example/")).text).toBe("zażółć");
  answer = (_, response) => response.writeHead(200, { "content-type": "text/html; charset=ISO-8859-2" }).end(Buffer.from([0xb1, 0xe6, 0xea]));
  expect((await readWebsite("https://a.example/")).text).toBe("ąćę");
  answer = (_, response) => response.end(gzipSync("<urlset/>"));
  expect((await readWebsite("https://a.example/sitemap.xml.gz")).text).toBe("<urlset/>");
  answer = (_, response) => response.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(200_000)));
  expect(await refused("https://a.example/", { maxBytes: 100_000 })).toBe("website_too_large");
  answer = (_, response) => response.end(gzipSync(Buffer.alloc(200_000)));
  expect(await refused("https://a.example/", { maxBytes: 100_000 })).toBe("website_unreadable");
  answer = (_, response) => response.writeHead(200, { "content-encoding": "something" }).end("x");
  expect(await refused("https://a.example/")).toBe("website_unreadable");
});

it("a packing it does not know, whatever its name, is only unreadable", async () => {
  for (const name of ["constructor", "__proto__", "toString"]) {
    answer = (_, response) => response.writeHead(200, { "content-encoding": name }).end("x");
    expect(await refused("https://a.example/")).toBe("website_unreadable");
  }
});

it("says why nothing was read, and gives up in time", async () => {
  answer = (_, response) => void response.write("half");
  expect(await refused("https://slow.example/", { timeoutMs: 60 })).toBe("website_too_slow");
  answer = (request) => void request.socket.destroy();
  expect(await refused("https://broken.example/")).toBe("website_unreachable");
  answer = (_, response) => response.writeHead(404).end("gone");
  expect(await readWebsite("https://gone.example/")).toMatchObject({ status: 404, text: "gone" });
  const stop = new AbortController();
  answer = () => stop.abort(new Error("stopped"));
  await expect(readWebsite("https://slow.example/", { signal: stop.signal })).rejects.toThrow("stopped");
});

it("[W0.1] tells an expired certificate from an invalid one and from silence", () => {
  const said = (code?: string) => connectionProblem(Object.assign(new Error(), { code }));
  expect(said("CERT_HAS_EXPIRED")).toBe("certificate_expired");
  for (const code of ["DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_NOT_YET_VALID"]) expect(said(code), code).toBe("certificate_invalid");
  expect(said("ECONNREFUSED")).toBe("connection_refused");
  for (const code of ["ECONNRESET", "ENOTFOUND", undefined]) expect(said(code), code).toBe("website_unreachable");
});

it("leaves out a character that no database takes", async () => {
  answer = (_, response) => response.end("a\0\u0001b\n");
  expect((await readWebsite("https://a.example/")).text).toBe("ab\n");
});
