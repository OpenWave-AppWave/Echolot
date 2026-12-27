import { describe, expect, it } from "vitest";
import { BOTS, checksOf, gateOf, isInner, isNoise, listedIn, type Got, type Material, type Route, verdictOf, type Visits } from "./checks";
import { type AuditCode, AUDIT_CODES } from "./codes";
import { pageFacts } from "./page-facts";
import type { Rendered } from "./rendering";

const HOME = "https://firm.example";
const got = (address: string, more: Partial<Got> = {}): Got => ({ address, asked: address, final: address, status: 200, problem: null, challenge: false, headers: { "content-type": "text/html" }, hops: [], rawId: "raw", at: new Date(), ...more });
const rendered = (title: string, more: Partial<Rendered> = {}): Rendered => ({ status: 200, problem: null, title, canonical: null, words: 200, headings: ["Naprawa"], amounts: ["200 pln"], ...more });
const html = (path: string, head = "", body = "") => `<html lang="pl"><head><script type="application/ld+json">{"@type":"Service","name":"Naprawa"}</script><title>Strona ${path}</title><meta name="description" content="Opis ${path}"><link rel="canonical" href="${path}">${head}</head><body><h1>Naprawa</h1>${"słowo ".repeat(150)}${body}</body></html>`;
const route = (address: string, { head, body, page, ...more }: Partial<Route> & { head?: string; body?: string; page?: string } = {}): Route => {
  const url = HOME + address;
  return { address, url, kind: address === "/" ? "home" : "offer", got: got(url), facts: pageFacts(page ?? html(address, head, body), url), plain: rendered(address), js: rendered(address), renderedRawId: "render", asGptBot: null, asBingbot: null, ...more };
};
const clean = (more: Partial<Material> = {}): Material => ({
  host: "firm.example", platform: null, visits: null, routes: [route("/"), route("/oferta")],
  bots: BOTS.map(({ token }) => ({ bot: token, got: got(`${HOME}/`) })), secondPlace: { seen: "no_block_seen", rawId: "second" },
  robots: { ...got(`${HOME}/robots.txt`), text: `User-agent: *\nAllow: /\nSitemap: ${HOME}/sitemap.xml` },
  sitemap: { got: got(`${HOME}/sitemap.xml`), total: 2, listed: ["/", "/oferta"], noise: [], noisy: 0, inner: [], hreflang: false, partly: false },
  missing: got(`${HOME}/brak`, { status: 404 }), http: got("http://firm.example/", { final: `${HOME}/`, hops: [{ address: "http://firm.example/", status: 301 }] }),
  otherHost: got("https://www.firm.example/", { final: `${HOME}/` }), files: [{ path: "/llms.txt", got: got(`${HOME}/llms.txt`, { status: 404 }) }], markdown: [], copies: { hosts: [], rawId: null }, ...more,
});
const robots = (text: string, more: Partial<Got> = {}) => ({ robots: { ...got(`${HOME}/robots.txt`), text, ...more } });
const check = (material: Material, code: AuditCode) => checksOf(material).find((one) => one.code === code);
const stateOf = (material: Material, code: AuditCode) => check(material, code)?.state;
const verdict = (material: Material) => verdictOf(material, checksOf(material));

describe("[W2.7] the verdict of the stage", () => {
  it("works when nothing is wrong; what only the owner sees is said and stops nothing", () => {
    expect(checksOf(clean()).filter(({ state }) => state === "wrong" || state === "maybe" || state === "unknown").map(({ code }) => code)).toEqual(["markdown"]);
    expect(verdict(clean())).toEqual({ verdict: "works", first: null });
  });
  it("is a gap when the website is closed, empty or left out of the index", () => {
    expect(verdict(clean({ routes: [route("/", { head: '<meta name="robots" content="noindex">' }), route("/oferta")] }))).toEqual({ verdict: "gap", first: "noindex" });
    expect(verdict(clean(robots("User-agent: *\nDisallow: /")))).toEqual({ verdict: "gap", first: "robots_blocks_bot" });
    expect(verdict(clean(robots("", { status: 503 })))).toEqual({ verdict: "gap", first: "robots_unreadable" });
    expect(verdict(clean({ bots: BOTS.map(({ token }) => ({ bot: token, got: got(`${HOME}/`, { status: 403 }) })) }))).toEqual({ verdict: "gap", first: "bot_refused" });
    const empty = { plain: rendered("x", { words: 3, headings: [], amounts: null }) };
    expect(verdict(clean({ routes: [route("/", empty), route("/oferta", empty)] }))).toEqual({ verdict: "gap", first: "page_empty" });
  });
  it("is partial when some bots or pages suffer", () => {
    expect(verdict(clean(robots("User-agent: GPTBot\nDisallow: /")))).toEqual({ verdict: "partial", first: "robots_blocks_bot" });
    expect(verdict(clean({ routes: [route("/"), route("/oferta", { head: '<meta name="robots" content="none">' })] }))).toEqual({ verdict: "partial", first: "noindex" });
  });
  it("is not given when the website or what decides was not read, and needs access when we are refused too", () => {
    const lost = { got: got(`${HOME}/`, { status: null, problem: "website_unreachable", final: null }), facts: null };
    expect(verdict(clean({ routes: [route("/", lost)] }))).toEqual({ verdict: null, first: null });
    expect(verdict(clean({ robots: null }))).toEqual({ verdict: null, first: null });
    expect(verdict(clean({ routes: [route("/", { plain: null })] }))).toEqual({ verdict: null, first: null });
    expect(verdict(clean({ routes: [route("/", { got: got(`${HOME}/`, { status: 403 }), facts: null })] })).verdict).toBe("needs_access");
  });
  it("nothing read is unknown, never in order", () => {
    const nothing: Material = { host: "firm.example", platform: "wordpress", visits: null, routes: [], bots: [], secondPlace: null, robots: null, sitemap: null, missing: null, http: null, otherHost: null, files: [], markdown: [], copies: null };
    for (const platform of ["wordpress", "nextjs"] as const) expect(new Set(checksOf({ ...nothing, platform }).filter(({ code }) => code !== "real_bot_access").map(({ state }) => state))).toEqual(new Set(["unknown"]));
    const inTwo = clean({ platform: "nextjs", routes: [route("/"), route("/en", { page: html("/en").replace('"pl"', '"en"') })] });
    expect(new Set([...checksOf(nothing), ...checksOf(inTwo)].map(({ code }) => code))).toEqual(new Set(AUDIT_CODES));
  });
});

