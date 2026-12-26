import { EMPTY_WORDS } from "@/lib/html";
import { MEASURED_OFFERS } from "./limits";
import type { Check, StageVerdict } from "../checks";
import type { CitationCode, ContentCode, UnderstandingCode } from "../codes";
import { unlessSeen } from "../contradiction";
import type { Content, ContentPage } from "./material";
import { siteChecks } from "./site-checks";

// Starting values. The score uses them too, and nobody else says them.
/** A page meets the card from this share of all its points, in percent. */
const CARD_GOOD = 85;
const CARD_WEAK = 60;
/** Points of Lighthouse for accessibility under which the page needs work. */
const ACCESSIBLE = 95;
const SHOWN = 20;

export type Say<Code extends ContentCode> = (code: Code, state: Check["state"], strength: Check["strength"], more?: Partial<Pick<Check, "details" | "routes" | "rawId">>) => void;
const collect = <Code extends ContentCode>(): [Check<Code>[], Say<Code>] => {
  const found: Check<Code>[] = [];
  return [found, (code, state, strength, more) => void found.push({ code, state, strength, details: {}, routes: [], rawId: null, ...more })];
};
type Read = ContentPage & { reading: NonNullable<ContentPage["reading"]> };
export const readOf = (m: Content) => m.pages.filter((one): one is Read => isRead(one));
/** Every studied page was read: only then can one say that none of them has something. */
export const isAllRead = (m: Content) => m.pages.length > 0 && readOf(m).length === m.pages.length;
const isOffer = ({ kind }: { kind: string }) => kind === "offer" || kind === "pricing";
/** The pages on which the firm sells: those of the offer, or the home page of a website that has no other. */
export const sellingPages = (m: Content) => (m.pages.some(isOffer) ? m.pages.filter(isOffer) : m.pages.filter(({ kind }) => kind === "home"));

/** Two bounds, because a criterion that nobody could judge is neither met nor missed. */
const cardState = ({ card }: Pick<ContentPage, "card">): "good" | "low" | null => (!card ? null : card.card.atLeast >= CARD_GOOD ? "good" : card.card.atMost < CARD_GOOD ? "low" : null);

