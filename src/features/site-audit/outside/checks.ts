import { leadsToUs, type Match, sameAddress, samePhone } from "@/lib/contacts";
import { isOwn, pageOf } from "@/lib/own-address";
import { stands } from "@/lib/text";
import { OFFER_KINDS } from "@/platform/db/bing-pages";
import type { BusinessType } from "@/platform/db/schema";
import type { Check, StageVerdict } from "../checks";
import { inGoogle, lineOf, nearest, SHOWN_SIGNS, type Sighting, unlessSeen } from "../contradiction";
import type { CandidateCode, IndexCode, OutsideCode } from "../codes";
import { ASKED, denies } from "./absence";
import { isOurs, isSameCity, mainListing, sameName } from "./contacts";
import type { Listed, Listing, Outside, Part, Result, Results } from "./material";
import { pageKind, type ResultKind } from "./page-kind";

// Starting values. The score uses them too, and nobody else says them.
/** Fewer phrases read than this say nothing about a firm. */
export const FEWEST_PHRASES = 8;
/** Of the first ten, so many need a known kind before the phrase says what its results are made of. */
const KNOWN_OF_TEN = 6;
const FEWEST_JUDGED = 4;
/** Fewer other listings than this have no median worth the name. */
const FEWEST_OTHERS = 5;
const SHOWN = 20;

type Say<Code extends OutsideCode> = (code: Code, state: Check["state"], strength: Check["strength"], more?: Partial<Pick<Check, "details" | "routes" | "rawId">>) => void;
const collect = <Code extends OutsideCode>(): [Check<Code>[], Say<Code>] => {
  const found: Check<Code>[] = [];
  return [found, (code, state, strength, more) => void found.push({ code, state, strength, details: {}, routes: [], rawId: null, ...more })];
};
const isOurPage = (m: Outside) => ({ url }: { url: string }) => isOwn(url, m.us.own);
const ownIn = (m: Outside, got: Part<Results>) => got?.facts?.organic?.find(isOurPage(m)) ?? null;

/** Good only when Bing shows today's title for every page that sells, which a person has to say: its API gives no title. */
function bingCurrent({ inBing }: Outside, say: Say<IndexCode>) {
  if (!inBing) return say("bing_current", "access", "strong");
  const old = inBing.filter(({ state }) => state === "old");
  const offers = inBing.filter(({ kind }) => (OFFER_KINDS as readonly (string | null)[]).includes(kind));
  const state = old.length ? "wrong" : offers.length && offers.every((one) => one.state === "current") ? "good" : "unknown";
  const differ = old.length ? old : inBing.filter((one) => one.state === "other");
  say("bing_current", state, "strong", { routes: old.map(({ address }) => address), rawId: old.find(({ reading }) => reading?.rawResponseId)?.reading!.rawResponseId ?? null, details: state === "good" || !differ.length ? {} : { titles: differ.slice(0, SHOWN).map(({ said, today }) => `„${said}” → „${today}”`) } });
}

/**
 * Google holds nothing of the website only when its address was searched and answered, two searches with the firm's name
 * were read whole and do not show it, and no result anywhere is on its host. A search without the name can only show it.
 */
function googleMissing(m: Outside, say: Say<IndexCode>) {
  const searched = [m.site, m.brand, m.brandService];
  const readings = [...searched, ...(m.phrases ?? []).map(({ got }) => got)];
  if (readings.some((got) => ownIn(m, got))) return say("google_missing", "good", "strong");
  const byName = [m.brand, m.brandService];
  const isDenied = !!m.site?.facts?.organic && !m.site.isPartial && byName.every((got) => denies(got, ASKED.name)) && m.brand!.rawId !== m.brandService!.rawId;
  // Under another path than the one that was typed it is still our website in Google.
  const anyPath = m.us.own.map(({ host }) => ({ host, basePath: "" }));
  const isElsewhere = readings.some((got) => got?.facts?.organic?.some(({ url }) => isOwn(url, anyPath)));
  // Another firm with our name may be what Google answers the name with.
  const isShared = !m.site?.facts?.organic?.length && m.strangers.size > 0;
  const state = isDenied && !isElsewhere && !isShared ? "wrong" : "unknown";
  const misread = state === "unknown" && (isElsewhere || !!m.site?.isPartial || byName.some((got) => !!got?.facts && !denies(got, ASKED.name)));
  const tried = [...new Set(searched.flatMap((got) => got?.asked ?? []))];
  say("google_missing", state, "strong", { rawId: m.site?.rawId ?? null, details: { ...(tried.length && { tried }), ...(misread && { misread: 1 }) } });
}