it("[W2.5] [C7] names the bots that robots.txt keeps out, with the line that does it", () => {
  const found = check(clean(robots("User-agent: *\nAllow: /\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /oferta")), "robots_blocks_bot");
  expect(found).toMatchObject({ state: "wrong", strength: "strong", routes: ["/oferta"], rawId: "raw", details: { bots: ["GPTBot", "ClaudeBot"], rules: ["GPTBot: Disallow: /oferta", "ClaudeBot: Disallow: /oferta"] } });
  expect(check(clean(robots("User-agent: Claude-User\nDisallow: /")), "robots_blocks_bot")).toMatchObject({ strength: "medium" });
  expect(check(clean(robots("User-agent: Google-Extended\nDisallow: /")), "google_extended")).toMatchObject({ state: "note", details: { blocked: 1 } });
  expect(verdict(clean(robots("User-agent: Google-Extended\nDisallow: /"))).verdict).toBe("works");
  expect(stateOf(clean(robots("<!doctype html><html></html>")), "robots_unreadable")).toBe("wrong");
  expect(stateOf(clean(robots("", { status: 404 })), "robots_blocks_bot")).toBe("good");
});

it("[W2.3] [W2.6] [F8.2] a refusal is a block, a 200 proves nothing, and panels and logs need access", () => {
  const some = clean({ bots: [{ bot: "GPTBot", got: got(`${HOME}/`, { challenge: true }) }, { bot: "bingbot", got: got(`${HOME}/`) }] });
  expect(check(some, "bot_refused")).toMatchObject({ state: "wrong", details: { bots: ["GPTBot"] } });
  expect(check(clean({ secondPlace: { seen: "blocked", rawId: "second" } }), "bot_refused")).toMatchObject({ state: "wrong", rawId: "second", details: { bots: ["GPTBot"], places: 1 } });
  expect(stateOf(clean(), "real_bot_access")).toBe("access");
  expect(stateOf(clean(), "cloudflare_training")).toBe("good");
  expect(stateOf(clean({ routes: [route("/", { got: got(`${HOME}/`, { headers: { "cf-ray": "1" } }) })] }), "cloudflare_training")).toBe("access");
  expect(stateOf(clean({ bots: [{ bot: "GPTBot", got: got(`${HOME}/`, { status: null, problem: "website_too_slow" }) }] }), "bot_refused")).toBe("unknown");
});