/** Stage 4. `disagreements`: contradictions the register of facts holds. */
export function understandingChecks(m: Content): Check<UnderstandingCode>[] {
  const [found, say] = collect<UnderstandingCode>();
  const read = readOf(m);
  const selling = sellingPages(m).filter((one): one is Read => isRead(one));
  const all = <T extends Read>(pages: T[], fits: (page: T) => boolean) => pages.filter(fits);
  // "No remarks" is said of every studied page or of none.
  const isAll = isAllRead(m);
  /** One matter over many pages: named where it is, good when every page was read and none has it. */
  const each = (code: UnderstandingCode, strength: Check["strength"], pages: Read[], fits: (page: Read) => string[] | null, bad: "wrong" | "maybe" | "note" = "wrong") => {
    const hits = pages.flatMap((page) => {
      const shown = fits(page);
      return shown ? [{ page, shown }] : [];
    });
    say(code, hits.length ? bad : pages.length && isAll ? "good" : "unknown", strength, { routes: hits.map(({ page }) => page.address), rawId: hits[0]?.page.rawId ?? null, details: hits.some(({ shown }) => shown.length) ? { found: hits.flatMap(({ page, shown }) => shown.map((one) => (hits.length > 1 ? `${page.address}: ${one}` : one))).slice(0, SHOWN) } : {} });
  };

  const cards = sellingPages(m).map((page) => ({ page, state: cardState(page) }));
  const low = cards.filter(({ state }) => state === "low");
  // Low by the model's points alone is a question; low even if the model gave full marks is a finding.
  const isSure = low.some(({ page }) => {
    const own = page.card!.card.criteria.filter((one) => one.points !== null && (!one.proposed || one.corrected));
    const best = own.reduce((sum, one) => sum + one.points!, (page.card!.card.criteria.length - own.length) * 2);
    return Math.floor((best / (page.card!.card.criteria.length * 2)) * 100) < CARD_GOOD;
  });
  say("card_low", low.length ? (isSure ? "wrong" : "maybe") : cards.length && cards.every(({ state }) => state === "good") ? "good" : "unknown", low.some(({ page }) => page.card!.card.atMost < CARD_WEAK) ? "strong" : "medium", { routes: low.map(({ page }) => page.address), rawId: low[0]?.page.rawId ?? null, details: low.length ? { points: low.map(({ page: { address, card } }) => `${address}: ${card!.card.points} / ${card!.card.judged * 2}`) } : {} });

  // What code can see is a fact; what only the model says is a question.
  const lacking = selling.map((page) => ({ page, code: page.reading.elements.filter(({ state }) => state === "missing" || state === "broken").map(({ key }) => key), model: (page.card?.read?.elements ?? []).filter(({ state }) => state === "missing" || state === "broken").map(({ key }) => key) }));
  const [byCode, byModel] = [lacking.filter(({ code }) => code.length), lacking.filter(({ model }) => model.length)];
  const elementsState = byCode.length ? "wrong" : byModel.length ? "maybe" : selling.length && selling.length === sellingPages(m).length && selling.every(({ card }) => card?.read) ? "good" : "unknown";
  say("page_elements", elementsState, "medium", { routes: (byCode.length ? byCode : byModel).map(({ page }) => page.address), rawId: byCode[0]?.page.rawId ?? null, details: { ...(byCode.length && { elements: [...new Set(byCode.flatMap(({ code }) => code))] }), ...(byModel.length && { proposed: [...new Set(byModel.flatMap(({ model }) => model))] }) } });

  each("faq_not_in_html", "medium", read, ({ reading }) => (reading.faqEmpty.length ? reading.faqEmpty : null), "maybe");
  each("page_outline", "medium", read, ({ reading: { h1, skipped, main } }) => {
    const flaws = [...(h1 === 1 ? [] : [`h1: ${h1}`]), ...(skipped ? [skipped] : []), ...(main === 1 ? [] : [`main: ${main}`])];
    return flaws.length ? flaws : null;
  });
  each("not_links", "medium", read, ({ reading: { notLinks } }) => (notLinks.count ? notLinks.examples : null));
  each("no_names", "medium", read, ({ reading: { nameless, unlabelled } }) => (nameless.count + unlabelled.count ? [...nameless.examples, ...unlabelled.examples] : null));
  each("image_alt", "medium", read, ({ reading: { images } }) => (images.withoutAlt.count ? images.withoutAlt.examples : null));
  const contact = all(read, ({ reading }) => reading.elements.some(({ key, state }) => key === "contact" && state === "present"));
  say("contact_by_script", contact.length ? "good" : read.length ? "maybe" : "unknown", "medium");

  const lights = m.pages.filter(({ lighthouse }) => lighthouse?.accessibility !== null && lighthouse?.accessibility !== undefined);
  const barred = lights.filter(({ lighthouse }) => lighthouse!.accessibility! < ACCESSIBLE);
  const failed = [...new Set(lights.flatMap(({ lighthouse }) => lighthouse!.values.flatMap((one) => one.failed.map(({ title }) => title))))];
  const isCritical = lights.some(({ lighthouse }) => lighthouse!.values.some((one) => one.failed.some(({ id }) => CRITICAL.test(id))));
  // Lighthouse is paid for the first offers only; the screen says so of the rest.
  const chosen = sellingPages(m).slice(0, MEASURED_OFFERS);
  const isMeasured = chosen.length > 0 && chosen.every(({ lighthouse }) => lighthouse?.accessibility != null);
  say("accessibility", barred.length || isCritical ? "wrong" : isMeasured ? "good" : "unknown", isCritical ? "strong" : "medium", { routes: (barred.length ? barred : lights.filter(({ lighthouse }) => lighthouse!.values.some((one) => one.failed.length))).map(({ address }) => address), rawId: (barred[0] ?? lights[0])?.lighthouse!.rawId ?? null, details: failed.length ? { found: failed.slice(0, SHOWN) } : {} });

  dataChecks(m, read, say, each);
  priceChecks(m, read, say);
  siteChecks(m, read, say, each);
  return found.map((check) => unlessSeen(check, m.seen));
}
/** Audits without which a person with a screen reader or weak sight cannot use the page. */
const CRITICAL = /^(?:button-name|link-name|label|select-name|input-button-name|color-contrast|image-alt|html-has-lang)$/;

export type Each = (code: UnderstandingCode, strength: Check["strength"], pages: Read[], fits: (page: Read) => string[] | null, bad?: "wrong" | "maybe" | "note") => void;
export type ReadPage = Read;

