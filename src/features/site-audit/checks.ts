import { accessOf, parseRobots, robotsState } from "@/lib/robots";
import { siteAddress } from "@/lib/site-address";
import type { AuditCode } from "./codes";
import type { Directives, PageFacts } from "./page-facts";
import { compareRendering, isConsent, type Outcome, type Rendered } from "./rendering";
import { type Seen, unlessSeen } from "./contradiction";

/** How a bot reads robots.txt. `visit`: it comes when a person asks, and may pass the file over. */
export const BOTS = [
  { token: "GPTBot", role: "training" }, { token: "OAI-SearchBot", role: "search" }, { token: "ChatGPT-User", role: "visit" },
  { token: "ClaudeBot", role: "training" }, { token: "Claude-SearchBot", role: "search" }, { token: "Claude-User", role: "visit" },
  { token: "PerplexityBot", role: "search" }, { token: "Perplexity-User", role: "visit" }, { token: "bingbot", role: "search" }, { token: "Googlebot", role: "search" },
] as const;
export type Bot = (typeof BOTS)[number]["token"];

/** One request and what came back. `asked`: the whole address. `rawId`: where the answer is kept. */
export type Got = { address: string; asked: string; final: string | null; status: number | null; problem: string | null; challenge: boolean; headers: Record<string, string>; hops: { address: string; status: number }[]; rawId: string | null; at: Date };
export type Route = { address: string; url: string; kind: string | null; got: Got | null; facts: PageFacts | null; plain: Rendered | null; js: Rendered | null; renderedRawId: string | null; asGptBot: { facts: PageFacts; rawId: string | null } | null; asBingbot: { facts: PageFacts } | null };
/** `requests`: those the server answered, `refused` and `opened` among them. `isKeptOut`: its last two were both refused. */
export type Visits = { bot: string; requests: number; refused: number; opened: number; isKeptOut: boolean; last: Date };
export type Material = {
  host: string;
  platform: "nextjs" | "wordpress" | "other" | null;
  /** What each confirmed bot got of the pages, as the logs show it. Null: no log was given. */
  visits: Visits[] | null;
  /** Where the visits behind the stored finding are kept. */
  visitsRawId?: string | null;
  routes: Route[];
  bots: { bot: Bot; got: Got }[];
  /** The home page under the name of GPTBot from the provider's address. */
  secondPlace: { seen: "blocked" | "no_block_seen" | "unknown"; rawId: string | null } | null;
  robots: (Got & { text: string }) | null;
  /** `listed`: the studied pages it names. `noise`: addresses that are no pages for a reader. `partly`: there is more than was read. */
  sitemap: { got: Got; total: number; listed: string[]; noise: string[]; noisy: number; /** Addresses of a developer's computer or of a preview. */ inner: string[]; /** It names the languages of its pages. */ hreflang: boolean; partly: boolean } | null;
  missing: Got | null;
  http: Got | null;
  /** The home page with `www` when the site has none, or without it. */
  otherHost: Got | null;
  files: { path: string; got: Got }[];
  markdown: { address: string; got: Got }[];
  copies: { hosts: string[]; rawId: string | null } | null;
  /** What else is stored about the website: nothing is said to be broken against it. */
  seen?: Seen | null;
};

/** `wrong`: a finding. `maybe`: it fits what was seen, and `confirmedBy` says what would settle it. `access`: only somebody inside can tell. */
export type State = "good" | "wrong" | "maybe" | "access" | "unknown" | "note";
export type Check<Code extends string = AuditCode> = { code: Code; state: State; strength: "strong" | "medium" | "cheap"; details: Record<string, string | number | string[]>; routes: string[]; rawId: string | null };

const MB = 1024 * 1024;
/** Files times rules of robots.txt that are compared. A real website has a hundred of each. */
const MOST_COMPARED = 100_000;
/** More lines than any real robots.txt has: every one of them is tried on every address, so a file with more is not judged. */
const MOST_RULES = 2000;
const isPage = ({ got, facts }: Route): boolean => !!got && !got.problem && !got.challenge && got.status === 200 && !!facts;
const asks = (all: Directives[], wanted: (ask: string) => boolean) => all.filter(({ asks: said }) => said.some(wanted)).map(({ of }) => of);
const same = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