describe("[W2.6] [F8.2] what real bots got decides over a borrowed name", () => {
  const visits = (bot: string, more: Partial<Visits> = {}): Visits => ({ bot, requests: 5, refused: 0, opened: 5, isKeptOut: false, last: new Date(), ...more });
  const shut = (bot: string) => visits(bot, { refused: 4, opened: 1, isKeptOut: true });
  const closedHome = { routes: [route("/", { got: got(`${HOME}/`, { status: 403 }), facts: null })] };
  it("a refused search or live bot is a finding with its counts", () => {
    const one = clean({ visits: [shut("OAI-SearchBot"), shut("ChatGPT-User"), visits("bingbot")], visitsRawId: "logs" });
    expect(check(one, "real_bot_access")).toMatchObject({ state: "wrong", strength: "strong", rawId: "logs", details: { bots: ["OAI-SearchBot", "ChatGPT-User"], refused: 8, requests: 10 } });
    expect(verdict(one)).toEqual({ verdict: "partial", first: "real_bot_access" });
  });
  it("all search bots refused leave a gap, also together with what robots.txt or the probe says", () => {
    const search = BOTS.filter(({ role }) => role === "search").map(({ token }) => token);
    expect(verdict(clean({ visits: search.map(shut) }))).toEqual({ verdict: "gap", first: "real_bot_access" });
    const bots = clean().bots.map((one) => (one.bot === search[0] ? { ...one, got: got(`${HOME}/`, { status: 403 }) } : one));
    expect(verdict(clean({ bots, visits: search.slice(1).map(shut) }))).toEqual({ verdict: "gap", first: "bot_refused" });
  });
  it("a bot that trains models never counts, and one that nobody saw get a page proves nothing", () => {
    expect(stateOf(clean({ visits: [shut("GPTBot"), visits("ClaudeBot")] }), "real_bot_access")).toBe("note");
    expect(stateOf(clean({ visits: [] }), "real_bot_access")).toBe("note");
    expect(stateOf(clean({ visits: [visits("Googlebot", { requests: 1, refused: 1, opened: 0 })] }), "real_bot_access")).toBe("note");
    expect(verdict(clean({ visits: [shut("GPTBot")] })).verdict).toBe("works");
  });
  it("without logs it needs access; with a page fetched our own refusal asks for none", () => {
    expect(stateOf(clean({ visits: [visits("bingbot")] }), "real_bot_access")).toBe("good");
    expect(verdict(clean(closedHome))).toEqual({ verdict: "needs_access", first: "real_bot_access" });
    expect(verdict(clean({ ...closedHome, visits: [] })).verdict).toBe("needs_access");
    expect(verdict(clean({ ...closedHome, visits: [visits("bingbot")] }))).toEqual({ verdict: null, first: null });
    expect(verdict(clean({ ...closedHome, visits: [shut("bingbot")] }))).toEqual({ verdict: "partial", first: "real_bot_access" });
  });
  it("a finding that a real visit took one bot from stands on the answer to another", () => {
    const at = new Date("2026-12-10T10:00:00Z");
    const bots = ["GPTBot", "ClaudeBot"].map((bot) => ({ bot: bot as "GPTBot", got: got(`${HOME}/`, { status: 403, rawId: bot }) }));
    const one = clean({ bots, seen: { host: "firm.example", from: at, until: at, all: [{ store: "bots", kind: "page", bot: "GPTBot", at, url: `${HOME}/` }] } });
    expect(check(one, "bot_refused")).toMatchObject({ state: "wrong", rawId: "ClaudeBot", details: { bots: ["ClaudeBot"] } });
  });
});

it("[Q.1] a page that may not be quoted, and files a page needs that are closed", () => {
  for (const one of [{ head: '<meta name="robots" content="nosnippet">' }, { head: '<meta name="googlebot" content="max-snippet: 0">' }, { page: `<title>x</title><div data-nosnippet>${"słowo ".repeat(50)}</div>` }]) expect(stateOf(clean({ routes: [route("/", one)] }), "snippet_blocked")).toBe("wrong");
  expect(stateOf(clean({ routes: [route("/", { body: "<p data-nosnippet>x</p><span data-nosnippet>dwa słowa</span>" })] }), "snippet_blocked")).toBe("good");
  const closed = clean({ ...robots("User-agent: *\nDisallow: /assets/"), routes: [route("/", { head: '<script src="/assets/a.js"></script><script src="https://cdn.example/assets/b.js"></script>' })] });
  expect(check(closed, "resources_blocked")).toMatchObject({ state: "wrong", details: { files: [`${HOME}/assets/a.js`], count: 1 } });
});

describe("[W2.2] [F5.1] what is lost without JavaScript", () => {
  const two = (more: Partial<Route>) => clean({ routes: [route("/", more), route("/oferta", more)] });
  it("names the headings and amounts that are missing", () => {
    const found = check(clean({ routes: [route("/"), route("/oferta", { js: rendered("/oferta", { headings: ["Naprawa", "Cennik"], amounts: ["200 pln", "90 pln"] }) })] }), "content_needs_js");
    expect(found).toMatchObject({ state: "wrong", routes: ["/oferta"], rawId: "render", details: { headings: ["Cennik"], amounts: ["90 pln"] } });
  });
  it("tells an application that says the same everywhere from a website with one title", () => {
    const shell = { plain: rendered("App", { words: 50 }), js: rendered("Oferta", { words: 300 }) };
    expect(check(two(shell), "same_everywhere")).toMatchObject({ state: "wrong", routes: ["/", "/oferta"] });
    expect(verdict(two(shell))).toEqual({ verdict: "gap", first: "same_everywhere" });
    expect(stateOf(two({ plain: rendered("App"), js: rendered("App") }), "same_everywhere")).toBe("good");
  });
  it("fewer words alone is a guess, and a page the provider did not read is unknown", () => {
    expect(stateOf(two({ plain: rendered("x", { words: 150, title: null }), js: rendered("x", { words: 200 }) }), "same_everywhere")).toBe("wrong");
    const fewer = clean({ routes: [route("/", { plain: rendered("a", { words: 150 }) }), route("/oferta")] });
    expect(stateOf(fewer, "fewer_words")).toBe("maybe");
    expect(verdict(fewer).verdict).toBe("works");
    expect(stateOf(two({ js: rendered("x", { problem: "page_broken" }) }), "content_needs_js")).toBe("unknown");
  });
});