function dataChecks(m: Content, read: Read[], say: Say<UnderstandingCode>, each: Each) {
  const home = read.find(({ kind }) => kind === "home");
  const wanting = [home, ...read.filter(isOffer)].flatMap((one) => one ?? []);
  const bare = wanting.filter(({ reading: { data } }) => !data.blocks);
  // A tag manager writes the data with a script, which this reading does not run.
  const isSure = bare.some(({ tagManager }) => !tagManager);
  say("data_none", bare.length ? (isSure ? "wrong" : "maybe") : wanting.length && isAllRead(m) ? "good" : "unknown", "medium", { routes: bare.map(({ address }) => address), rawId: bare[0]?.rawId ?? null });
  each("data_broken", "medium", read, ({ reading: { data } }) => (data.broken ? [] : null));
  if (!home) say("data_entity", "unknown", "medium");
  else if (!home.reading.data.blocks) say("data_entity", "note", "medium");
  else {
    const { entity } = home.reading.data;
    say("data_entity", entity?.id ? "good" : "wrong", "medium", { routes: entity?.id ? [] : [home.address], rawId: home.rawId, details: entity ? { type: entity.type } : {} });
  }
  each("data_position", "cheap", read, ({ reading: { data } }) => (data.positions ? [] : null));
  each("data_faq_unseen", "medium", read, ({ reading }) => (reading.faqUnseen.length ? reading.faqUnseen : null));
  each("rating_unseen", "strong", read, ({ reading: { ratingUnseen, data } }) => (ratingUnseen ? [`${data.rating!.value ?? "?"} (${data.rating!.count ?? "?"})`] : null));
  const lacks = [
    ...(home?.reading.data.blocks && !home.reading.data.website ? ["WebSite"] : []),
    ...(read.some(({ kind, reading: { data } }) => kind !== "home" && data.blocks && !data.breadcrumbs) ? ["BreadcrumbList"] : []),
    ...(read.some(({ reading: { data } }) => data.blocks && !data.language) ? ["inLanguage"] : []),
    ...(home?.reading.data.entity && !home.reading.data.area ? ["areaServed"] : []),
    ...(read.some(({ reading: { data } }) => data.article && !data.article.author) ? ["author"] : []),
    ...(read.some(({ reading: { data } }) => data.article && !data.article.date) ? ["dateModified"] : []),
  ];
  say("data_more", lacks.length ? "note" : isAllRead(m) && read.some(({ reading }) => reading.data.blocks) ? "good" : "unknown", "cheap", { details: lacks.length ? { found: lacks } : {}, rawId: home?.rawId ?? null });
}

function priceChecks(m: Content, read: Read[], say: Say<UnderstandingCode>) {
  const offers = read.flatMap((at) => at.reading.offers.map((offer) => ({ at, ...offer })));
  const pairs = (list: typeof offers) => list.map(({ at, name, said, page }) => `${at.address}: ${name ? `${name}: ` : ""}${said} / ${page ? page.said : "–"}`).slice(0, SHOWN);
  const of = (...states: string[]) => offers.filter(({ state }) => states.includes(state));
  const [differs, unsure, absent] = [of("differs"), of("maybe"), of("absent")];
  const shown = differs.length ? differs : unsure;
  // A price of the data without a currency was not held against anything.
  const unheld = read.some(({ reading }) => reading.data.unclear > 0) || of("open", "absent").length > 0;
  const isAll = isAllRead(m);
  say("price_in_data", differs.length ? "wrong" : unsure.length ? "maybe" : unheld || !isAll ? "unknown" : of("agree").length ? "good" : "note", "strong", { routes: [...new Set(shown.map(({ at }) => at.address))], rawId: differs[0]?.at.rawId ?? null, details: shown.length ? { prices: pairs(shown), services: shown.map(({ name }) => name ?? "").slice(0, SHOWN), at: shown.map(({ at }) => at.address).slice(0, SHOWN), sentences: shown.flatMap(({ page }) => page?.sentence ?? []).slice(0, SHOWN) } : {} });
  say("price_only_in_data", absent.length ? "maybe" : isAll ? "good" : "unknown", "medium", { routes: [...new Set(absent.map(({ at }) => at.address))], details: absent.length ? { prices: pairs(absent) } : {} });

  const files = (m.files?.files ?? []).filter(({ count }) => count);
  const sure = files.filter(({ isOfPage }) => isOfPage);
  const listed = sure.length ? sure : files;
  const lines = listed.flatMap(({ address, missing, says }) => missing.map(({ amount, currency, sentence }) => ({ address, sentence, price: `${address}: ${amount} ${currency} / ${says?.join(", ") || "–"}` }))).slice(0, SHOWN);
  say("price_in_file", sure.length ? "wrong" : files.length ? "maybe" : m.files && !m.files.partly ? (m.files.files.length ? "good" : "note") : "unknown", "medium", { routes: listed.map(({ address }) => address), rawId: sure[0]?.rawId ?? null, details: listed.length ? { prices: lines.map(({ price }) => price), at: lines.map(({ address }) => address), sentences: lines.map(({ sentence }) => sentence) } : {} });

  const { answers } = m;
  const named = (answers?.onSite ?? []).filter(({ named: is }) => is);
  const onSite = named.length ? named : (answers?.onSite ?? []);
  // Nothing wrong among answers that were not all read is not "nothing wrong", and what nobody looked for may be here.
  const isWhole = !!answers && answers.valid > 0 && answers.read === answers.valid && !answers.isUnsought;
  say("answer_from_page", named.length ? "wrong" : onSite.length ? "maybe" : isWhole ? (answers.wrong ? "note" : "good") : "unknown", "strong", { routes: [...new Set(onSite.map(({ page }) => page))], rawId: named[0]?.rawId ?? null, details: onSite.length ? { wrong: onSite.map(({ value, known }) => (known ? `${value} / ${known}` : value)).slice(0, SHOWN), services: onSite.map(({ subject }) => subject ?? "").slice(0, SHOWN), types: onSite.map(({ type }) => type).slice(0, SHOWN), at: onSite.map(({ page }) => page).slice(0, SHOWN), sentences: onSite.map(({ sentence }) => sentence).slice(0, SHOWN) } : answers ? { wrongInAnswers: answers.wrong, searched: answers.searched, answersRead: answers.read } : {} });
  const disagree = answers?.disagreements ?? null;
  say("facts_disagree", disagree === null ? "unknown" : disagree ? "note" : "good", "strong", { details: disagree ? { count: disagree } : {} });
  const documents = m.files?.documents ?? [];
  say("facts_in_file", documents.length ? "maybe" : m.files && isAllRead(m) ? "good" : "unknown", "medium", { routes: [...new Set(documents.map(({ page }) => page))], details: documents.length ? { found: documents.map(({ text, address }) => (text ? `${text}: ${address}` : address)).slice(0, SHOWN) } : {} });
}

