import { accessOf, parseRobots, robotsState } from "@/lib/robots";
import type { AuditCode } from "./codes";
import type { Directives, PageFacts } from "./page-facts";
import { compareRendering, type Outcome, type Rendered } from "./rendering";

/** How a bot reads robots.txt. `visit`: it comes when a person asks, and may pass the file over. */
export const BOTS = [
  { token: "GPTBot", role: "training" }, { token: "OAI-SearchBot", role: "search" }, { token: "ChatGPT-User", role: "visit" },
  { token: "ClaudeBot", role: "training" }, { token: "Claude-SearchBot", role: "search" }, { token: "Claude-User", role: "visit" },
  { token: "PerplexityBot", role: "search" }, { token: "Perplexity-User", role: "visit" }, { token: "bingbot", role: "search" }, { token: "Googlebot", role: "search" },
] as const;
export type Bot = (typeof BOTS)[number]["token"];

/** One request and what came back. `rawId`: where the answer is kept. */
export type Got = { address: string; final: string | null; status: number | null; problem: string | null; challenge: boolean; headers: Record<string, string>; hops: { address: string; status: number }[]; rawId: string | null; at: Date };
export type Route = { address: string; url: string; kind: string | null; got: Got | null; facts: PageFacts | null; plain: Rendered | null; js: Rendered | null; renderedRawId: string | null; asGptBot: { facts: PageFacts; rawId: string | null } | null; asBingbot: { facts: PageFacts } | null };
export type Material = {
  host: string;
  platform: "nextjs" | "wordpress" | "other" | null;
  languages: number;
  logsConnected: boolean;
  routes: Route[];
  bots: { bot: Bot; got: Got }[];
  /** The home page under the name of GPTBot from the provider's address. */
  secondPlace: { seen: "blocked" | "no_block_seen" | "unknown"; rawId: string | null } | null;
  robots: (Got & { text: string }) | null;
  /** `listed`: the studied pages it names. `noise`: addresses that are no pages for a reader. `partly`: there is more than was read. */
  sitemap: { got: Got; total: number; listed: string[]; noise: string[]; noisy: number; partly: boolean } | null;
  missing: Got | null;
  http: Got | null;
  /** The home page with `www` when the site has none, or without it. */
  otherHost: Got | null;
  files: { path: string; got: Got }[];
  markdown: { address: string; got: Got }[];
  copies: { hosts: string[]; rawId: string | null } | null;
};

/** `wrong`: a finding. `maybe`: it fits what was seen, and `confirmedBy` says what would settle it. `access`: only somebody inside can tell. */
export type State = "good" | "wrong" | "maybe" | "access" | "unknown" | "note";
export type Check = { code: AuditCode; state: State; strength: "strong" | "medium" | "cheap"; details: Record<string, string | number | string[]>; routes: string[]; rawId: string | null };

const MB = 1024 * 1024;
const isPage = ({ got, facts }: Route): boolean => !!got && !got.problem && !got.challenge && got.status === 200 && !!facts;
const asks = (all: Directives[], wanted: (ask: string) => boolean) => all.filter(({ asks: said }) => said.some(wanted)).map(({ of }) => of);
const same = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

/** What robots.txt says; `state` is null when nobody could read it. */
function rulesOf({ robots: file }: Material) {
  const state = file && (file.status !== null || !file.problem) ? robotsState(file.status, file.text) : null;
  const rules = state === "read" ? parseRobots(file!.text) : { groups: [], sitemaps: [] };
  const blocks = (token: string, url: string) => state === "read" && !accessOf(rules, token, new URL(url).pathname + new URL(url).search).allowed;
  return { file, state, rules, blocks };
}
/** The studied pages robots.txt closes to a bot; null when its rules are not known. */
export function closedTo(m: Material, bot: Bot): string[] | null {
  const { state, blocks } = rulesOf(m);
  if (!state || state === "html") return null;
  return m.routes.filter(({ url }) => state === "stops" || blocks(bot, url)).map(({ address }) => address);
}
/** Turned away with a refusal or with the question whether it is human. */
export const refused = ({ status, challenge }: Got) => challenge || [401, 403, 429].includes(status ?? 0);