it("[F7.2] title, description, canonical, sitemap and languages", () => {
  const twins = clean({ routes: [route("/", { page: "<title>Firma</title>" }), route("/oferta", { page: "<title>Firma</title>" })] });
  for (const code of ["title", "description", "canonical"] as const) expect(check(twins, code)).toMatchObject({ state: "wrong", routes: ["/", "/oferta"] });
  const sitemap = clean().sitemap!;
  expect(stateOf(clean({ sitemap: { ...sitemap, total: 0, listed: [] } }), "sitemap_missing")).toBe("wrong");
  expect(stateOf(clean({ sitemap: { ...sitemap, got: got(`${HOME}/sitemap.xml`, { status: null, problem: "website_too_slow" }), total: 0, listed: [] } }), "sitemap_missing")).toBe("unknown");
  expect(stateOf(clean(robots("User-agent: *\nAllow: /")), "sitemap_unlisted")).toBe("wrong");
  expect(check(clean({ sitemap: { ...sitemap, listed: ["/"] } }), "sitemap_route_missing")).toMatchObject({ state: "wrong", routes: ["/oferta"] });
  expect(stateOf(clean({ sitemap: { ...sitemap, partly: true, listed: ["/"] } }), "sitemap_route_missing")).toBe("unknown");
  expect(stateOf(clean(), "hreflang_missing")).toBeUndefined();
});

it("a page is in the sitemap by its own or its canonical address, and labels and files there are noise", () => {
  const routes = [{ address: "/", url: `${HOME}/`, canonical: null }, { address: "/a", url: `${HOME}/a`, canonical: `${HOME}/b` }, { address: "/c", url: `${HOME}/c`, canonical: null }];
  expect(listedIn([HOME, `${HOME}/b/`], routes)).toEqual(["/", "/a"]);
  expect(["/tag/kawa/", "/?attachment_id=4", "/a.JPG", "/oferta/tagi"].map((one) => isNoise(HOME + one))).toEqual([true, true, true, false]);
});

it("[Q.2] addresses: a real 404, https, one step, one host, a canonical that is the page", () => {
  expect(stateOf(clean({ missing: got(`${HOME}/brak`) }), "soft_404")).toBe("wrong");
  expect(stateOf(clean({ missing: got(`${HOME}/brak`, { status: 403 }) }), "soft_404")).toBe("unknown");
  expect(stateOf(clean({ http: got("http://firm.example/") }), "no_https")).toBe("wrong");
  const hop = (status: number) => ({ address: "http://firm.example/", status });
  expect(stateOf(clean({ http: got("http://firm.example/", { final: `${HOME}/`, hops: [hop(301), hop(301)] }) }), "redirect_chain")).toBe("wrong");
  expect(stateOf(clean({ http: got("http://firm.example/", { final: `${HOME}/`, hops: [hop(302)] }) }), "redirect_chain")).toBe("wrong");
  expect(stateOf(clean({ otherHost: got("https://www.firm.example/") }), "two_addresses")).toBe("wrong");
  expect(stateOf(clean({ otherHost: got("https://www.firm.example/", { final: null, status: null, problem: "host_not_found" }) }), "two_addresses")).toBe("good");
  // A refused connection and a broken certificate are answers, a slow one is not.
  for (const [problem, state] of [["connection_refused", "good"], ["certificate_invalid", "good"], ["website_unreachable", "unknown"], ["website_too_slow", "unknown"]]) expect(stateOf(clean({ otherHost: got("https://www.firm.example/", { final: null, status: null, problem }) }), "two_addresses"), problem).toBe(state);
  expect(stateOf(clean({ http: got("http://firm.example/", { final: null, status: null, problem: "connection_refused" }) }), "no_https")).toBe("good");
  expect(stateOf(clean({ http: got("http://firm.example/", { final: null, status: null, problem: "website_unreachable" }) }), "no_https")).toBe("unknown");
  expect(check(clean({ routes: [route("/"), route("/oferta", { page: html("/") })] }), "canonical_differs")).toMatchObject({ state: "wrong", routes: ["/oferta"] });
});