/** Stage 1. */
export function indexChecks(m: Outside): Check<IndexCode>[] {
  const [found, say] = collect<IndexCode>();
  googleMissing(m, say);

  for (const [code, isBy] of [["google_title_old", (by: string) => by === "google"], ["cited_title_old", (by: string) => by !== "google"]] as const) {
    const said = (m.titles?.facts?.said ?? []).filter(({ by }) => isBy(by));
    const old = said.filter(({ state }) => state === "old");
    const compared = said.filter(({ state }) => state !== "unknown").length;
    const state = old.length ? "wrong" : said.some((one) => one.state === "current") ? "good" : compared ? "note" : "unknown";
    say(code, state, "strong", { routes: [...new Set(old.map(({ url }) => url))], rawId: old[0]?.rawId ?? null, details: state === "unknown" || state === "good" ? {} : { titles: old.slice(0, SHOWN).map((one) => `„${one.said}” → „${one.today}”`), gone: [...new Set(old.flatMap(({ gone }) => gone))].slice(0, SHOWN), compared, of: said.length } });
  }

  const cited = m.cited?.facts;
  const visited = new Map(m.visits.map((one) => [pageOf(one.url), one]));
  const named = (cited?.named ?? []).map((one) => ({ ...one, visit: visited.get(pageOf(one.url)) }));
  const gone = named.filter(({ visit }) => visit?.status === 404 || visit?.status === 410);
  say("cited_gone", gone.length ? "wrong" : named.length && !cited!.isCapped && named.every(({ visit }) => visit?.status === 200) ? "good" : "unknown", "strong", { routes: gone.map(({ url }) => url), rawId: gone[0]?.visit!.rawId ?? null, details: gone.length ? { platforms: [...new Set(gone.flatMap(({ by }) => by))], answers: gone.reduce((sum, { answers }) => sum + answers, 0) } : {} });
  // A page that is gone or leads elsewhere does not belong in a sitemap. A studied one is named by the stage about bots.
  const unlisted = (cited?.unlisted ?? []).filter((url) => visited.get(pageOf(url))?.status === 200 && !visited.get(pageOf(url))!.moved);
  const ours = unlisted.filter((url) => !visited.get(pageOf(url))!.isStudied);
  say("cited_unlisted", !cited || cited.partly || !named.length ? "unknown" : ours.length ? "wrong" : unlisted.length ? "note" : "good", "medium", { routes: cited?.partly ? [] : ours.length ? ours : unlisted, rawId: visited.get(pageOf(ours[0] ?? unlisted[0] ?? ""))?.rawId ?? null });

  const count = m.site?.facts?.total ?? null;
  say("index_size", count === null ? "unknown" : "note", "cheap", { rawId: m.site?.rawId, details: count === null ? {} : { inGoogle: count, ...(cited && !cited.partly && { inSitemap: cited.total }) } });
  bingCurrent(m, say);
  const bing = m.bing?.facts;
  // With the word of Bing itself nobody buys the reading of somebody else.
  if (bing || !m.inBing) say("bing_seen", bing ? "note" : "unknown", "cheap", { rawId: m.bing?.rawId, details: bing ? { inBing: Number(bing.organic.some(isOurPage(m))) } : {} });
  return found.map((check) => unlessSeen(check, m.seen));
}

