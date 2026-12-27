import { describe, expect, it } from "vitest";
import { botOf, BOTS } from "./bots";
import { cleanAgent, cleanPath, kindOf } from "./clean";
import { apache, caddy, docker, GOOGLE, GPT, nginx, PERSON, traefik } from "./fixtures";
import { cacheOf, LONGEST_LINE, parseLine, writeLine } from "./parse";
import { sift } from "./sift";

const AT = new Date("2026-12-19T22:30:05Z");
const NOW = new Date("2026-12-20T12:00:00Z");
const OWN = [{ host: "example.com", basePath: "" }];

describe("[W2.6] one line of a log", () => {
  it.each([
    ["nginx", nginx({ at: AT, path: "/cennik?x=1" }), null],
    ["Apache with the host in front", apache({ at: AT, path: "/cennik?x=1" }), "www.example.com:443"],
    ["Caddy", caddy({ at: AT, path: "/cennik?x=1" }), "www.example.com"],
    ["Traefik", traefik({ at: AT, path: "/cennik?x=1" }), "www.example.com"],
    ["Docker around nginx", docker(nginx({ at: AT, path: "/cennik?x=1" })), null],
    ["Docker around Caddy", docker(caddy({ at: AT, path: "/cennik?x=1" })), "www.example.com"],
    ["Traefik CLF", `${nginx({ at: AT, path: "/cennik?x=1" })} 17 "web@docker" "http://172.18.0.5:3000" 12ms`, null],
  ])("%s says the same", (_, text, host) => {
    expect(parseLine(text)).toMatchObject({ at: AT.getTime(), host, ip: "192.0.2.10", forwarded: null, method: "GET", target: "/cennik?x=1", status: 200, bytes: 512, agent: GPT });
  });
  it("takes the forwarded addresses that nginx writes behind the user agent", () => {
    expect(parseLine(nginx({ at: AT, ip: "172.18.0.2" }, ' "198.51.100.1, 192.0.2.10"'))).toMatchObject({ ip: "172.18.0.2", forwarded: "198.51.100.1, 192.0.2.10" });
  });
  it("Traefik and Caddy put a passed on address in the place of the visitor's, so the one of the connection is taken", () => {
    const passed = { ip: "172.68.1.1", forwarded: "192.0.2.10" };
    expect(parseLine(traefik({ at: AT }).replace('"ClientAddr":"192.0.2.10:', '"ClientAddr":"172.68.1.1:'))).toMatchObject(passed);
    expect(parseLine(traefik({ at: AT }).replace('"ClientAddr":"192.0.2.10:', '"ClientAddr":"[2001:db8::1]:'))).toMatchObject({ ip: "2001:db8::1", forwarded: "192.0.2.10" });
    expect(parseLine(caddy({ at: AT }).replace('"remote_ip":"192.0.2.10"', '"remote_ip":"172.68.1.1"'))).toMatchObject(passed);
  });
  it("JSON with a value of another kind is read without it, or is no line, and never throws", () => {
    for (const whole of [caddy({ at: AT }), traefik({ at: AT })]) {
      const paths = (value: object): string[][] => Object.entries(value).flatMap(([key, one]) => [[key], ...(one && typeof one === "object" ? paths(one as object).map((path) => [key, ...path]) : [])]);
      for (const path of paths(JSON.parse(whole) as object)) for (const odd of [null, true, 1e300, [], [{ toString: 1 }], { toString: 1, valueOf: 1 }]) {
        const entry = JSON.parse(whole) as Record<string, Record<string, unknown>>;
        const last = path.slice(0, -1).reduce<Record<string, unknown>>((at, key) => at[key] as Record<string, unknown>, entry);
        last[path.at(-1)!] = odd;
        expect(() => {
          const line = parseLine(JSON.stringify(entry));
          if (line) sift(line, OWN, NOW);
        }, `${path.join(".")} ${JSON.stringify(odd)}`).not.toThrow();
      }
    }
  });
  it("reads IPv6, HEAD, 304 without a size, and a user name with spaces", () => {
    expect(parseLine(`2001:db8:b07::5 - jan nowak [19/Dec/2026:17:30:05 -0500] "HEAD /oferta HTTP/1.1" 304 - "-" "${GOOGLE}"`)).toMatchObject({ at: AT.getTime(), host: null, ip: "2001:db8:b07::5", method: "HEAD", status: 304, bytes: null, agent: GOOGLE });
    expect(parseLine(`example.com:80 2001:db8:b07::5 - - [19/Dec/2026:17:30:05 -0500] "GET / HTTP/1.1" 200 1 "-" "x"`)).toMatchObject({ host: "example.com:80", ip: "2001:db8:b07::5" });
  });
  it("a common format has no user agent, and a line cut in the middle is no line", () => {
    expect(parseLine('192.0.2.10 - - [19/Dec/2026:22:30:05 +0000] "GET / HTTP/1.1" 200 512')).toMatchObject({ agent: null });
    const whole = nginx({ at: AT });
    for (const cut of [whole.slice(0, -4), whole.slice(20), '192.0.2.10 - - [19/Dec/2026:22:30:05 +0000] "GET / HTTP/1.1" 200 512 0.02 "-" "x"', caddy({ at: AT }).slice(0, -9), "", "{}", "[]", '{"log":1}', "2026/12/19 22:30:05 [error] 7#7: open() failed", "#Fields: date time", `192.0.2.10 - - [19/Foo/2026:22:30:05 +0000] "GET / HTTP/1.1" 200 512 "-" "x"`]) expect(parseLine(cut), cut).toBeNull();
  });
  it("a line of the app's own format reads back as it was written, also with a tab in it", () => {
    const line = parseLine(caddy({ at: AT, agent: "a\tb" }))!;
    expect(parseLine(writeLine(line))).toEqual({ ...line, agent: "a b" });
    expect(line.fromCache).toBe(false);
  });
  it("[W2.6] tells an answer from a cache by its headers, and nothing without them", () => {
    const of = (headers: Record<string, string>) => cacheOf((name) => headers[name] ?? null);
    expect([of({}), of({ "Cf-Cache-Status": "HIT" }), of({ "Cf-Cache-Status": "DYNAMIC" }), of({ "X-Cache": "Hit from cloudfront" }), of({ "X-Cache": "MISS" }), of({ Age: "12" }), of({ Age: "0" })]).toEqual([null, true, false, true, false, true, false]);
  });
  it("takes no longer than its length on hostile text", () => {
    const n = LONGEST_LINE - 200;
    const began = performance.now();
    for (const text of [`${"a ".repeat(n / 2)}[`, `1 - - [19/Dec/2026:22:30:05 +0000] "${'\\"'.repeat(n / 2)}`, `1 - - [19/Dec/2026:22:30:05 +0000] "GET / x" 200 1 "-" "${"\\".repeat(n)}`, "{".repeat(n), " [".repeat(n / 2)]) for (let i = 0; i < 20; i++) parseLine(text);
    for (const path of ["/@".repeat(n / 2), `/${"a@".repeat(n / 2)}`, `/a@${"b.".repeat(n / 2)}`, `/${"%40".repeat(n / 3)}`, `/${"a".repeat(n)}`, `/${"eyJ".repeat(n / 3)}`, `/${"eyJa.".repeat(n / 5)}`, `/${"%25".repeat(n / 3)}`, `/${"0a1b2c3d-".repeat(n / 9)}`, `/${"a1-".repeat(n / 3)}`, `/${";".repeat(n)}`]) for (let i = 0; i < 20; i++) cleanPath(path);
    expect(performance.now() - began).toBeLessThan(2000);
  });
});