/** Stage 4 works with full cards of the offer, data that agree and no critical flaw of accessibility. */
export function understandingVerdict(m: Content, checks: Check<UnderstandingCode>[]): { verdict: StageVerdict; first: UnderstandingCode | null } {
  const stateOf = (code: UnderstandingCode) => checks.find((one) => one.code === code)!;
  const selling = sellingPages(m);
  if (!selling.length || !selling.every(isRead)) return { verdict: null, first: null };
  const isBare = selling.every(({ reading }) => !reading!.data.blocks && reading!.h1 === 0 && !reading!.faq.count);
  if (isBare) return { verdict: "gap", first: "data_none" };
  const strong = checks.find(({ state, strength }) => state === "wrong" && strength === "strong");
  if (strong) return { verdict: "partial", first: strong.code };
  if ((m.answers?.disagreements ?? 0) > 0) return { verdict: "partial", first: "facts_disagree" };
  // A card under the threshold is under it, however sure one can be why.
  const missed = (["card_low", "data_none", "data_broken", "data_entity", "accessibility", "price_in_file"] as const).find((code) => stateOf(code).state === "wrong" || (code === "card_low" && stateOf(code).state === "maybe"));
  if (missed) return { verdict: "partial", first: missed };
  const isKnown = (["card_low", "data_none", "accessibility", "price_in_data", "answer_from_page"] as const).every((code) => ["good", "note"].includes(stateOf(code).state));
  return { verdict: isKnown && m.answers?.disagreements === 0 ? "works" : null, first: null };
}

/** What a page has that assistants can quote, the same for ours and for a competitor's. */
export type Feature = "price" | "faq" | "reviews" | "data" | "table" | "numbers" | "differentiator";
export const FEATURES: Feature[] = ["price", "faq", "reviews", "data", "table", "numbers", "differentiator"];
type Seen = { reading: ContentPage["reading"]; card: ContentPage["card"] };
/** A page without text shows nothing that could be compared: it was not read. */
export const isRead = ({ reading }: Pick<Seen, "reading">) => (reading?.words ?? 0) >= EMPTY_WORDS;
/** Null: it was not judged. */
export function featuresOf({ reading, card }: Seen): Record<Feature, boolean | null> | null {
  if (!reading) return null;
  const points = card?.card.criteria.find(({ key }) => key === "differentiator")?.points ?? null;
  return { price: reading.prices.count > 0 || !!reading.prices.said, faq: reading.faq.count > reading.faqEmpty.length && reading.faq.count > 1, reviews: reading.reviews !== null, data: reading.data.blocks > reading.data.broken, table: reading.tables > 0, numbers: reading.figures > 0, differentiator: points === null ? null : points > 0 };
}