it("[X.4] the size of the page: a warning from 1.5 MB, a finding from 2 MB", () => {
  const sized = (bytes: number) => check(clean({ routes: [route("/", { facts: { ...route("/").facts!, bytes } })] }), "html_size");
  expect([sized(1.4 * 1024 ** 2), sized(1.6 * 1024 ** 2), sized(2.1 * 1024 ** 2)].map((one) => [one!.state, one!.strength])).toEqual([["good", "medium"], ["wrong", "medium"], ["wrong", "strong"]]);
});

describe("[P.2] WordPress", () => {
  const wp = (more: Partial<Material>) => clean({ platform: "wordpress", ...more });
  it("the switch that hides the whole website", () => {
    const off = '<meta name="robots" content="noindex, nofollow">';
    expect(stateOf(wp({ routes: [route("/", { head: off }), route("/oferta", { head: off })] }), "wp_noindex_everywhere")).toBe("wrong");
    expect(stateOf(wp({ routes: [route("/", { head: off }), route("/oferta")] }), "wp_noindex_everywhere")).toBe("good");
  });
  it("two firms in the data, data by a script, noise in the sitemap, a wall of consent, a copy in the index", () => {
    const data = (id: string) => `<script type="application/ld+json">{"@type":"Organization","@id":"${id}","name":"A"}</script>`;
    expect(check(wp({ routes: [route("/", { body: data("#a") + data("#b") })] }), "wp_two_firms")).toMatchObject({ state: "maybe", routes: ["/"] });
    expect(stateOf(wp({ routes: [route("/", { body: data("#a") + data("#a") })] }), "wp_two_firms")).toBe("good");
    expect(check(wp({ sitemap: { ...clean().sitemap!, noise: [`${HOME}/tag/kawa/`, `${HOME}/a.jpg`], noisy: 2 } }), "wp_sitemap_noise")).toMatchObject({ state: "wrong", details: { count: 2 } });
    expect(stateOf(wp({ routes: [route("/", { page: "<title>x</title><h2>Twoja zgoda na ciasteczka</h2><p>Zaakceptuj</p>" })] }), "wp_consent_wall")).toBe("maybe");
    expect(check(wp({ copies: { hosts: ["staging.firm.example"], rawId: "s" } }), "test_copy")).toMatchObject({ state: "maybe", rawId: "s" });
  });
});

describe("[P.3] Next.js", () => {
  const next = (more: Partial<Material>) => clean({ platform: "nextjs", ...more });
  it("metadata outside the head for GPTBot is a guess, and Bingbot tells whether the setting is the cause", () => {
    const url = `${HOME}/`;
    const inside = { facts: pageFacts(html("/"), url) };
    const late = { facts: pageFacts('<html><head></head><body><title>Strona /</title></body></html>', url), rawId: "gpt" };
    expect(check(next({ routes: [route("/", { asGptBot: late, asBingbot: inside })] }), "next_metadata_in_body")).toMatchObject({ state: "maybe", strength: "medium", rawId: "gpt", details: { bingbot: 1 } });
    expect(check(next({ routes: [route("/", { asGptBot: late, asBingbot: late })] }), "next_metadata_in_body")).toMatchObject({ state: "maybe", details: { bingbot: 0 } });
    expect(stateOf(next({ routes: [route("/", { asGptBot: inside && { ...inside, rawId: "gpt" }, asBingbot: null })] }), "next_metadata_in_body")).toBe("good");
  });
  it("an address of a test host in the canonical or the data", () => {
    expect(check(next({ routes: [route("/", { head: '<meta property="og:url" content="http://localhost:3000/">' })] }), "next_internal_host")).toMatchObject({ state: "wrong", details: { files: ["http://localhost:3000/"] } });
    expect(stateOf(next({}), "next_internal_host")).toBe("good");
  });
});

it("[C8] [C9] Markdown and llms.txt are noted and never count", () => {
  const found = clean({ files: [{ path: "/llms.txt", got: got(`${HOME}/llms.txt`, { headers: { "content-type": "text/plain" } }) }], markdown: [{ address: "/", got: got(`${HOME}/index.md`, { headers: { "content-type": "text/markdown" } }) }] });
  expect(check(found, "llms")).toMatchObject({ state: "note", strength: "cheap", details: { files: ["/llms.txt"] } });
  expect(check(found, "markdown")).toMatchObject({ state: "note", strength: "cheap", routes: ["/"] });
});