const known = new WeakMap<Material, ReturnType<typeof readRules>>();
/** What robots.txt says, read once for all who ask. */
const rulesOf = (m: Material) => known.get(m) ?? known.set(m, readRules(m)).get(m)!;
/** `state` is null when nobody could read the file. */
function readRules({ robots: file }: Material) {
  // A page that asks "are you human" came in place of the file, and nobody knows what the file says.
  const answered = file && !file.challenge && (file.status !== null || !file.problem) ? robotsState(file.status, file.text) : null;
  const rules = answered === "read" ? parseRobots(file!.text) : { groups: [], sitemaps: [] };
  const size = rules.groups.reduce((sum, group) => sum + 1 + group.rules.length, 0);
  const state = size > MOST_RULES ? null : answered;
  const said = new Map<string, boolean>();
  const blocks = (token: string, url: string) => {
    if (state !== "read") return false;
    // Bots that read the same groups get the same answer.
    const reads = (name: string) => rules.groups.flatMap(({ agents }, i) => (agents.includes(name) ? i : []));
    const own = reads(token.toLowerCase());
    const key = `${own.length ? own : reads("*")} ${url}`;
    return said.get(key) ?? said.set(key, !accessOf(rules, token, new URL(url).pathname + new URL(url).search).allowed).get(key)!;
  };
  return { file, state, rules, size, blocks };
}
/** The studied pages robots.txt closes to each bot; null when its rules are not known. */
export function closedTo(m: Material): (bot: Bot) => string[] | null {
  const { state, blocks } = rulesOf(m);
  return (bot) => (!state || state === "html" ? null : m.routes.filter(({ url }) => state === "stops" || blocks(bot, url)).map(({ address }) => address));
}
/** Turned away with a refusal or with the question whether it is human. */
export const refused = ({ status, challenge }: Got) => challenge || [401, 403, 407, 429, 451].includes(status ?? 0);
/** Amounts come from the text of one page. When it was not read, nobody knows whether they are all there. */
const areAmountsRead = (routes: Route[]) => routes.some(({ plain, js }) => plain?.amounts && js?.amounts);
/** The page itself answers with an error, to a browser as well. */
const isBroken = ({ got }: Route) => !!got && got.status !== null && got.status !== 200 && !refused(got);
const languagesOf = (routes: Route[]) => new Set(routes.flatMap(({ facts }) => facts?.language ?? [])).size;