/** The lowest card of the pages that sell, by its two bounds; null when one of them has no card. */
export function lowestCard(m: Content): { atLeast: number; atMost: number } | null {
  const cards = sellingPages(m).map(({ card }) => card?.card);
  return cards.length && cards.every((one) => !!one) ? { atLeast: Math.min(...cards.map(({ atLeast }) => atLeast)), atMost: Math.min(...cards.map(({ atMost }) => atMost)) } : null;
}
/** `holds`: null when a page that may have it was not read. `quote`: the words of the page, found there by code. */
export type OnOffer = { holds: boolean | null; address: string | null; quote: string | null };
/** Whether some page that sells gives a price, and whether one describes the process. The model proposes the second. */
export function offerShows(m: Content): { price: OnOffer; process: OnOffer } {
  const pages = sellingPages(m);
  const first = (quoteOf: (page: ContentPage) => string | null, isKnown: (page: ContentPage) => boolean): OnOffer => {
    const page = pages.find((one) => isRead(one) && quoteOf(one));
    return { holds: page ? true : pages.length && pages.every(isKnown) ? false : null, address: page?.address ?? null, quote: page ? quoteOf(page) : null };
  };
  const processOf = ({ card }: ContentPage) => card?.read?.elements.find(({ key }) => key === "process");
  return {
    price: first((page) => page.reading!.prices.first ?? page.reading!.prices.said, isRead),
    process: first((page) => (processOf(page)?.state === "present" ? processOf(page)!.quote : null), (page) => ["missing", "broken"].includes(processOf(page)?.state ?? "")),
  };
}

/** What of a page can be a fact that the others lack. Data, a table or questions are a form, not a reason. */
const EDGES: Feature[] = ["price", "numbers", "reviews", "differentiator"];