describe("[W2.7] [C7] a ban that touches a part of the website is no gap, and no ban is passed over", () => {
  it("one bot banned from the home page and others from another page", () => {
    expect(verdict(clean(robots("User-agent: *\nDisallow: /oferta\nUser-agent: GPTBot\nDisallow: /")))).toEqual({ verdict: "partial", first: "robots_blocks_bot" });
  });
  it("only the bots that come when a person asks", () => {
    expect(verdict(clean(robots("User-agent: ChatGPT-User\nUser-agent: Claude-User\nUser-agent: Perplexity-User\nDisallow: /")))).toEqual({ verdict: "partial", first: "robots_blocks_bot" });
  });
  it("a ban for Google News takes no page out of the search; one for both search engines does", () => {
    const asks = (...names: string[]) => clean({ routes: [route("/", { head: names.map((name) => `<meta name="${name}" content="noindex">`).join("") }), route("/oferta")] });
    expect(verdict(asks("googlebot-news")).verdict).toBe("works");
    expect(verdict(asks("googlebot"))).toEqual({ verdict: "partial", first: "noindex" });
    expect(verdict(asks("googlebot", "bingbot")).verdict).toBe("gap");
  });
  it("a question in place of robots.txt says nothing about its rules", () => {
    const asked = clean(robots("<title>Just a moment...</title>", { status: 403, challenge: true }));
    expect([stateOf(asked, "robots_unreadable"), stateOf(asked, "robots_blocks_bot"), verdict(asked).verdict]).toEqual(["unknown", "unknown", null]);
  });
  it("pages that all have one title or one canonical address", () => {
    const all = (page: string) => clean({ routes: ["/", "/oferta"].map((address) => route(address, { page: page.replaceAll("PATH", address) })) });
    expect(verdict(all('<title>Firma</title><link rel="canonical" href="PATH">'))).toEqual({ verdict: "partial", first: "title" });
    expect(verdict(all('<title>Firma PATH</title><link rel="canonical" href="/">'))).toEqual({ verdict: "partial", first: "canonical" });
  });
});

describe("[W2.3] [P.2] a refusal in any code", () => {
  const all = (status: number) => BOTS.map(({ token }) => ({ bot: token, got: got(`${HOME}/`, { status }) }));
  it.each([406, 451, 503])("%i for every bot while a browser gets in", (status) => {
    expect(verdict(clean({ bots: all(status) }))).toEqual({ verdict: "gap", first: "bot_refused" });
  });
  it("the other place counts only when a browser gets in there", () => {
    const there = (problem: string | null) => clean({ secondPlace: { seen: "blocked", rawId: "s" }, routes: [route("/", { plain: rendered("/", { problem }) }), route("/oferta")] });
    expect([stateOf(there(null), "bot_refused"), stateOf(there("reader_refused"), "bot_refused")]).toEqual(["wrong", "unknown"]);
  });
  it("one bot of ten, or one place, is not enough for good", () => {
    expect(stateOf(clean({ bots: clean().bots.slice(0, 1) }), "bot_refused")).toBe("unknown");
    expect(stateOf(clean({ secondPlace: null }), "bot_refused")).toBe("unknown");
  });
});

describe("[F7.2] [W2.5] a page that answers with an error", () => {
  const broken = (address: string, status: number) => route(address, { got: got(HOME + address, { status }), facts: null, plain: rendered(address, { problem: "page_broken" }) });
  it("is a finding and takes no verdict from the others", () => {
    const one = clean({ routes: [route("/"), broken("/oferta", 500), route("/cennik")], sitemap: { ...clean().sitemap!, listed: ["/", "/cennik"] } });
    expect(check(one, "page_status")).toMatchObject({ state: "wrong", strength: "strong", routes: ["/oferta"], details: { statuses: ["500"] } });
    expect(["title", "noindex", "page_empty", "content_needs_js", "sitemap_route_missing"].map((code) => stateOf(one, code as AuditCode))).toEqual(Array(5).fill("good"));
    expect(verdict(one)).toEqual({ verdict: "partial", first: "page_status" });
    expect(verdict(clean({ routes: [broken("/", 404), route("/oferta")] }))).toEqual({ verdict: "gap", first: "page_status" });
  });
  it("one that refuses us is not known", () => {
    expect(stateOf(clean({ routes: [route("/"), route("/oferta", { got: got(`${HOME}/oferta`, { status: 403 }), facts: null })] }), "page_status")).toBe("unknown");
  });
});

describe("[W2.2] a notice about cookies is no lost content", () => {
  const notice = (more: Partial<Rendered>) => ({ plain: rendered("Firma"), js: rendered("Firma", { headings: ["Naprawa", "Szanujemy Twoją prywatność"], words: 260, ...more }) });
  it("also when all the titles are the same", () => {
    const found = clean({ routes: [route("/", notice({})), route("/oferta", notice({}))] });
    expect(["content_needs_js", "same_everywhere", "fewer_words"].map((code) => stateOf(found, code as AuditCode))).toEqual(["good", "good", "maybe"]);
  });
  it("and hides no other heading that is gone", () => {
    expect(check(clean({ routes: [route("/", { ...notice({ headings: ["Naprawa", "Ciasteczka", "Cennik"] }), plain: rendered("/") }), route("/oferta")] }), "content_needs_js")).toMatchObject({ state: "wrong", details: { headings: ["Cennik"] } });
  });
  it("amounts nobody read are not in order", () => {
    const unread = { plain: rendered("x", { amounts: null }) };
    expect(stateOf(clean({ routes: [route("/", unread), route("/oferta", unread)] }), "content_needs_js")).toBe("unknown");
  });
});