/** Everything stage 3 asks, answered from what one run stored. What was not read is unknown, never good and never wrong. */
export function checksOf(m: Material): Check[] {
  const found: Check[] = [];
  const say = (code: AuditCode, state: State, strength: Check["strength"], more: Partial<Pick<Check, "details" | "routes" | "rawId">> = {}) => void found.push({ code, state, strength, details: {}, routes: [], rawId: null, ...more });
  const pages = m.routes.filter(isPage);
  // A page that answers with an error has a finding of its own and keeps nobody from judging the others.
  const alive = m.routes.filter((route) => !isBroken(route));
  const allRead = pages.length > 0 && pages.length === alive.length;
  const home = m.routes.find(({ kind }) => kind === "home") ?? null;
  /** A question to every page that was read: wrong names the pages, and nothing read is unknown. */
  const each = (code: AuditCode, strength: Check["strength"], isWrong: (route: Route & { facts: PageFacts; got: Got }) => boolean, more: (wrong: Route[]) => Check["details"] = () => ({}), state: State = "wrong") => {
    const wrong = pages.filter((route) => isWrong(route as Route & { facts: PageFacts; got: Got }));
    if (wrong.length) say(code, state, strength, { routes: wrong.map(({ address }) => address), details: more(wrong), rawId: wrong[0].got!.rawId });
    else say(code, allRead ? "good" : "unknown", strength);
  };

  // robots.txt
  const { file, state, rules, size, blocks } = rulesOf(m);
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

  const broken = m.routes.filter(isBroken);
  say("page_status", broken.length ? "wrong" : allRead ? "good" : "unknown", "strong", { routes: broken.map(({ address }) => address), rawId: broken[0]?.got!.rawId, details: broken.length ? { statuses: [...new Set(broken.map(({ got }) => `${got!.status}`))] } : {} });

  // Who is let in
  const browserIn = !!home && isPage(home);
  // The browser gets the page, so whatever else a bot gets is a refusal: firewalls also answer with 406 or 503.
  const kept = m.bots.filter(({ got }) => refused(got) || (got.status !== null && got.status !== 200));
  // A place where a browser is turned away as well says nothing about the name of the bot.
  const second = home?.plain && !home.plain.problem ? m.secondPlace : null;
  if (!browserIn || !m.bots.length) say("bot_refused", "unknown", "strong");
  else if (kept.length || second?.seen === "blocked") say("bot_refused", "wrong", "strong", { rawId: kept[0]?.got.rawId ?? second?.rawId ?? null, details: { bots: kept.length ? kept.map(({ bot }) => bot) : ["GPTBot"], places: Number(kept.length > 0) + Number(second?.seen === "blocked") } });
  else say("bot_refused", m.bots.length === BOTS.length && m.bots.every(({ got }) => got.status === 200) && second?.seen === "no_block_seen" ? "good" : "unknown", "strong");
  // Who trains models may be kept out on purpose.
  const real = m.visits?.filter(({ bot }) => BOTS.some(({ token, role }) => token === bot && role !== "training"));
  const shut = real?.filter(({ isKeptOut }) => isKeptOut) ?? [];
  const sum = (what: "refused" | "requests") => shut.reduce((all, one) => all + one[what], 0);
  if (shut.length) say("real_bot_access", "wrong", "strong", { rawId: m.visitsRawId, details: { bots: shut.map(({ bot }) => bot), refused: sum("refused"), requests: sum("requests") } });
  else say("real_bot_access", !real ? "access" : real.some(({ opened }) => opened > 0) ? "good" : "note", "strong");
  if (!home?.got || home.got.status === null) say("cloudflare_training", "unknown", "strong");
  else say("cloudflare_training", home.got.headers["cf-ray"] ? "access" : "good", "strong");

  // Whether a page may be shown
  const isOut = (ask: string) => ask === "noindex" || ask === "none";
  const NAMED = ["robots", ...BOTS.map(({ token }) => token.toLowerCase())];
  /** What is asked of everybody or of a bot that matters here; a ban for Google News takes no page out of the search. */
  const asked = ({ facts }: { facts: PageFacts }) => facts.directives.filter(({ of }) => NAMED.includes(of));
  const out = (route: { facts: PageFacts }) => asks(asked(route), isOut);
  each("noindex", "strong", (route) => out(route).length > 0, (wrong) => ({ of: [...new Set(wrong.flatMap((route) => out(route as Route & { facts: PageFacts })))] }));
  each("snippet_blocked", "strong", (route) => asks(asked(route), (ask) => ask === "nosnippet" || ask === "max-snippet:0").length > 0 || (route.facts.words > 0 && route.facts.hiddenWords > route.facts.words / 2));
  if (state !== "read" && state !== "none") say("resources_blocked", "unknown", "medium");
  else {
    const own = URL.parse(home?.got?.final ?? home?.url ?? "")?.host;
    const files = [...new Set(pages.flatMap(({ facts }) => facts!.resources))].filter((url) => new URL(url).host === own);
    const compared = files.slice(0, Math.ceil(MOST_COMPARED / Math.max(size, 1)));
    const closed = compared.filter((url) => blocks("Googlebot", url) || blocks("bingbot", url));
    say("resources_blocked", closed.length ? "wrong" : allRead && compared.length === files.length ? "good" : "unknown", "medium", { rawId: file!.rawId, details: closed.length ? { files: closed.slice(0, 5), count: closed.length } : {} });
  }

  // What stays without JavaScript
  const outcomes = alive.map((route) => ({ route, outcome: compareRendering(route.plain, route.js, alive.filter((one) => one !== route).map(({ plain }) => plain)) }));
  const ending = (...states: Outcome["state"][]) => outcomes.filter(({ outcome }) => states.includes(outcome.state));
  const allCompared = outcomes.length > 0 && ending("unknown").length === 0;
  const lost = (code: AuditCode, states: Outcome["state"][], as: State = "wrong", strength: Check["strength"] = "strong", isRead = true) => {
    const these = ending(...states);
    say(code, these.length ? as : allCompared && isRead ? "good" : "unknown", strength, {
      routes: these.map(({ route }) => route.address), rawId: these[0]?.route.renderedRawId ?? null,
      details: these.length ? { headings: [...new Set(these.flatMap(({ outcome }) => outcome.headings))].slice(0, 10), amounts: [...new Set(these.flatMap(({ outcome }) => outcome.amounts))].slice(0, 10), ...(these.length === 1 && { words: these[0].outcome.words![0], all: these[0].outcome.words![1] }) } : {},
    });
  };
  lost("content_needs_js", ["missing"], "wrong", "strong", areAmountsRead(alive));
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
  // Not there: the server says so, or the whole file was read and names nothing. An error or a question is no answer.
  const has = sitemap?.got.status === 200 && sitemap.total > 0;
  // One on another host is not read, so nobody knows what it holds.
  const isElsewhere = rules.sitemaps.length > 0 && rules.sitemaps.every((url) => siteAddress(url)?.host !== m.host);
  const isAbsent = !!sitemap && !isElsewhere && !refused(sitemap.got) && (sitemap.got.status === 200 ? !sitemap.partly : sitemap.got.status !== null && sitemap.got.status < 500);
  if (!sitemap || (!has && !isAbsent)) for (const code of ["sitemap_missing", "sitemap_unlisted", "sitemap_route_missing"] as const) say(code, "unknown", "medium");
  else {
    const { rawId } = sitemap.got;
    say("sitemap_missing", has ? "good" : "wrong", "medium", { rawId });
    if (!has) for (const code of ["sitemap_unlisted", "sitemap_route_missing"] as const) say(code, "unknown", "medium");
    else {
      say("sitemap_unlisted", state === "read" && rules.sitemaps.length ? "good" : state === "read" || state === "none" ? "wrong" : "unknown", "medium", { rawId: file?.rawId ?? rawId });
      const absent = alive.filter(({ address }) => !sitemap.listed.includes(address));
      // Only a part of it was read, so what it lacks is not known.
      say("sitemap_route_missing", !absent.length ? "good" : sitemap.partly ? "unknown" : "wrong", "medium", { rawId, routes: sitemap.partly ? [] : absent.map(({ address }) => address) });
    }
  }
  // Said in the code, in a header or in the sitemap: one place is enough.
  if (languagesOf(m.routes) > 1) each("hreflang_missing", "medium", ({ facts, got }) => !sitemap?.hreflang && facts.counts.hreflang === 0 && !/hreflang/i.test(got.headers.link ?? ""));
  else if (!allRead || pages.some(({ facts }) => !facts!.language)) say("hreflang_missing", "unknown", "medium");

  // What a script adds later was not looked at, so a page without the data in its HTML is not known to lack them.
  const tagged = pages.filter(({ facts }) => facts!.tagManager && !facts!.types.length);
  say("data_by_script", tagged.length ? "maybe" : allRead && pages.every(({ facts }) => facts!.types.length) ? "good" : "unknown", "medium", { routes: tagged.map(({ address }) => address), rawId: tagged[0]?.got!.rawId });

  // Addresses
  const settled = (got: Got | null): got is Got => !!got && got.status !== null;
  say("soft_404", settled(m.missing) && !refused(m.missing) && m.missing.status! < 500 ? ([404, 410].includes(m.missing.status!) ? "good" : "wrong") : "unknown", "medium", { rawId: m.missing?.rawId, details: { status: m.missing?.status ?? 0 } });
  // A connection refused is an answer: nothing is served there. A slow or broken one says nothing.
  const isShut = m.http?.problem === "connection_refused" && !!home?.got?.final?.startsWith("https:");
  say("no_https", isShut ? "good" : settled(m.http) && m.http.final && (m.http.final.startsWith("https:") || !refused(m.http)) ? (m.http.final.startsWith("https:") ? "good" : "wrong") : "unknown", "strong", { rawId: m.http?.rawId });
  const asking = [m.http, ...m.routes.map(({ got }) => got)];
  const moved = asking.filter(settled);
  /** From the bare domain to a language of the visitor: it depends on who asks, so it is temporary on purpose. */
  const isChoice = ({ address, status }: Got["hops"][number], next: string | null) => [302, 303, 307].includes(status) && URL.parse(address)?.pathname === "/" && /^\/[a-z]{2}(?:-[a-z]{2})?\/?$/i.test(URL.parse(next ?? "")?.pathname ?? "") && URL.parse(address)?.host === URL.parse(next ?? "")?.host;
  const chained = moved.filter(({ hops, final }) => {
    const moves = hops.filter((hop, i) => !isChoice(hop, hops[i + 1]?.address ?? final));
    return moves.length > 1 || moves.some(({ status }) => ![301, 308].includes(status));
  });
  say("redirect_chain", chained.length ? "wrong" : moved.length === asking.length ? "good" : "unknown", "medium", {
    rawId: chained[0]?.rawId ?? null, routes: chained.map((got) => (got === m.http ? got.asked : got.address)),
    details: chained.length ? { hops: [...new Set(chained.flatMap(({ hops, final }) => hops.map(({ address, status }, i) => `${status}: ${address} → ${hops[i + 1]?.address ?? final}`)))].slice(0, 10) } : {},
  });
  const other = m.otherHost;
  // A name that does not exist is no second address.
  if (["host_not_found", "connection_refused", "certificate_invalid", "certificate_expired"].includes(other?.problem ?? "")) say("two_addresses", "good", "medium");
  else say("two_addresses", settled(other) && other.final && home?.got?.final ? (other.status !== 200 || new URL(other.final).host === new URL(home.got.final).host ? "good" : "wrong") : "unknown", "medium", { rawId: other?.rawId });
  each("canonical_differs", "medium", ({ facts, got }) => !!facts.canonical && !same(facts.canonical, got.final!) );
  each("html_size", pages.some(({ facts }) => facts!.bytes > 2 * MB) ? "strong" : "medium", ({ facts }) => facts.bytes > 1.5 * MB, (wrong) => {
    const { bytes, mainAt } = wrong.map(({ facts }) => facts!).reduce((a, b) => (b.bytes > a.bytes ? b : a));
    return { kilobytes: Math.round(bytes / 1024), ...(mainAt !== null && { mainAt: Math.round(mainAt / 1024) }) };
  });

  if (m.platform === "wordpress") {
    const isAll = pages.every((route) => out(route as Route & { facts: PageFacts }).includes("robots"));
    // One page, or a part of them, cannot say "everywhere".
    say("wp_noindex_everywhere", !pages.length || (isAll && !(allRead && pages.length > 1)) ? "unknown" : isAll ? "wrong" : "good", "strong", { rawId: pages[0]?.got!.rawId, routes: [] });
    each("wp_two_firms", "medium", ({ facts }) => new Set(facts.firms.filter(Boolean)).size > 1, () => ({}), "maybe");
    const wrongRoutes = pages.filter((route) => sitemap?.listed.includes(route.address) && (route.got!.hops.length > 0 || out(route as Route & { facts: PageFacts }).length > 0));
    say("wp_sitemap_noise", !sitemap?.total ? "unknown" : sitemap.noisy || wrongRoutes.length ? "wrong" : sitemap.partly ? "unknown" : "good", "medium", { rawId: sitemap?.got.rawId, details: sitemap?.noisy ? { files: sitemap.noise, count: sitemap.noisy } : {}, routes: wrongRoutes.map(({ address }) => address) });
    each("wp_consent_wall", "medium", ({ facts }) => facts.words < 120 && facts.headings.some(isConsent), () => ({}), "maybe");
  }
  if (m.platform === "nextjs") {
    const compared = alive.filter(({ asGptBot }) => asGptBot);
    const keys = ["title", "description", "canonical"] as const;
    const outside = ({ facts }: { facts: PageFacts }) => keys.filter((key) => facts[key] && !facts.head[key]);
    const late = compared.filter(({ asGptBot }) => outside(asGptBot!).length);
    // Bingbot gets it in the head by default: when it does, the setting is the cause.
    const others = late.filter(({ asBingbot }) => asBingbot);
    say("next_metadata_in_body", late.length ? "maybe" : compared.length === alive.length && compared.length ? "good" : "unknown", "medium", { routes: late.map(({ address }) => address), rawId: late[0]?.asGptBot!.rawId ?? null, details: others.length ? { bingbot: Number(others.every(({ asBingbot }) => !outside(asBingbot!).length)) } : {} });
    const named = pages.filter(({ facts }) => facts!.named.some((url) => isInner(url, m.host)));
    const inner = [...new Set([...named.flatMap(({ facts }) => facts!.named.filter((url) => isInner(url, m.host))), ...(sitemap?.inner ?? [])])].slice(0, 5);
    say("next_internal_host", inner.length ? "wrong" : allRead && has && !sitemap.partly ? "good" : "unknown", "strong", { routes: named.map(({ address }) => address), rawId: named[0]?.got!.rawId ?? sitemap?.got.rawId, details: inner.length ? { files: inner } : {} });
  }
  if (m.platform === "nextjs" || m.platform === "wordpress") say("test_copy", !m.copies ? "unknown" : m.copies.hosts.length ? "maybe" : "good", "medium", { rawId: m.copies?.rawId, details: m.copies?.hosts.length ? { files: m.copies.hosts } : {} });

  // Cheap: noted, never a flaw
  const answered = m.files.filter(({ path, got }) => path.startsWith("/llms") && got.status !== null);
  const there = ({ status, headers }: Got) => status === 200 && !/text\/html/i.test(headers["content-type"] ?? "");
  say("llms", answered.length ? "note" : "unknown", "cheap", { details: answered.length ? { files: answered.filter(({ got }) => there(got)).map(({ path }) => path) } : {} });
  say("markdown", m.markdown.some(({ got }) => got.status !== null) ? "note" : "unknown", "cheap", { routes: [...new Set(m.markdown.filter(({ got }) => there(got)).map(({ address }) => address))] });
  return found.map((check) => {
    const held = unlessSeen({ ...check, rawId: check.rawId ?? null }, m.seen);
    // The answer it stands on is of a bot that it still names.
    return held.code === "bot_refused" && held.state === "wrong" ? { ...held, rawId: kept.find(({ bot }) => (held.details.bots as string[]).includes(bot))?.got.rawId ?? held.rawId } : held;
  });
}