export function indexVerdict(checks: Check<IndexCode>[]): { verdict: StageVerdict; first: IndexCode | null } {
  const stateOf = (code: IndexCode) => checks.find((one) => one.code === code)?.state;
  if (stateOf("google_missing") === "wrong") return { verdict: "gap", first: "google_missing" };
  const old = (["google_title_old", "cited_title_old", "cited_gone", "bing_current"] as const).find((code) => stateOf(code) === "wrong");
  if (old) return { verdict: "partial", first: old };
  // Google holds today's website only when a title of today was seen there. The other engine stays unknown until it is connected.
  if (stateOf("google_missing") !== "good" || stateOf("google_title_old") !== "good") return { verdict: null, first: null };
  if (stateOf("bing_current") === "access") return { verdict: "needs_access", first: "bing_current" };
  const unseen = (["bing_current", "cited_title_old", "cited_gone"] as const).find((code) => stateOf(code) === "unknown");
  return unseen ? { verdict: "partial", first: unseen } : { verdict: "works", first: null };
}

/** Whether a place on the map or in the panel is ours, by what the live results tell of it. */
const isOurPlace = (m: Outside, ids: Set<string>) => ({ host, cid }: Listed) => leadsToUs(host, m.us.own) === true || (!!cid && ids.has(cid));
const idsOf = (listings: Listing[]) => new Set(listings.flatMap(({ id }) => id ?? []));
export const ourListings = (m: Outside): Listing[] => [...new Map([...(m.own?.facts?.listings ?? []), ...(m.named?.facts?.listings ?? [])].filter((one) => isOurs(one, m.us)).map((one, i) => [one.id ?? `${i}`, one])).values()];

export type Place = { phrase: string; /** Null: the phrase was not read. */ got: Results | null; at: Date | null; rawId: string | null; rank: number | null; page: string | null; onMap: boolean | null; isTen: boolean; isHit: boolean; /** The daily reading that shows us better than this one did. */ seen: Sighting | null };
/** Where the firm stands for each phrase that was to be read. */
export function placesOn(m: Outside): Place[] {
  const isPlace = isOurPlace(m, idsOf(ourListings(m)));
  return (m.phrases ?? []).map(({ phrase, got }) => {
    // Without the ordinary results, or with too few of them that do not show us, the reading says nothing about our place.
    const isRead = !!got?.facts?.organic && (!!ownIn(m, got) || !!got.facts.maps?.some(isPlace) || denies(got, ASKED.phrase));
    const read = isRead ? got!.facts! : null;
    const own = ownIn(m, got);
    const onMap = read?.maps ? read.maps.some(isPlace) || (read.maps.some(({ host }) => leadsToUs(host, m.us.own) === null) ? null : false) : null;
    const rank = own?.rank ?? null;
    // The daily reading of those days counts as well: what it shows, the run has only missed.
    const daily = nearest(m.seen, phrase);
    const isTen = (rank !== null && rank <= 10) || onMap === true;
    const isHit = (rank !== null && rank <= 5) || onMap === true;
    const [dailyTen, dailyHit] = [!!daily && (!!daily.inPack || (daily.rank != null && daily.rank <= 10)), !!daily && (!!daily.inPack || (daily.rank != null && daily.rank <= 5))];
    return { phrase, got: read, at: got?.at ?? null, rawId: got?.rawId ?? null, rank, page: own?.url ?? null, onMap, isTen: isTen || dailyTen, isHit: isHit || dailyHit, seen: (!isHit && dailyHit) || (!isTen && dailyTen) ? daily : null };
  });
}

/** Of the chosen phrases: how many were read, show the firm, or may still show it, because they or their map were not read. */
export function phraseCounts(places: Place[]) {
  const count = (fits: (place: Place) => boolean) => places.filter(fits).length;
  return { chosen: places.length, read: count(({ got }) => !!got), ten: count(({ isTen }) => isTen), hit: count(({ isHit }) => isHit), mayHit: count(({ got, isHit, onMap }) => !got || (!isHit && onMap === null)), mayTen: count(({ got, isTen, onMap }) => !got || (!isTen && onMap === null)) };
}