describe("[W2.5] what was not read is not missing", () => {
  const map = (more: Partial<NonNullable<Material["sitemap"]>>, more2: Partial<Got> = {}) => stateOf(clean({ sitemap: { ...clean().sitemap!, total: 0, listed: [], ...more, got: got(`${HOME}/sitemap.xml`, more2) } }), "sitemap_missing");
  it("a sitemap that fails, asks a question or names files that did not open", () => {
    expect([map({ partly: true }), map({}, { status: 503 }), map({}, { status: 403 }), map({}, { challenge: true })]).toEqual(Array(4).fill("unknown"));
    expect([map({}), map({ partly: true }, { status: 404 })]).toEqual(["wrong", "wrong"]);
    // robots.txt names one on another host, which is not read.
    expect(stateOf(clean({ ...robots("Sitemap: https://cdn.example/sitemap.xml"), sitemap: { ...clean().sitemap!, total: 0, got: got(`${HOME}/sitemap.xml`, { status: 404 }) } }), "sitemap_missing")).toBe("unknown");
  });
  it("structured data: in the HTML, perhaps by a script, or not known", () => {
    const bare = html("/").replace(/<script.*?<\/script>/, "");
    const states = (page: string) => (["wordpress", "nextjs", null] as const).map((platform) => stateOf(clean({ platform, routes: [route("/", { page })] }), "data_by_script"));
    expect(states(html("/"))).toEqual(Array(3).fill("good"));
    expect(states(bare)).toEqual(Array(3).fill("unknown"));
    expect(states(bare.replace("</head>", '<script src="https://www.googletagmanager.com/gtm.js?id=x"></script></head>'))).toEqual(Array(3).fill("maybe"));
  });
  it("an address that fails or refuses is neither a soft 404 nor a website without HTTPS", () => {
    expect(stateOf(clean({ missing: got(`${HOME}/brak`, { status: 503 }) }), "soft_404")).toBe("unknown");
    expect(stateOf(clean({ http: got("http://firm.example/", { status: 403 }) }), "no_https")).toBe("unknown");
    expect(stateOf(clean({ http: null }), "redirect_chain")).toBe("unknown");
  });
  it("files a page needs, when a page was not read", () => {
    expect(stateOf(clean({ routes: [route("/"), route("/oferta", { got: got(`${HOME}/oferta`, { status: null, problem: "website_too_slow" }), facts: null })] }), "resources_blocked")).toBe("unknown");
  });
});

it("[P.2] the switch that hides a WordPress website cannot be told from one page or a part of them", () => {
  const off = route("/", { head: '<meta name="robots" content="noindex">' });
  const lost = route("/oferta", { got: got(`${HOME}/oferta`, { status: null, problem: "website_too_slow" }), facts: null });
  expect([[off], [off, lost], [route("/"), lost]].map((routes) => stateOf(clean({ platform: "wordpress", routes }), "wp_noindex_everywhere"))).toEqual(["unknown", "unknown", "good"]);
});

it("[P.2] [F7.2] languages are what the pages say, and one place that links them is enough", () => {
  const en = (more: Parameters<typeof route>[1] = {}) => route("/en/offer", { page: html("/en/offer", more.head).replace('"pl"', '"en"'), ...more });
  const two = (more: Partial<Material> = {}, page = en()) => stateOf(clean({ routes: [route("/oferta"), page], ...more }), "hreflang_missing");
  expect(two()).toBe("wrong");
  expect(two({ sitemap: { ...clean().sitemap!, hreflang: true } })).toBe("good");
  // A page that does not say its language leaves the question open.
  expect(stateOf(clean({ routes: [route("/", { page: "<title>x</title>" })] }), "hreflang_missing")).toBe("unknown");
  expect(stateOf(clean({ routes: [route("/it/uslugi"), route("/ai/uslugi")] }), "hreflang_missing")).toBeUndefined();
});

it("[P.3] an address of a test host in any field of the data or in the sitemap", () => {
  const next = (more: Partial<Material>) => check(clean({ platform: "nextjs", ...more }), "next_internal_host");
  const data = (said: object) => next({ routes: [route("/", { body: `<script type="application/ld+json">${JSON.stringify({ "@type": "Organization", name: "A", ...said })}</script>` })] });
  expect(data({ "@id": "http://localhost:3000/#org" })).toMatchObject({ state: "wrong", routes: ["/"], details: { files: ["http://localhost:3000/#org"] } });
  expect(data({ logo: ["https://firma-git-main.vercel.app/logo.png"] })?.state).toBe("wrong");
  expect(data({ sameAs: ["https://klient.vercel.app/"] })?.state).toBe("good");
  expect(next({ sitemap: { ...clean().sitemap!, inner: ["http://localhost:3000/oferta"] } })).toMatchObject({ state: "wrong", routes: [], rawId: "raw", details: { files: ["http://localhost:3000/oferta"] } });
  expect([isInner("https://firma.vercel.app/", "firma.vercel.app"), isInner("https://firm.example/", "firm.example")]).toEqual([false, false]);
});