/** An address only its developer can open, or a preview of the hosting provider. */
export const isInner = (url: string, host: string) => {
  const name = URL.parse(url)?.hostname ?? "";
  return name !== host && /^(?:localhost|127\.|10\.|192\.168\.|\[)|\.(?:local|internal|vercel\.app|netlify\.app|pages\.dev)$/i.test(name);
};

/**
 * The gate after work on a website, stricter than the verdict: nothing seen keeps bots out, every page opens, nothing of it
 * needs JavaScript, and the website says one thing about each fact. `disagreements`: open ones in the register of facts;
 * null when nobody has read them. Null is "not known".
 */
export function gateOf(m: Material, checks: Check[], disagreements: number | null) {
  const all = (states: (boolean | null)[]) => (states.includes(false) ? false : !states.length || states.includes(null) ? null : true);
  // A refusal seen in the logs shuts it; logs that are not there hold nothing back.
  const enters = all([...(["robots_unreadable", "robots_blocks_bot", "bot_refused", "noindex"] as const).map((code) => {
    const state = checks.find((one) => one.code === code)?.state;
    return state === "wrong" ? false : state === "good" ? true : null;
  }), checks.find((one) => one.code === "real_bot_access")?.state !== "wrong"]);
  const opens = all(m.routes.map((route) => (isPage(route) ? true : route.got && route.got.status !== null ? false : null)));
  const same = all([...m.routes.map((route) => {
    const { state } = compareRendering(route.plain, route.js, m.routes.filter((one) => one !== route).map(({ plain }) => plain));
    return state === "unknown" ? null : state === "same";
  }), areAmountsRead(m.routes) || null]);
  const agrees = disagreements === null ? null : disagreements === 0;
  return { enters, opens, same, agrees, passed: all([enters, opens, same, agrees]) };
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
  const real = checks.find((one) => one.code === "real_bot_access");
  // Our own visit was refused as well: whether the bots get in, only the logs can say.
  if (refused(home.got) && real?.state !== "good" && real?.state !== "wrong") return { verdict: "needs_access", first: "real_bot_access" };
  const onHome = (code: AuditCode) => is(code) && checks.find((one) => one.code === code)!.routes.includes(home.address);
  const closedBy = closedTo(m);
  const turnedAway = checks.find((one) => one.code === "bot_refused");
  const search = BOTS.filter(({ role }) => role === "search").map(({ token }) => token);
  const stopped = (check: Check | undefined) => (check?.state === "wrong" ? (check.details.bots as string[]) : []);
  // A bot banned from another page still reads this one.
  const banned = search.filter((bot) => closedBy(bot)?.includes(home.address));
  const closed = new Set<string>([...banned, ...stopped(turnedAway), ...stopped(real)]);
  const isOutOfSearch = !!home.facts && [["robots"], ["googlebot", "bingbot"]].some((all) => all.every((name) => home.facts!.directives.some(({ of, asks: said }) => of === name && (said.includes("noindex") || said.includes("none")))));
  const gaps: [AuditCode, boolean][] = [
    ["page_status", onHome("page_status")],
    ["robots_unreadable", is("robots_unreadable") && checks.find((one) => one.code === "robots_unreadable")!.strength === "strong"],
    ["robots_blocks_bot", search.every((bot) => closed.has(bot)) && banned.length > 0], [is("bot_refused") ? "bot_refused" : "real_bot_access", search.every((bot) => closed.has(bot))],
    ["noindex", isOutOfSearch && onHome("noindex")], ["page_empty", onHome("page_empty")], ["same_everywhere", is("same_everywhere")],
  ];
  const gap = gaps.find(([, holds]) => holds);
  if (gap) return { verdict: "gap", first: gap[0] };
  const strong = checks.find((one) => one.state === "wrong" && one.strength === "strong");
  if (strong) return { verdict: "partial", first: strong.code };
  // Bots that come when a person asks are to be let in as well.
  if (is("robots_blocks_bot")) return { verdict: "partial", first: "robots_blocks_bot" };
  // Pages that all call themselves the same look like one page.
  const pages = m.routes.filter(isPage);
  const shared = (["title", "canonical"] as const).find((key) => pages.length > 1 && new Set(pages.map(({ facts }) => facts![key])).size === 1 && (key === "title" || pages[0].facts!.canonical));
  if (shared) return { verdict: "partial", first: shared };
  // Nothing wrong was seen, but what decides was not read.
  const deciding: AuditCode[] = ["robots_blocks_bot", "bot_refused", "page_status", "noindex", "page_empty"];
  if (deciding.some((code) => checks.find((one) => one.code === code)?.state === "unknown")) return { verdict: null, first: null };
  return { verdict: "works", first: null };
}