/** Rankings, directories and marketplaces are one thing for a firm: none of them is a page it could put up as its offer. */
const GROUP: Record<ResultKind, ResultKind> = { offer: "offer", pricing: "pricing", article: "article", list: "list", marketplace: "list", reviews: "reviews", forum: "forum", social: "social" };
/** Which kinds of own pages answer a first ten made of such pages. */
const ANSWERS: Partial<Record<ResultKind, string[]>> = { offer: ["home", "offer"], pricing: ["pricing"], article: ["post"], list: ["post"] };
/** Whether a website is one of a competitor, its other domains included. */
export const isRivalHost = ({ us }: Pick<Outside, "us">, at: string) => us.rivals.some(({ host, alsoHosts }) => host === at || alsoHosts.includes(at));
export const kindIn = (m: Outside, one: Result): ResultKind | null => pageKind(one, isRivalHost(m, one.host) ? { type: "competitor", typedBy: "member" } : (m.types.get(one.host) ?? null));
const firstTen = (got: Results) => (got.organic ?? []).filter(({ rank }) => rank <= 10);
/** What most of the first ten are; null when too few are known or no kind leads. */
export function mainKind(m: Outside, got: Results): { kind: ResultKind | null; known: number } {
  const ten = firstTen(got);
  const kinds = ten.flatMap((one) => kindIn(m, one) ?? []).map((kind) => GROUP[kind]);
  const [top] = [...Map.groupBy(kinds, (kind) => kind)].sort(([, a], [, b]) => b.length - a.length);
  return { kind: kinds.length >= KNOWN_OF_TEN && top[1].length > ten.length / 2 ? top[0] : null, known: kinds.length };
}

/** Websites where a firm has a profile or an entry, and where another firm's title with our name is no other firm. */
const AROUND: ResultKind[] = ["social", "reviews", "list", "marketplace", "forum", "article"];
function profilesOf(m: Outside) {
  const read = m.pages.flatMap(({ facts }) => (facts?.profiles ? [facts] : []));
  const [sameAs, linked] = [new Set(read.flatMap(({ profiles }) => profiles!.map(pageOf))), new Set(read.flatMap(({ outside }) => (outside ?? []).map(pageOf)))];
  const seen = [m.brand, m.brandService].flatMap((got) => firstTen(got?.facts ?? ({ organic: [] } as unknown as Results)));
  const profiles = [...new Map(seen.filter((one) => !isOurPage(m)(one) && ["social", "reviews", "list"].includes(kindIn(m, one) ?? "") && m.us.names.some((name) => stands(name, `${one.title ?? ""}\n${one.text ?? ""}`))).map((one) => [pageOf(one.url), one])).values()];
  const isConfirmed = (one: Result) => linked.has(pageOf(one.url)) || sameAs.has(pageOf(one.url)) || [...m.us.own.map(({ host }) => host), ...m.us.phones].some((mark) => stands(mark, `${one.title ?? ""}\n${one.text ?? ""}`));
  return { isRead: read.length > 0 && !!(m.brand?.facts?.organic || m.brandService?.facts?.organic), ours: profiles.filter(isConfirmed), named: profiles.filter((one) => sameAs.has(pageOf(one.url))), unsure: profiles.filter((one) => !isConfirmed(one)) };
}