it("[Q.2] redirects are shown one after another, and the choice of a language is none of them", () => {
  const moved = (final: string, ...hops: Got["hops"]) => check(clean({ http: got("http", { asked: "http://firm.example/", final, hops }) }), "redirect_chain");
  expect(moved(`${HOME}/`, { address: "http://firm.example/", status: 301 }, { address: "https://www.firm.example/", status: 302 })).toMatchObject({
    state: "wrong", routes: ["http://firm.example/"], details: { hops: ["301: http://firm.example/ → https://www.firm.example/", `302: https://www.firm.example/ → ${HOME}/`] },
  });
  expect(moved(`${HOME}/pl`, { address: "http://firm.example/", status: 301 }, { address: `${HOME}/`, status: 307 })?.state).toBe("good");
  expect(moved(`${HOME}/promocja`, { address: `${HOME}/`, status: 302 })?.state).toBe("wrong");
});

describe("[F5.G] the gate after work on a website", () => {
  const gate = (material: Material, disagreements: number | null = 0) => gateOf(material, checksOf(material), disagreements);
  it("nothing keeps bots out, every page opens, nothing needs JavaScript, and the facts agree", () => {
    expect(gate(clean())).toEqual({ enters: true, opens: true, same: true, agrees: true, passed: true });
    expect(gate(clean(), 2)).toMatchObject({ agrees: false, passed: false });
    expect(gate(clean(), null)).toMatchObject({ agrees: null, passed: null });
    // Fewer words are enough: the difference has to be none.
    expect(gate(clean({ routes: [route("/", { plain: rendered("/", { words: 150 }) }), route("/oferta")] }))).toMatchObject({ same: false, passed: false });
    expect(gate(clean({ routes: [route("/"), route("/oferta", { got: got(`${HOME}/oferta`, { status: 404 }), facts: null })] }))).toMatchObject({ opens: false, passed: false });
  });
  it("[W2.6] a website that keeps bots out does not pass, whatever a browser gets", () => {
    for (const closed of [robots("User-agent: *\nDisallow: /"), { routes: [route("/", { head: '<meta name="robots" content="noindex">' }), route("/oferta")] }, { bots: BOTS.map(({ token }) => ({ bot: token, got: got(`${HOME}/`, { status: 403 }) })) }]) expect(gate(clean(closed))).toMatchObject({ enters: false, passed: false });
  });
  it("[W2.6] nor does one whose logs show real bots refused; a website without logs is not held back", () => {
    const refused = { bot: "ChatGPT-User", requests: 2, refused: 2, opened: 0, isKeptOut: true, last: new Date() };
    expect(gate(clean({ visits: [refused] }))).toMatchObject({ enters: false, passed: false });
    expect(gate(clean({ visits: null }))).toMatchObject({ enters: true });
  });
  it("what was not read is not known", () => {
    expect(gate(clean({ robots: null }))).toMatchObject({ enters: null, passed: null });
    const unread = { plain: rendered("x", { amounts: null }) };
    expect(gate(clean({ routes: [route("/", unread), route("/oferta", unread)] }))).toMatchObject({ same: null, passed: null });
    expect(gate(clean({ routes: [] })).passed).toBeNull();
  });
});

it("[X.4] a website that names endless rules and files takes no time and is not judged", () => {
  const many = Array.from({ length: 8 }, (_, i) => route(i ? `/${i}` : "/", { body: Array.from({ length: 300 }, (_, n) => `<img src="/${i}-${n}-${"a".repeat(450)}">`).join("") }));
  const started = performance.now();
  for (const line of ["Disallow:/b\n", "Disallow:*ab\n"]) {
    const full = clean({ routes: many, ...robots(`User-agent: *\n${line.repeat(500_000 / line.length)}`) });
    expect([stateOf(full, "robots_blocks_bot"), stateOf(full, "resources_blocked")]).toEqual(["unknown", "unknown"]);
    expect(stateOf(clean({ routes: many, ...robots(`User-agent: *\n${line.repeat(1900)}`) }), "resources_blocked")).toBe("unknown");
  }
  // Ten bots read one group, so long addresses are compared once.
  const long = Array.from({ length: 8 }, (_, i) => route(`/${i}${"a".repeat(1900)}`));
  checksOf(clean({ routes: long, ...robots(`User-agent: *\n${"Disallow:*ab\n".repeat(1990)}`) }));
  // Without the limits it is minutes; a busy machine needs some room.
  expect(performance.now() - started).toBeLessThan(15_000);
}, 20_000);