describe("[W2.6] what is kept", () => {
  it("a bot is known by its own name before a slash, not by the address of its description", () => {
    for (const { token } of BOTS) expect(botOf(`Mozilla/5.0 (compatible; ${token}/1.0; +https://example.com/x)`)).toBe(token);
    for (const agent of [PERSON, "x (+https://openai.com/gptbot)", "gptbot/1.0", "NotGPTBot/1.0", "Googlebot-Image/1.0", "Google-Extended", "GPTBot", "GPTBot;", "GPTBot-Https/1.0"]) expect(botOf(agent)).toBeNull();
    expect(botOf("Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)")).toBe("Bytespider");
    expect(botOf("DuckDuckBot-Https/1.1; (+https://duckduckgo.com/duckduckbot)")).toBe("DuckDuckBot");
  });
  /** The shape of a signed token, made of invented words while the test runs. */
  const madeUpToken = ['{"alg":"none"}', '{"sub":"1"}', "not-a-signature"].map((part) => Buffer.from(part).toString("base64url")).join(".");
  it.each([
    ["/cennik?utm_source=chatgpt.com&token=abc#x", "/cennik?utm_source=chatgpt.com"],
    ["/cennik?utm_source=%3Cb%3E", "/cennik"],
    ["https://example.com/o-nas?x", "/o-nas"],
    ["/reset/0123456789abcdef0123456789abcdef", "/reset/[code]"],
    ["/u/jan.nowak%40example.com/x", "/u/[email]/x"], ["/u/jan.nowak%2540example.com", "/u/[email]"],
    ["/zamowienie/3F2504E0-4f89-41d3-9a0c-0305e82c3301/pdf", "/zamowienie/[code]/pdf"], ["/x-3f2504e0-4f89-41d3-9a0c-0305e82c3301", "/x-[code]"],
    [`/auth/${madeUpToken}`, "/auth/[code]"],
    ["/zaproszenie/x7k2m9p4q8r1z5t6w3n0", "/zaproszenie/[code]"], ["/s/aB3-x9kQzT7_mN2pL5vR8", "/s/[code]"], ["/assets/application-DiwrgTda9.js", "/assets/[code].js"],
    ["/koszyk;jsessionid=1A2B3C/dalej", "/koszyk"], ["/koszyk%3bsid=1", "/koszyk"],
    ["/blog/najlepsze-kancelarie-2026-ranking-w-warszawie-i-okolicach", "/blog/najlepsze-kancelarie-2026-ranking-w-warszawie-i-okolicach"], ["/iphone15-128gb-czarny-nowy", "/iphone15-128gb-czarny-nowy"],
    ["/us%C5%82ugi-ksi%C4%99gowe-dla-ma%C5%82ych-firm-2026", "/us%C5%82ugi-ksi%C4%99gowe-dla-ma%C5%82ych-firm-2026"], ["/Cennik_Uslug_Ksiegowych_2026.html", "/Cennik_Uslug_Ksiegowych_2026.html"], ["/konstantynopolitanczykowianeczka", "/konstantynopolitanczykowianeczka"],
    ...["/blog/KSeF-2026-zmiany-w-fakturach", "/blog/KSeF-2026-dla-biur-rachunkowych", "/sklep/iPhone-15-Pro-128GB-czarny"].map((same): [string, string] => [same, same]),
    ["/us\\xC5\\x82ugi", "/us%C5%82ugi"], ["/us%c5%82ugi", "/us%C5%82ugi"], ["/usługi", "/us%C5%82ugi"],
    ["*", null], ["", "/"], ["\\x16\\x03", null],
  ])("the address %s stays as %s, and cleaning twice changes nothing", (from, to) => {
    expect(cleanPath(from)).toBe(to);
    if (to) expect(cleanPath(to)).toBe(to);
  });
  it("a name of a bot is cut and has no control signs", () => expect(cleanAgent(`a\u0000b\u202e${"x".repeat(900)}`)).toMatch(/^a b x{508}$/));
  it("a page, a file for robots and a picture are told apart", () => {
    expect(["/", "/cennik", "/cennik.md", "/llms.txt", "/llms-full.txt", "/robots.txt", "/_next/static/x", "/logo.PNG", "/sitemap.xml", "/oferta.html", "/cennik?utm_source=x.txt"].map(kindOf)).toEqual(["page", "page", "markdown", "llms", "llms", "robots", "file", "file", "file", "page", "page"]);
  });
  const siftOf = (text: string, own = OWN) => {
    const found = sift(parseLine(text)!, own, NOW);
    return "hit" in found ? `${found.hit.bot} ${found.hit.host} ${found.hit.target}` : found.skip;
  };
  it("[F8.1] the visits with which the app watches a website are no visits of a bot", () => {
    const own = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot";
    expect(siftOf(nginx({ at: AT, agent: own }))).toBe("GPTBot null /");
    expect(siftOf(nginx({ at: AT, agent: `${own} EcholotMonitor` }))).toBe("person");
  });
  it("a line of a person, of another website and of a wrong clock is not kept", () => {
    expect(siftOf(nginx({ at: AT, agent: PERSON }))).toBe("person");
    expect(siftOf(caddy({ at: AT, host: "example.pl" }))).toBe("elsewhere");
    expect(siftOf(caddy({ at: AT, host: "blog.example.com" }))).toBe("elsewhere");
    expect(siftOf(caddy({ at: AT, host: "WWW.Example.com:8443", path: "/x" }))).toBe("GPTBot example.com /x");
    expect(siftOf(nginx({ at: AT }))).toBe("GPTBot null /");
    expect(siftOf(nginx({ at: new Date("2026-12-21T11:00:00Z") }))).toBe("GPTBot null /");
    expect(siftOf(nginx({ at: new Date("2026-12-21T13:00:00Z") }))).toBe("future");
    expect(siftOf(nginx({ at: new Date("2024-12-19T00:00:00Z") }))).toBe("old");
  });
  it("a website under a path takes its own pages and the files for robots", () => {
    const own = [{ host: "example.com", basePath: "/pl" }];
    expect(["/pl", "/pl/cennik", "/plan", "/en", "/robots.txt"].map((path) => siftOf(caddy({ at: AT, path }), own))).toEqual(["GPTBot example.com /pl", "GPTBot example.com /pl/cennik", "elsewhere", "elsewhere", "GPTBot example.com /robots.txt"]);
  });
});
