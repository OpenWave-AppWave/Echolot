import { describe, expect, it } from "vitest";
import { BOTS, checksOf, isNoise, listedIn, type Got, type Material, type Route, verdictOf } from "./checks";
import { type AuditCode, AUDIT_CODES } from "./codes";
import { pageFacts } from "./page-facts";
import type { Rendered } from "./rendering";

const HOME = "https://firm.example";
const got = (address: string, more: Partial<Got> = {}): Got => ({ address, final: address, status: 200, problem: null, challenge: false, headers: { "content-type": "text/html" }, hops: [], rawId: "raw", at: new Date(), ...more });
const rendered = (title: string, more: Partial<Rendered> = {}): Rendered => ({ status: 200, problem: null, title, canonical: null, words: 200, headings: ["Naprawa"], amounts: ["200 pln"], ...more });
const html = (path: string, head = "", body = "") => `<html><head><title>Strona ${path}</title><meta name="description" content="Opis ${path}"><link rel="canonical" href="${path}">${head}</head><body><h1>Naprawa</h1>${"słowo ".repeat(150)}${body}</body></html>`;
const route = (address: string, { head, body, page, ...more }: Partial<Route> & { head?: string; body?: string; page?: string } = {}): Route => {
  const url = HOME + address;
  return { address, url, kind: address === "/" ? "home" : "offer", got: got(url), facts: pageFacts(page ?? html(address, head, body), url), plain: rendered(address), js: rendered(address), renderedRawId: "render", asGptBot: null, asBingbot: null, ...more };
};
const clean = (more: Partial<Material> = {}): Material => ({
  host: "firm.example", platform: null, languages: 1, logsConnected: false, routes: [route("/"), route("/oferta")],
  bots: BOTS.map(({ token }) => ({ bot: token, got: got(`${HOME}/`) })), secondPlace: { seen: "no_block_seen", rawId: "second" },
  robots: { ...got(`${HOME}/robots.txt`), text: `User-agent: *\nAllow: /\nSitemap: ${HOME}/sitemap.xml` },
  sitemap: { got: got(`${HOME}/sitemap.xml`), total: 2, listed: ["/", "/oferta"], noise: [], noisy: 0, partly: false },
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
    const nothing: Material = { host: "firm.example", platform: "wordpress", languages: 2, logsConnected: false, routes: [], bots: [], secondPlace: null, robots: null, sitemap: null, missing: null, http: null, otherHost: null, files: [], markdown: [], copies: null };
    for (const platform of ["wordpress", "nextjs"] as const) expect(new Set(checksOf({ ...nothing, platform }).filter(({ code }) => code !== "real_bot_access").map(({ state }) => state))).toEqual(new Set(["unknown"]));
    expect(new Set([...checksOf(nothing), ...checksOf({ ...nothing, platform: "nextjs" })].map(({ code }) => code))).toEqual(new Set(AUDIT_CODES));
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
  expect(stateOf(clean({ languages: 2 }), "hreflang_missing")).toBe("wrong");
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
    expect(stateOf(wp({ routes: [route("/", { body: data("#a") + data("#b") })] }), "wp_two_firms")).toBe("wrong");
    expect(stateOf(wp({ routes: [route("/", { body: data("#a") + data("#a") })] }), "wp_two_firms")).toBe("good");
    expect(stateOf(wp({ routes: [route("/", { head: '<script src="https://www.googletagmanager.com/gtm.js?id=x"></script>' })] }), "wp_data_by_script")).toBe("maybe");
    expect(check(wp({ sitemap: { ...clean().sitemap!, noise: [`${HOME}/tag/kawa/`, `${HOME}/a.jpg`], noisy: 2 } }), "wp_sitemap_noise")).toMatchObject({ state: "wrong", details: { count: 2 } });
    expect(stateOf(wp({ routes: [route("/", { page: "<title>x</title><h2>Twoja zgoda na ciasteczka</h2><p>Zaakceptuj</p>" })] }), "wp_consent_wall")).toBe("maybe");
    expect(check(wp({ copies: { hosts: ["staging.firm.example"], rawId: "s" } }), "test_copy")).toMatchObject({ state: "wrong", rawId: "s" });
  });
});

describe("[P.3] Next.js", () => {
  const next = (more: Partial<Material>) => clean({ platform: "nextjs", ...more });
  it("metadata outside the head for GPTBot while Bingbot has it inside is a guess", () => {
    const url = `${HOME}/`;
    const inside = { facts: pageFacts(html("/"), url) };
    const late = { facts: pageFacts('<html><head></head><body><title>Strona /</title></body></html>', url), rawId: "gpt" };
    expect(check(next({ routes: [route("/", { asGptBot: late, asBingbot: inside })] }), "next_metadata_in_body")).toMatchObject({ state: "maybe", strength: "medium", rawId: "gpt" });
    expect(stateOf(next({ routes: [route("/", { asGptBot: late, asBingbot: late })] }), "next_metadata_in_body")).toBe("good");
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