/** Everything stage 3 asks, answered from what one run stored. What was not read is unknown, never good and never wrong. */
export function checksOf(m: Material): Check[] {
  const found: Check[] = [];
  const say = (code: AuditCode, state: State, strength: Check["strength"], more: Partial<Pick<Check, "details" | "routes" | "rawId">> = {}) => void found.push({ code, state, strength, details: {}, routes: [], rawId: null, ...more });
  const pages = m.routes.filter(isPage);
  const home = m.routes.find(({ kind }) => kind === "home") ?? null;
  /** A question to every page that was read: wrong names the pages, and nothing read is unknown. */
  const each = (code: AuditCode, strength: Check["strength"], isWrong: (route: Route & { facts: PageFacts; got: Got }) => boolean, more: (wrong: Route[]) => Check["details"] = () => ({}), state: State = "wrong") => {
    const wrong = pages.filter((route) => isWrong(route as Route & { facts: PageFacts; got: Got }));
    if (wrong.length) say(code, state, strength, { routes: wrong.map(({ address }) => address), details: more(wrong), rawId: wrong[0].got!.rawId });
    else say(code, pages.length && pages.length === m.routes.length ? "good" : "unknown", strength);
  };

  // robots.txt
  const { file, state, rules, blocks } = rulesOf(m);
  if (!state) say("robots_unreadable", "unknown", "strong");
  else say("robots_unreadable", state === "stops" || state === "html" ? "wrong" : "good", state === "html" ? "medium" : "strong", { rawId: file!.rawId, details: { status: file!.status ?? 0 } });
  if (state !== "read" && state !== "none") say("robots_blocks_bot", "unknown", "strong");
  else {
    const blocked = BOTS.map((bot) => ({ ...bot, routes: m.routes.filter(({ url }) => blocks(bot.token, url)).map(({ address }) => address) })).filter(({ routes }) => routes.length);
    const isHard = blocked.some(({ role }) => role !== "visit");
    say("robots_blocks_bot", blocked.length ? "wrong" : "good", !blocked.length || isHard ? "strong" : "medium", {
      rawId: file!.rawId, routes: [...new Set(blocked.flatMap(({ routes }) => routes))],
      details: blocked.length ? { bots: blocked.map(({ token }) => token), rules: [...new Set(blocked.map(({ token, routes }) => `${token}: ${accessOf(rules, token, new URL(m.routes.find(({ address }) => address === routes[0])!.url).pathname).rule}`))] } : {},
    });
  }
  const isKnown = (state === "read" || state === "none") && !!home;
  say("google_extended", isKnown ? "note" : "unknown", "cheap", { details: isKnown ? { blocked: Number(blocks("Google-Extended", home.url)) } : {} });

  // Who is let in
  const browserIn = !!home && isPage(home);
  const kept = m.bots.filter(({ got }) => refused(got));
  if (!browserIn || !m.bots.length) say("bot_refused", "unknown", "strong");
  else if (kept.length || m.secondPlace?.seen === "blocked") say("bot_refused", "wrong", "strong", { rawId: kept[0]?.got.rawId ?? m.secondPlace?.rawId ?? null, details: { bots: kept.length ? kept.map(({ bot }) => bot) : ["GPTBot"], places: Number(kept.length > 0) + Number(m.secondPlace?.seen === "blocked") } });
  else say("bot_refused", m.bots.every(({ got }) => got.status === 200) ? "good" : "unknown", "strong");
  say("real_bot_access", m.logsConnected ? "note" : "access", "strong");
  if (!home?.got || home.got.status === null) say("cloudflare_training", "unknown", "strong");
  else say("cloudflare_training", home.got.headers["cf-ray"] ? "access" : "good", "strong");

  // Whether a page may be shown
  const isOut = (ask: string) => ask === "noindex" || ask === "none";
  const out = ({ facts }: { facts: PageFacts }) => asks(facts.directives, isOut);
  each("noindex", "strong", (route) => out(route).length > 0, (wrong) => ({ of: [...new Set(wrong.flatMap((route) => out(route as Route & { facts: PageFacts })))] }));
  each("snippet_blocked", "strong", ({ facts }) => asks(facts.directives, (ask) => ask === "nosnippet" || ask === "max-snippet:0").length > 0 || (facts.words > 0 && facts.hiddenWords > facts.words / 2));
  if (state !== "read" && state !== "none") say("resources_blocked", "unknown", "medium");
  else {
    const closed = [...new Set(pages.flatMap(({ facts }) => facts!.resources))].filter((url) => new URL(url).host === new URL(home?.got?.final ?? m.routes[0].url).host && (blocks("Googlebot", url) || blocks("bingbot", url)));
    say("resources_blocked", closed.length ? "wrong" : pages.length ? "good" : "unknown", "medium", { rawId: file!.rawId, details: closed.length ? { files: closed.slice(0, 5), count: closed.length } : {} });
  }

  // What stays without JavaScript
  const outcomes = m.routes.map((route) => ({ route, outcome: compareRendering(route.plain, route.js, m.routes.filter((one) => one !== route).map(({ plain }) => plain)) }));
  const ending = (...states: Outcome["state"][]) => outcomes.filter(({ outcome }) => states.includes(outcome.state));
  const allCompared = outcomes.length > 0 && ending("unknown").length === 0;
  const lost = (code: AuditCode, states: Outcome["state"][], as: State = "wrong", strength: Check["strength"] = "strong") => {
    const these = ending(...states);
    say(code, these.length ? as : allCompared ? "good" : "unknown", strength, {
      routes: these.map(({ route }) => route.address), rawId: these[0]?.route.renderedRawId ?? null,
      details: these.length ? { headings: [...new Set(these.flatMap(({ outcome }) => outcome.headings))].slice(0, 10), amounts: [...new Set(these.flatMap(({ outcome }) => outcome.amounts))].slice(0, 10), ...(these.length === 1 && { words: these[0].outcome.words![0], all: these[0].outcome.words![1] }) } : {},
    });
  };
  lost("content_needs_js", ["missing"]);
  lost("page_empty", ["empty"]);
  lost("same_everywhere", ["same_everywhere"]);
  lost("fewer_words", ["fewer_words"], "maybe", "medium");

  // Title, description, address
  const repeats = (key: "title" | "description" | "canonical") => {
    const times = Map.groupBy(pages, ({ facts }) => facts![key]);
    return ({ facts }: { facts: PageFacts }) => !facts[key] || times.get(facts[key])!.length > 1;
  };
  for (const key of ["title", "description", "canonical"] as const) each(key, "medium", repeats(key));
  const { sitemap } = m;
  if (!sitemap || sitemap.got.status === null) for (const code of ["sitemap_missing", "sitemap_unlisted", "sitemap_route_missing"] as const) say(code, "unknown", "medium");
  else {
    const has = sitemap.got.status === 200 && sitemap.total > 0;
    const { rawId } = sitemap.got;
    say("sitemap_missing", has ? "good" : "wrong", "medium", { rawId });
    if (!has) for (const code of ["sitemap_unlisted", "sitemap_route_missing"] as const) say(code, "unknown", "medium");
    else {
      say("sitemap_unlisted", state === "read" && rules.sitemaps.length ? "good" : state === "read" || state === "none" ? "wrong" : "unknown", "medium", { rawId: file?.rawId ?? rawId });
      const absent = m.routes.filter(({ address }) => !sitemap.listed.includes(address));
      // Only a part of it was read, so what it lacks is not known.
      say("sitemap_route_missing", !absent.length ? "good" : sitemap.partly ? "unknown" : "wrong", "medium", { rawId, routes: sitemap.partly ? [] : absent.map(({ address }) => address) });
    }
  }
  if (m.languages > 1) each("hreflang_missing", "medium", ({ facts }) => facts.counts.hreflang === 0);

  // Addresses
  const settled = (got: Got | null): got is Got => !!got && got.status !== null;
  say("soft_404", settled(m.missing) && !refused(m.missing) ? ([404, 410].includes(m.missing.status!) ? "good" : "wrong") : "unknown", "medium", { rawId: m.missing?.rawId, details: { status: m.missing?.status ?? 0 } });
  say("no_https", settled(m.http) && m.http.final ? (m.http.final.startsWith("https:") ? "good" : "wrong") : "unknown", "strong", { rawId: m.http?.rawId });
  const moved = [m.http, ...m.routes.map(({ got }) => got)].filter(settled);
  const chained = moved.filter(({ hops }) => hops.length > 1 || hops.some(({ status }) => ![301, 308].includes(status)));
  say("redirect_chain", chained.length ? "wrong" : moved.length ? "good" : "unknown", "medium", { rawId: chained[0]?.rawId ?? null, routes: chained.map(({ address }) => address) });
  const other = m.otherHost;
  // A name that does not exist is no second address.
  if (other?.problem === "host_not_found") say("two_addresses", "good", "medium");
  else say("two_addresses", settled(other) && other.final && home?.got?.final ? (other.status !== 200 || new URL(other.final).host === new URL(home.got.final).host ? "good" : "wrong") : "unknown", "medium", { rawId: other?.rawId });
  each("canonical_differs", "medium", ({ facts, got }) => !!facts.canonical && !same(facts.canonical, got.final!) );
  each("html_size", pages.some(({ facts }) => facts!.bytes > 2 * MB) ? "strong" : "medium", ({ facts }) => facts.bytes > 1.5 * MB, (wrong) => ({ kilobytes: Math.round(Math.max(...wrong.map(({ facts }) => facts!.bytes)) / 1024) }));

  if (m.platform === "wordpress") {
    say("wp_noindex_everywhere", pages.length === 0 ? "unknown" : pages.length > 1 && pages.every((route) => out(route as Route & { facts: PageFacts }).includes("robots")) ? "wrong" : "good", "strong", { rawId: pages[0]?.got!.rawId, routes: [] });
    each("wp_two_firms", "medium", ({ facts }) => new Set(facts.firms.filter(Boolean)).size > 1);
    each("wp_data_by_script", "medium", ({ facts }) => facts.tagManager && !facts.types.length, () => ({}), "maybe");
    const wrongRoutes = pages.filter((route) => sitemap?.listed.includes(route.address) && (route.got!.hops.length > 0 || out(route as Route & { facts: PageFacts }).length > 0));
    say("wp_sitemap_noise", !sitemap?.total ? "unknown" : sitemap.noisy || wrongRoutes.length ? "wrong" : sitemap.partly ? "unknown" : "good", "medium", { rawId: sitemap?.got.rawId, details: sitemap?.noisy ? { files: sitemap.noise, count: sitemap.noisy } : {}, routes: wrongRoutes.map(({ address }) => address) });
    each("wp_consent_wall", "medium", ({ facts }) => facts.words < 120 && facts.headings.some((one) => /cookie|ciastecz|zgod[ay]|consent/i.test(one)), () => ({}), "maybe");
  }
  if (m.platform === "nextjs") {
    const compared = m.routes.filter(({ asGptBot, asBingbot }) => asGptBot && asBingbot);
    const keys = ["title", "description", "canonical"] as const;
    const late = compared.filter(({ asGptBot, asBingbot }) => keys.some((key) => asGptBot!.facts[key] && !asGptBot!.facts.head[key] && asBingbot!.facts.head[key]));
    say("next_metadata_in_body", late.length ? "maybe" : compared.length === m.routes.length && compared.length ? "good" : "unknown", "medium", { routes: late.map(({ address }) => address), rawId: late[0]?.asGptBot!.rawId ?? null });
    const inner = (url: string) => /^(?:localhost|127\.|10\.|192\.168\.|\[)|\.(?:local|internal|vercel\.app|netlify\.app|pages\.dev)$/i.test(URL.parse(url)?.hostname ?? "");
    const isInner = (url: string) => inner(url) && URL.parse(url)?.hostname !== m.host;
    each("next_internal_host", "strong", ({ facts }) => facts.named.some(isInner), (wrong) => ({ files: [...new Set(wrong.flatMap(({ facts }) => facts!.named.filter(isInner)))].slice(0, 5) }));
  }
  if (m.platform === "nextjs" || m.platform === "wordpress") say("test_copy", !m.copies ? "unknown" : m.copies.hosts.length ? "wrong" : "good", "medium", { rawId: m.copies?.rawId, details: m.copies?.hosts.length ? { files: m.copies.hosts } : {} });

  // Cheap: noted, never a flaw
  const answered = m.files.filter(({ path, got }) => path.startsWith("/llms") && got.status !== null);
  const there = ({ status, headers }: Got) => status === 200 && !/text\/html/i.test(headers["content-type"] ?? "");
  say("llms", answered.length ? "note" : "unknown", "cheap", { details: answered.length ? { files: answered.filter(({ got }) => there(got)).map(({ path }) => path) } : {} });
  say("markdown", m.markdown.some(({ got }) => got.status !== null) ? "note" : "unknown", "cheap", { routes: [...new Set(m.markdown.filter(({ got }) => there(got)).map(({ address }) => address))] });
  return found.map((check) => ({ ...check, rawId: check.rawId ?? null }));
}

/** `null`: the website could not be reached, so nobody knows. */
export type StageVerdict = "works" | "partial" | "gap" | "needs_access" | null;
/** The address of a studied page in a sitemap, by its own address or its canonical one. */
export const listedIn = (addresses: string[], routes: { address: string; url: string; canonical: string | null }[]) => {
  const there = new Set(addresses.map((one) => one.replace(/\/$/, "")));
  return routes.filter(({ url, canonical }) => [url, canonical].some((one) => one && there.has(one.replace(/\/$/, "")))).map(({ address }) => address);
};
/** Files, labels and pages of attachments, which WordPress puts there by itself. */
export const isNoise = (address: string) => /\/(?:tag|attachment)\/|[?&]attachment_id=|\.(?:jpe?g|png|webp|pdf)$/i.test(address);

export function verdictOf(m: Material, checks: Check[]): { verdict: StageVerdict; first: AuditCode | null } {
  const home = m.routes.find(({ kind }) => kind === "home");
  const is = (code: AuditCode) => checks.find((one) => one.code === code)?.state === "wrong";
  if (!home?.got || (home.got.status === null && !home.got.challenge)) return { verdict: null, first: null };
  // Our own visit was refused as well: whether the bots get in, only the owner can see.
  if (refused(home.got)) return { verdict: "needs_access", first: "real_bot_access" };
  if (home.got.status !== 200) return { verdict: null, first: null };
  const onHome = (code: AuditCode) => is(code) && checks.find((one) => one.code === code)!.routes.includes(home.address);
  const blocked = checks.find((one) => one.code === "robots_blocks_bot");
  const turnedAway = checks.find((one) => one.code === "bot_refused");
  const search = BOTS.filter(({ role }) => role === "search").map(({ token }) => token);
  const stopped = (check: Check | undefined) => (check?.state === "wrong" ? (check.details.bots as string[]) : []);
  const closed = new Set([...(blocked?.routes.includes(home.address) ? stopped(blocked) : []), ...stopped(turnedAway)]);
  const gaps: [AuditCode, boolean][] = [
    ["robots_unreadable", is("robots_unreadable") && checks.find((one) => one.code === "robots_unreadable")!.strength === "strong"],
    ["robots_blocks_bot", search.every((bot) => closed.has(bot)) && is("robots_blocks_bot")], ["bot_refused", search.every((bot) => closed.has(bot))],
    ["noindex", onHome("noindex")], ["page_empty", onHome("page_empty")], ["same_everywhere", is("same_everywhere")],
  ];
  const gap = gaps.find(([, holds]) => holds);
  if (gap) return { verdict: "gap", first: gap[0] };
  const strong = checks.find((one) => one.state === "wrong" && one.strength === "strong");
  if (strong) return { verdict: "partial", first: strong.code };
  // Nothing wrong was seen, but what decides was not read.
  const deciding: AuditCode[] = ["robots_blocks_bot", "bot_refused", "noindex", "page_empty"];
  if (deciding.some((code) => checks.find((one) => one.code === code)?.state === "unknown")) return { verdict: null, first: null };
  return { verdict: "works", first: null };
}