const median = (sorted: number[]) => (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
/** Reviews of the firm next to the median of other listings of its category in its city; null where it cannot be said. */
export function reviewsOf(m: Outside) {
  const [listing, around] = [mainListing(ourListings(m), m.us), m.category?.facts ?? null];
  const counted = around?.reviews.length ?? 0;
  const middle = (sorted: number[] = []) => (around?.isWhole && sorted.length >= FEWEST_OTHERS ? median(sorted) : null);
  return { listing, around, counted, median: middle(around?.reviews), ratingMedian: middle(around?.ratings) };
}

/** The firm's name, phone and address as its listing, the register of facts and the data in its pages give them. */
function contactsOf(m: Outside, listing: Listing | null) {
  const said = m.pages.flatMap(({ facts, rawId }) => (facts?.entities ?? []).filter(({ name }) => ["same", "spelling"].includes(sameName(name, m.us.names))).map((one) => ({ ...one, rawId })));
  const sources = {
    phone: { inListing: listing?.phone ? [listing.phone] : [], inRegister: m.us.phones, inData: said.flatMap(({ phone }) => phone ?? []) },
    address: { inListing: listing?.street ? [listing.street] : [], inRegister: m.us.addresses, inData: said.flatMap(({ address }) => address ?? []) },
    name: { inListing: listing ? [listing.title] : [], inRegister: m.us.names, inData: [] as string[] },
  };
  const compare = (field: keyof typeof sources, a: string[], b: string[]): Match => {
    const matches = a.flatMap((one) => (field === "name" ? [sameName(one, b)] : b.map((other) => (field === "phone" ? samePhone(one, other) : sameAddress(one, other)))));
    return (["same", "spelling", "differs"] as const).find((match) => matches.includes(match)) ?? "unknown";
  };
  return {
    rawId: said[0]?.rawId ?? null,
    fields: (["phone", "address", "name"] as const).map((field) => {
      const { inListing, inRegister, inData } = sources[field];
      const matches = [compare(field, inListing, inRegister), compare(field, inListing, inData), compare(field, inData, inRegister)];
      return { field, match: (["differs", "spelling", "same"] as const).find((match) => matches.includes(match)) ?? ("unknown" as const), inListing, inRegister: [...new Set(inRegister)], inData: [...new Set(inData)] };
    }),
  };
}

/** Stage 2. */
export function candidateChecks(m: Outside): Check<CandidateCode>[] {
  const [found, say] = collect<CandidateCode>();
  const isLocal = m.businessType === "local_service";
  const places = placesOn(m);
  const read = places.filter(({ got }) => got);
  const { ten: tens, hit: hits, mayHit: unseen } = phraseCounts(places);
  const counts = { chosen: places.length, read: read.length, ten: tens, hit: hits };
  // A list that older rules took as read, without us: what rested on it was a wrong reading.
  const misread = (m.phrases ?? []).some(({ got }, i) => got?.facts?.organic && !places[i].got) && { misread: 1 };
  /** The daily readings that show the firm better than these phrases did: what was held against it was read wrong. */
  const seenBetter = (some: Place[]): Check["details"] => {
    const lines = some.flatMap(({ seen }) => (seen ? lineOf(seen) : [])).slice(0, SHOWN_SIGNS);
    return lines.length ? { contradicted: lines, misread: 1 } : {};
  };
  if (read.length < FEWEST_PHRASES) say("phrases_low", "unknown", "strong", { details: places.length ? { ...counts, ...misread } : {} });
  else {
    const state = hits * 2 >= places.length ? "good" : (hits + unseen) * 2 < places.length ? "wrong" : "unknown";
    say("phrases_low", state, tens ? "medium" : "strong", { details: { ...counts, ...(state === "unknown" && misread), phrases: read.filter(({ isHit }) => !isHit).map(({ phrase }) => phrase), ...seenBetter(places) }, rawId: read.find(({ isHit }) => !isHit)?.rawId ?? null });
  }

  // Where the firm already stands in the first ten, its page is of a kind that Google takes.
  const judged = read.filter(({ rank, seen }) => (rank === null || rank > 10) && !seen).flatMap((one) => {
    const { kind, known } = mainKind(m, one.got!);
    return known >= KNOWN_OF_TEN ? [{ ...one, kind }] : [];
  });
  const kinds = new Set([...m.pages.flatMap(({ kind }) => kind ?? []), ...Object.entries(m.cited?.facts?.kinds ?? {}).flatMap(([kind, many]) => (many ? [kind] : []))]);
  const lacking = judged.filter(({ kind }) => kind && !(ANSWERS[kind] ?? []).some((own) => kinds.has(own)));
  // Those a daily reading shows in the first ten are not judged.
  const dropped = seenBetter(read.filter(({ rank, seen }) => (rank === null || rank > 10) && !!seen));
  if (judged.length < FEWEST_JUDGED) say("page_type_mismatch", "unknown", "strong", { details: { judged: judged.length, ...misread, ...dropped } });
  else {
    const isWrong = lacking.length * 2 >= judged.length;
    // A page nobody could name may be of the kind that is looked for.
    const isSure = !!m.cited?.facts && !m.cited.facts.partly && !kinds.has("other");
    say("page_type_mismatch", !isWrong ? "good" : isSure ? "wrong" : "maybe", "strong", { rawId: lacking[0]?.rawId ?? null, details: { judged: judged.length, ...dropped, ...(isWrong && { phrases: lacking.map(({ phrase }) => phrase), kinds: [...new Set(lacking.map(({ kind }) => kind!))] }) } });
  }

  listingChecks(m, places, isLocal, say);

  // The bare name
  const names = m.brand?.facts?.organic;
  const others = [...new Map(firstTen(m.brand?.facts ?? ({ organic: [] } as unknown as Results)).filter((one) => !isOurPage(m)(one) && !AROUND.includes(kindIn(m, one) ?? "offer") && m.us.names.some((name) => stands(name, one.title ?? ""))).map((one) => [one.host, one])).values()];
  const { isRead, ours, named, unsure } = profilesOf(m);
  const strangers = others.filter(({ host }) => m.strangers.has(host));
  say("name_collision", !names ? "unknown" : strangers.length ? "wrong" : others.length ? "maybe" : denies(m.brand, ASKED.name) ? "good" : "unknown", "medium", { rawId: m.brand?.rawId, details: others.length ? { hosts: (strangers.length ? strangers : others).map(({ host }) => host) } : {} });

  const lost = ours.filter((one) => !named.includes(one));
  const urls = (all: Result[]) => all.map(({ url }) => url);
  // One that was not found is not said to be missing: nobody knows whether it exists.
  say("profiles_unlisted", !isRead || !(ours.length + unsure.length) ? "unknown" : lost.length ? "wrong" : unsure.length ? "maybe" : "good", "medium", { rawId: m.brand?.rawId ?? m.brandService?.rawId, details: isRead && ours.length + unsure.length ? { ...(lost.length && { unlisted: urls(lost) }), ...(unsure.length && { unsure: urls(unsure) }) } : {} });

  // Estimates and other notes
  const { rank } = m;
  say("labs_visibility", rank && !rank.problem ? "note" : "unknown", "cheap", { rawId: rank?.rawId, details: rank?.facts ? (rank.facts.rank ? { first10: rank.facts.rank.first10, phrasesKnown: rank.facts.rank.phrases } : { known: 0, ...(read.length && { ten: tens }) }) : {} });
  const gaps = m.gaps.filter(({ got }) => got.facts);
  const wanted = [...new Map(gaps.flatMap(({ host, got }) => got.facts!.phrases.map((one) => [one.phrase, { ...one, host, rawId: got.rawId }] as const))).values()].filter(({ intent }) => intent !== "navigational").sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  say("phrase_gap", gaps.length ? "note" : "unknown", "medium", { rawId: wanted[0]?.rawId ?? null, details: wanted.length ? { phrases: wanted.slice(0, SHOWN).map(({ phrase, host }) => `${phrase} (${host})`), count: wanted.length } : {} });
  const mentions = m.mentions;
  say("mentions", mentions && !mentions.problem ? "note" : "unknown", "cheap", { rawId: mentions?.rawId, details: mentions?.facts && !mentions.isEmpty ? { mentions: mentions.facts.count, hosts: mentions.facts.hosts.slice(0, 10).map(({ host }) => host), ...(others.length && { mixed: 1 }) } : mentions && !mentions.problem ? { known: 0 } : {} });
  const isInactive = [m.clean, m.summary].some((got) => got?.problem === "module_inactive");
  const clean = m.clean?.facts;
  say("links", isInactive ? "access" : clean ? "note" : "unknown", "medium", { rawId: m.clean?.rawId, details: m.clean?.isEmpty ? { known: 0 } : clean ? { [clean.isWhole ? "domains" : "domainsAtLeast"]: clean.domains } : {} });
  const both = m.places?.facts;
  say("link_places", both ? "note" : isInactive && m.us.rivals.filter(({ host }) => host).length > 1 ? "access" : "unknown", "medium", { rawId: m.places?.rawId, details: both?.places.length ? { hosts: both.places.slice(0, SHOWN).map(({ host }) => host), count: both.places.length } : {} });
  return found.map((check) => unlessSeen(check, m.seen));
}

function listingChecks(m: Outside, places: Place[], isLocal: boolean, say: Say<CandidateCode>) {
  const strength = isLocal ? "strong" : "medium";
  const all = ourListings(m);
  const isAsked = !!m.own?.facts && !!m.named?.facts;
  const live = [m.brand?.facts?.maps, m.brand?.facts?.panel, ...places.map(({ got }) => got?.maps)];
  const isPlace = isOurPlace(m, idsOf(all));
  const isOnMap = live.some((list) => list?.some(isPlace));
  // A listing with our name that nothing says is somebody else's: its website is not known to be another firm's, and it stands
  // in no other city. At our own address it is always a question: a firm may have had another website. How our city is
  // spelled there is known only when some listing of a competitor stands in it.
  const isSpelled = m.firms.some(({ listing: got }) => isSameCity(got?.facts?.listing?.city ?? null, m.us.city));
  const mayLead = (host: string | null) => {
    const kind = host && !m.strangers.has(host) ? kindIn(m, { url: `https://${host}/`, host, title: null, rank: 0 }) : null;
    return !host || (!m.strangers.has(host) && (kind === null || AROUND.includes(kind)));
  };
  const isAtOurs = ({ street }: Listing) => m.us.addresses.some((one) => ["same", "spelling"].includes(sameAddress(one, street)));
  const isNamed = (title: string | null) => ["same", "spelling"].includes(sameName(title, m.us.names));
  const alike = (m.named?.facts?.listings ?? []).filter((one) => !isOurs(one, m.us) && (mayLead(one.host) || isAtOurs(one)) && isNamed(one.title) && (!isSpelled || !one.city || isSameCity(one.city, m.us.city)));
  const alikeLive = live.some((list) => list?.some(({ title, host }) => mayLead(host) && isNamed(title)));
  // A map or a panel that never appears anywhere may just not have been read.
  const isSeenWhole = m.named?.facts?.isWhole && denies(m.brand, ASKED.name) && m.brand!.facts!.maps && m.brand!.facts!.panel && live.some((list) => list?.length) && places.filter(({ got }) => got?.maps).length >= Math.min(FEWEST_PHRASES, places.length) && places.length > 0;
  const rawId = m.named?.rawId ?? null;
  if (all.length) say("listing_missing", "good", strength);
  else if (isOnMap) say("listing_missing", "note", strength, { details: { onMapOnly: 1 }, rawId: m.brand?.rawId });
  else if (!isAsked) say("listing_missing", "unknown", strength);
  else say("listing_missing", isSeenWhole && !alike.length && !alikeLive ? "wrong" : "maybe", strength, { rawId, details: alike.length ? { alike: alike.map(({ title, street, city }) => [title, street, city].filter(Boolean).join(", ")) } : {} });

  const pairs = all.flatMap((one, i) => all.slice(i + 1).map((other) => sameAddress(one.street, other.street)));
  const isSame = pairs.some((match) => match === "same" || match === "spelling");
  const lines = all.map(({ title, street }) => [title, street].filter(Boolean).join(", "));
  say("listing_twice", !all.length ? "unknown" : all.length === 1 ? "good" : isSame ? "wrong" : pairs.includes("unknown") ? "maybe" : "note", "strong", { rawId, details: all.length > 1 ? { listings: lines } : {} });

  const { listing, around, counted, median: middle } = reviewsOf(m);
  const holder = [m.own, m.named].find((got) => got?.facts?.listings.some(({ id }) => id === listing?.id))?.rawId ?? null;
  const missing = listing ? ([["category", listing.category], ["phone", listing.phone], ["website", listing.host], ["hours", listing.hasHours], ["description", listing.hasDescription]] as const).flatMap(([name, value]) => (value ? [] : [name])) : [];
  say("listing_fields", !listing ? "unknown" : missing.length ? "wrong" : "good", "medium", { rawId: holder, details: missing.length ? { missing } : {} });

  const reviews = listing?.reviews ?? null;
  const shown = { ...(reviews !== null && { reviews }), ...(middle !== null && { median: middle }), ...(around && { counted, withoutCount: around.others - counted, radius: around.radius }) };
  say("reviews_below_median", reviews === null || middle === null ? "unknown" : reviews < middle ? "wrong" : "good", strength, { rawId: m.category?.rawId, details: listing ? shown : {} });

  const { fields, rawId: fromPage } = contactsOf(m, listing);
  const about = (match: Match) => fields.filter((one) => one.match === match);
  const seen = (some: typeof fields) => ({ fields: some.map(({ field }) => field), ...Object.fromEntries((["inListing", "inRegister", "inData"] as const).flatMap((where) => (some.some((one) => one[where].length) ? [[where, some.flatMap((one) => one[where])]] : []))) });
  for (const [code, match, weight] of [["contact_differs", "differs", "strong"], ["contact_spelling", "spelling", "cheap"]] as const) {
    const some = about(match);
    say(code, some.length ? "wrong" : fields.some((one) => one.match !== "unknown") ? "good" : "unknown", weight, { rawId: listing ? holder : fromPage, details: some.length ? seen(some) : {} });
  }
}

/** Each place where a firm that is nowhere is missing. All hold: it is nowhere. Null: this one was not read. */
export function nowhereOf(m: Outside, checks: Check<CandidateCode>[]): { code: CandidateCode; holds: boolean | null }[] {
  const places = placesOn(m);
  const listing = checks.find(({ code }) => code === "listing_missing")!.state;
  const byName = ownIn(m, m.brand)?.rank ?? null;
  const daily = nearest(m.seen, m.us.brand);
  const isFirstTen = (byName !== null && byName <= 10) || (daily?.rank != null && daily.rank <= 10);
  const isShown = !!m.seen && inGoogle(m.seen).length > 0;
  return [
    { code: "phrases_low", holds: places.some(({ rank, onMap, isTen }) => rank !== null || onMap || isTen) ? false : places.length && places.every(({ got, onMap }) => got && onMap === false) ? true : null },
    // A database that knows nothing about the website has not said it is nowhere.
    { code: "labs_visibility", holds: isShown ? false : m.ranked?.facts && !m.ranked.isEmpty ? !m.ranked.facts.phrases.length : null },
    ...(m.businessType === "local_service" ? [{ code: "listing_missing" as const, holds: listing === "wrong" ? true : listing === "good" || listing === "note" ? false : null }] : []),
    ...(m.businessType === "personal_brand" ? [{ code: "name_collision" as const, holds: isFirstTen ? false : denies(m.brand, ASKED.name) ? true : null }] : []),
  ];
}

/** By the kind of firm: who sells where people live is chosen from the map, who sells to the whole country from the results. */
export function candidateVerdict(m: Outside, checks: Check<CandidateCode>[]): { verdict: StageVerdict; first: CandidateCode | null } {
  const none = { verdict: null, first: null };
  const stateOf = (code: CandidateCode) => checks.find((one) => one.code === code)!.state;
  const places = placesOn(m);
  const read = places.filter(({ got }) => got);
  const type: BusinessType | null = m.businessType;
  if (!type || read.length < FEWEST_PHRASES) return none;
  const isLocal = type === "local_service";
  const isPersonal = type === "personal_brand";
  if (nowhereOf(m, checks).every(({ holds }) => holds)) return { verdict: "gap", first: isLocal ? "listing_missing" : "phrases_low" };
  if (isLocal && ["unknown", "maybe", "note"].includes(stateOf("listing_missing"))) return none;
  const wrong = [...checks].sort((a, b) => Number(b.strength === "strong") - Number(a.strength === "strong")).find(({ code, state, strength }) => state === "wrong" && (strength === "strong" || code === "phrases_low"));
  if (wrong) return { verdict: "partial", first: wrong.code };
  if (stateOf("phrases_low") !== "good") return none;
  if (isLocal && (stateOf("reviews_below_median") !== "good" || stateOf("listing_twice") === "maybe")) return none;
  if (isPersonal) {
    const { isRead, ours, named } = profilesOf(m);
    if (!isRead || !m.brand?.facts?.organic) return none;
    if (ours.length > named.length) return { verdict: "partial", first: "profiles_unlisted" };
    if (!ours.length) return none;
  }
  return { verdict: "works", first: null };
}