/** Stage 5. */
export function citationChecks(m: Content): Check<CitationCode>[] {
  const [found, say] = collect<CitationCode>();
  const read = readOf(m);
  const selling = sellingPages(m);
  const sold = selling.filter((one): one is Read => isRead(one));
  const isWhole = selling.length > 0 && sold.length === selling.length;
  const without = sold.filter(({ reading }) => !reading.figures);
  say("no_numbers", without.length ? "wrong" : isWhole ? "good" : "unknown", "strong", { routes: without.map(({ address }) => address), rawId: without[0]?.rawId ?? null });

  // Without the home page, an offer and the page about the firm nobody can say that it is nowhere.
  const judged = read.map((page) => ({ page, points: page.card?.card.criteria.find(({ key }) => key === "differentiator")?.points ?? null }));
  const has = judged.filter(({ points }) => points !== null && points > 0);
  const isSearched = ["home", "about"].every((kind) => judged.some(({ page, points }) => page.kind === kind && points !== null)) && judged.some(({ page, points }) => isOffer(page) && points !== null);
  say("no_differentiator", has.length ? "good" : isSearched ? "maybe" : "unknown", "strong", { details: has.length ? { sentences: has.flatMap(({ page }) => page.card!.card.criteria.find(({ key }) => key === "differentiator")!.good ?? []).slice(0, 5) } : {} });

  const answers = m.answers && m.answers.valid > 0 && m.answers.read === m.answers.valid ? m.answers : null;
  const theirs = m.firms.filter(isRead).flatMap((firm) => featuresOf(firm) ?? []);
  const ours = sold.flatMap((page) => featuresOf(page) ?? []);
  const lacks = FEATURES.filter((key) => theirs.filter((one) => one[key]).length > 1 && ours.length > 0 && ours.every((one) => one[key] === false));
  // A differentiator is what the model says of either side.
  const sure = lacks.filter((key) => key !== "differentiator");
  say("behind_cited", !answers || !isWhole || theirs.length < 2 ? "unknown" : sure.length ? "wrong" : lacks.length ? "maybe" : "good", "medium", { routes: lacks.length && answers ? sold.map(({ address }) => address) : [], rawId: sold[0]?.rawId ?? null, details: lacks.length && answers ? { features: lacks } : {} });
  const ahead = EDGES.filter((key) => ours.some((one) => one[key] === true) && theirs.every((one) => one[key] === false));
  // What only the model calls a difference is a question, until a person has said so.
  const isVouched = sold.some(({ card }) => card?.card.criteria.some((one) => one.key === "differentiator" && one.corrected && one.points! > 0));
  const isFact = isVouched || ahead.some((key) => key !== "differentiator");
  say("ahead_of_cited", !answers || !isWhole || theirs.length < 2 ? "unknown" : !ahead.length ? "note" : isFact ? "good" : "maybe", "medium", { rawId: sold[0]?.rawId ?? null, details: answers && ahead.length ? { features: ahead } : {} });
  say("own_cited", !answers ? "unknown" : answers.ownCited ? "good" : "note", "medium", { details: answers ? { cited: answers.ownCited, answersRead: answers.valid } : {} });

  const open = m.topics.filter(({ state }) => state === "no" || state === "partly");
  const checked = m.topics.filter(({ state }) => state).length;
  say("questions_unanswered", !checked ? "unknown" : open.length ? "note" : checked === m.topics.length ? "good" : "unknown", "medium", { rawId: read[0]?.rawId ?? null, details: checked ? { open: open.length, checked, bank: m.topics.length } : {} });
  const isAll = isAllRead(m);
  const loose = read.filter(({ reading }) => reading.unregistered.count);
  say("numbers_unregistered", loose.length ? "note" : isAll ? "good" : "unknown", "cheap", { routes: loose.map(({ address }) => address), rawId: loose[0]?.rawId ?? null, details: loose.length ? { sentences: loose.flatMap(({ reading }) => reading.unregistered.examples).slice(0, SHOWN), count: loose.reduce((sum, { reading }) => sum + reading.unregistered.count, 0) } : {} });
  const spoken = read.filter(({ reading }) => reading.marks);
  const marked = spoken.filter(({ reading }) => reading.marks!.length);
  say("language_marks", marked.length ? "note" : spoken.length && spoken.length === m.pages.length ? "good" : "unknown", "cheap", { routes: marked.map(({ address }) => address), rawId: marked[0]?.rawId ?? null, details: marked.length ? { found: marked.flatMap(({ reading }) => reading.marks!.flatMap(({ examples }) => examples)).slice(0, SHOWN) } : {} });
  const known = read.filter(({ reading }) => reading.praise);
  const praised = known.filter(({ reading }) => reading.praise!.length);
  say("adjectives", praised.length ? "note" : known.length && known.length === m.pages.length ? "good" : "unknown", "cheap", { routes: praised.map(({ address }) => address), rawId: praised[0]?.rawId ?? null, details: praised.length ? { sentences: [...new Set(praised.flatMap(({ reading }) => reading.praise!.map(({ sentence }) => sentence)))].slice(0, SHOWN) } : {} });
  const fast = m.pages.filter(({ lighthouse }) => lighthouse && lighthouse.performance !== null);
  say("speed", fast.length ? "note" : "unknown", "cheap", { rawId: fast[0]?.lighthouse!.rawId ?? null, details: fast.length ? { points: fast.map(({ address, lighthouse }) => `${address}: ${lighthouse!.performance}`), times: Math.min(...fast.map(({ lighthouse }) => lighthouse!.times)) } : {} });
  return found;
}

/** Stage 5 works when the pages hold what the cited competitors do not and are cited themselves. */
export function citationVerdict(m: Content, checks: Check<CitationCode>[]): { verdict: StageVerdict; first: CitationCode | null } {
  const stateOf = (code: CitationCode) => checks.find((one) => one.code === code)!.state;
  const selling = sellingPages(m);
  if (!selling.length || !selling.every(isRead)) return { verdict: null, first: null };
  if (stateOf("no_differentiator") === "unknown") return { verdict: null, first: null };
  if (selling.every(({ reading }) => !reading!.figures) && stateOf("no_differentiator") === "maybe") return { verdict: "gap", first: "no_numbers" };
  const missed = (["no_numbers", "no_differentiator", "behind_cited"] as const).find((code) => ["wrong", "maybe"].includes(stateOf(code)));
  if (missed) return { verdict: "partial", first: missed };
  if (stateOf("own_cited") === "note") return { verdict: "partial", first: "own_cited" };
  // It works with something the cited competitors do not have, not merely with as much as they have.
  if (["note", "maybe"].includes(stateOf("ahead_of_cited"))) return { verdict: "partial", first: "ahead_of_cited" };
  return { verdict: (["own_cited", "behind_cited", "ahead_of_cited"] as const).every((code) => stateOf(code) === "good") ? "works" : null, first: null };
}
