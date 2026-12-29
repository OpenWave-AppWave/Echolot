import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { and, eq, gt, lt } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../../messages/en.json";
import { QuestionMap } from "@/features/score-report";
import { Google, googleAbout, GoogleFigure, Maps, PagePhrases, PlaceRows, Positions, PositionsBefore, topicPlaces } from "@/features/search";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { finding, followedPhrase, googleSource, page, phrase, positionReading, run, runStep, searchRow, site, siteChange, topic, topicAnswer } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";

const ZONE = "Europe/Warsaw";
const about = { locale: "en", messages: en, timeZone: ZONE } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "traffic") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), notFound: () => { throw new Error("not found"); } }));
// The real one draws into the page of a browser.
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ title, about: says, children }: { title: ReactNode; about: string; children: ReactNode }) => createElement("dialog", null, " | ", title, " | ", says, " | ", children) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** The words of a screen, as somebody reads them on a wide one. */
async function words(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/<span class="[^"]*@xl:hidden">.*?<\/span>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
}
/** The large figure of Google, and the rows of the table that explains the numbers. */
const large = async (siteId: string) => words(await GoogleFigure({ siteId }));
const rows = async (siteId: string) => {
  const parts = await Promise.all((await PlaceRows({ siteId, isLarge: true, hasPrevious: true })).map(words));
  return { google: parts[0], maps: parts[1] };
};
const ago = (days: number) => addDays(dayIn(new Date(), ZONE), -days);
const noon = (days: number) => localInstant(ago(days), "12:00", ZONE);
const shown = (days: number) => new Date(`${ago(days)}T12:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const isOffer = (address: string) => new URL(address).pathname === "/oferta";

/** Two phrases read for 22 days with point zero in between: one left the first ten, one shows two pages in turn. */
async function followed() {
  const addedBy = await newMember();
  // The days below are counted in ZONE, so the site is in it too.
  const { id } = await newSite("kowalski.example", { confirmedAt: new Date(), confirmedBy: addedBy, city: "Kraków", locationCode: 1011367, timeZone: ZONE });
  const [{ id: topicId }] = await db.insert(topic).values({ siteId: id, question: "Ile kosztuje przegląd?", key: "a", subject: "price", source: "phrase", sourceText: "a", scope: "price" }).returning();
  const texts = [{ text: "przegląd ekspresu", topicId }, { text: "naprawa młynka", topicId: null }];
  const phrases = await db.insert(phrase).values(texts.map((one) => ({ ...one, siteId: id, country: "PL", language: "pl", origin: "idea" as const, service: one.topicId && "przegląd" }))).returning();
  const rows = await db.insert(followedPhrase).values(phrases.map((one) => ({ phraseId: one.id, siteId: id, purpose: "offer" as const, city: "Kraków", locationCode: 1011367, core: true, onMaps: false, addedBy, addedAt: noon(300) }))).returning();
  const idOf = (text: string) => rows.find((row) => row.phraseId === phrases.find((one) => one.text === text)!.id)!.id;
  const [left, turns] = [idOf("przegląd ekspresu"), idOf("naprawa młynka")];
  await db.insert(positionReading).values(Array.from({ length: 22 }, (_, days) => [
    { followedId: left, siteId: id, surface: "google" as const, day: ago(days), rank: days < 12 ? 15 : 5, url: "https://kowalski.example/", otherUrls: [], depth: 20 },
    { followedId: turns, siteId: id, surface: "google" as const, day: ago(days), rank: 2, url: `https://kowalski.example/${days === 2 ? "blog" : "oferta"}`, otherUrls: [], depth: 20 },
  ]).flat());
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", createdAt: noon(14) }).returning();
  await db.insert(topicAnswer).values({ runId, topicId, state: "no", missing: "no_fact", model: "example/reader", promptVersion: 1 });
  const pages = ["https://kowalski.example/oferta", "https://kowalski.example/blog"];
  await db.insert(finding).values({ siteId: id, runId, stage: 2, strength: "medium", receiver: "input", code: "pages_compete", evidence: "confirmed", tool: "google_results", measuredAt: new Date(), parameters: { keyword: "naprawa młynka" }, rawResponseId: crypto.randomUUID(), details: { followedId: turns, phrase: "naprawa młynka", topicId: null, pages, how: "returned", days: 14 } });
  return { id, topicId, left, turns };
}

it("[G.3] the first screen counts the phrases beside point zero, and the page Google names the one that left the first ten", async () => {
  const { id } = await followed();
  // Both numbers are of the same phrases, and one that left for good makes it worse.
  const text = await large(id);
  expect(text).toContain("Google top 10 1 of 2 Worse Worse: it was 2 of 2, now 1 of 2 against point zero");
  expect(text).not.toContain("przegląd ekspresu");
  expect(await googleAbout(id)).toMatchObject({ day: ago(0), first: 0, of: 2, paused: null, worse: { then: { hits: 2, of: 2 }, now: { hits: 1, of: 2 }, reason: en.compared.reasonUnknown } });
  const { google } = await rows(id);
  expect(google).toContain(`Phrases in Google’s first ten ${shown(0)}. Lasting changes: 0 higher, 1 lower. 1 of 2 2 of 2 —`);
  expect(await words(await Positions({ siteId: id }))).toMatch(/przegląd ekspresu offer · Kraków 11–20 Worse Lasting change to a lower range: from 4–10 to 11–20\. 4–10 → 11–20 Out of the first ten since .* naprawa młynka /);
  // Too few days for a place: no zero, and the reason.
  await db.delete(positionReading).where(gt(positionReading.day, ago(20)));
  const early = await large(id);
  expect(early).toContain("top 10 — ");
  expect(early).toContain("read on 2 of the 7 days needed");
  expect(early + (await rows(id)).google).not.toContain("0 of");
  expect((await rows(id)).google).toContain("no data");
  expect(await googleAbout(id)).toMatchObject({ first: null, worse: null });
  const { id: other } = await newSite("example.pl");
  expect((await large(other)).trim()).toBe("");
  expect(await googleAbout(other)).toBeNull();
});

it("[E.8] a fall of a phrase is said when the count stays the same, and on the day of point zero nothing has changed yet", async () => {
  const { id, turns } = await followed();
  // The other phrase came into the first ten for good, so it is 1 of 2 both times.
  await db.update(positionReading).set({ rank: 15 }).where(and(eq(positionReading.followedId, turns), lt(positionReading.day, ago(11))));
  expect(await large(id)).toContain("1 of 2 No change");
  expect(await googleAbout(id)).toMatchObject({ worse: null, fell: { up: 1, down: 1 } });
  // Point zero of today: a day is not compared with itself.
  await db.update(run).set({ createdAt: noon(0) }).where(eq(run.siteId, id));
  expect(await large(id)).not.toMatch(/No change|Better|Worse/);
  expect(await googleAbout(id)).toMatchObject({ first: null, worse: null, fell: null });
});

it("[G.2] [G.3] the first screen does not call a reference point zero when a part of it is later, nor hide that readings are off", async () => {
  const { id, turns } = await followed();
  await db.delete(positionReading).where(and(eq(positionReading.followedId, turns), lt(positionReading.day, ago(11))));
  expect(await large(id)).toContain("Worse: it was 2 of 2, now 1 of 2");
  expect(await large(id)).not.toContain("point zero");
  expect(await googleAbout(id)).toMatchObject({ first: 1, of: 2 });
  const mixed = (await rows(id)).google;
  expect(mixed).toContain("Compared with: 2 of 2.");
  expect(mixed).toContain("Phrases compared with their own first readings: 1.");
  expect(mixed).not.toContain("Point zero");
  await db.update(site).set({ autoPausedAt: new Date() }).where(eq(site.id, id));
  const off = `Automatic readings have been off since ${shown(0)}.`;
  expect(await large(id)).toContain("1 of 2");
  expect((await googleAbout(id))?.paused).toBe(off);
  expect((await rows(id)).google).toContain(off);
  // A change for good stands beside it, so what it is compared with stays.
  expect((await rows(id)).google).toContain("Compared with: 2 of 2.");
});

it("[G.3] [G.6] the tab says value and change of each phrase, its sheet the reference and last reading, and what Search Console needs", async () => {
  const { id, left, turns } = await followed();
  const text = await words(await Positions({ siteId: id }));
  // The table: the place, whether it moved and no more.
  expect(text).toMatch(/naprawa młynka offer · Kraków 1–3 .*no lasting change/);
  // Once: what is compared, and in the closed part the days the places rest on.
  expect(text).toContain(`Data from ${shown(0)}, compared with point zero of ${shown(14)}.`);
  expect(text.match(/Readings from/g)).toHaveLength(1);
  expect(text).not.toMatch(/Days with a reading|Last reading|kowalski\.example\/oferta/);
  // The rest is in the sheet of the phrase.
  const sheetOf = async (phrase: string) => {
    const all = await words(await Positions({ siteId: id, phrase }));
    return all.slice(all.indexOf(" | "));
  };
  const lower = await sheetOf(left);
  expect(lower).toMatch(/Point zero: 4–10\. Days with a reading: 7 \([^)]+ – [^)]+\)\./);
  expect(lower).toContain(`11–20 Readings from ${shown(6)} to ${shown(0)} Last reading ${shown(0)}: 11–20`);
  expect(lower).toContain(`(${shown(21)} – ${shown(15)})`);
  // What the line of the table leaves out: the service, the source and that the list is fixed.
  expect(lower).toContain("offer · przegląd · collected with the questions · Kraków · on a phone · point zero list");
  expect(await sheetOf(turns)).toContain("https://kowalski.example/oferta");
  expect(text).toContain("Impressions and clicks for the phrases need Search Console.");
  expect(text).toContain("50% (1 of 2 phrases)");
  // With nothing left to choose, the line beside the waiting button does not ask for a choice.
  expect(text).toContain(en.positions.choose.none);
  expect(text).not.toContain(en.positions.add.why);
  // The filter for phrases that belong to no question, and a service that nobody has.
  expect(await words(await Positions({ siteId: id, topic: "none" }))).not.toContain("przegląd ekspresu");
  expect(await words(await Positions({ siteId: id, service: "nieznana" }))).toContain("przegląd ekspresu");
  // A page that the table does not have is its last one.
  expect(await words(await Positions({ siteId: id, rows: 9 }))).toContain("przegląd ekspresu");

  await db.insert(googleSource).values({ siteId: id, kind: "gsc", dataProperty: "sc-domain:kowalski.example" });
  const row = { siteId: id, scope: "all" as const, impressions: 40, clicks: 7, position: 1 };
  await db.insert(searchRow).values([{ ...row, day: ago(3), grain: "total", keys: [] }, { ...row, day: ago(40), grain: "total", keys: [] }, { ...row, day: ago(4), grain: "query", keys: ["przegląd ekspresu"] }]);
  const figure = await words(await Positions({ siteId: id, figure: "phrase_clicks" }));
  const sheet = figure.slice(figure.indexOf(" | "));
  expect(sheet).toContain(en.metrics.phrase_clicks.what);
  expect(sheet).toMatch(/przegląd ekspresu 7/);
  // A query that Google does not name is no zero.
  expect(sheet).toMatch(/naprawa młynka no data/);
});

it("[G.3] a cell names a missing reading in a few words, and the sheet gives the reason and the box with the map", async () => {
  const { id, left, turns } = await followed();
  await db.update(positionReading).set({ rank: null, url: null, otherUrls: null, depth: null, problem: "partial" }).where(and(eq(positionReading.followedId, turns), eq(positionReading.day, ago(0))));
  await db.update(positionReading).set({ inPack: true }).where(and(eq(positionReading.followedId, left), eq(positionReading.day, ago(0))));
  const table = await words(await Positions({ siteId: id }));
  expect(table).toContain(`No reading on ${shown(0)}`);
  expect(table).not.toContain(`${shown(0)}: no reading,`);
  expect(table).not.toContain(en.positions.inPack);
  expect(await words(await Positions({ siteId: id, phrase: turns }))).toContain(`${shown(0)}: no reading,`);
  expect(await words(await Positions({ siteId: id, phrase: left }))).toContain(en.positions.inPack);
});

it("[G.3] the page Google opens with its conclusion: the count, or why there is none, and the sheet has the changes", async () => {
  const { id } = await followed();
  const text = await words(await Positions({ siteId: id }));
  expect(text.trim()).toMatch(/^In the first ten: 1 of 2 phrases\. In the top ten 1 of 2 Worse Worse: it was 2 of 2, now 1 of 2 against point zero Lastingly higher 0 Lastingly lower 1 Worse Worse Data from /);
  expect(text).not.toContain("Lasting changes");
  // What it is compared with stands in the closed part.
  expect(text.slice(text.indexOf(en.overview.whereFrom))).toContain("Point zero: 2 of 2.");
  expect(await words(await Positions({ siteId: id, figure: "phrases_first_ten" }))).toContain("Lasting changes: 0 higher, 1 lower.");
  await db.update(site).set({ autoPausedAt: new Date() }).where(eq(site.id, id));
  await db.delete(positionReading).where(gt(positionReading.day, ago(20)));
  const early = await words(await Positions({ siteId: id }));
  expect(early.trim()).toMatch(/^Days collected: 2 of 7 In the top ten — no data Lastingly higher — no data Lastingly lower — no data /);
  expect(early).toContain(`Automatic readings have been off since ${shown(0)}. Data from ${shown(20)}.`);
  expect(early).not.toContain(en.positions.course.title);
  expect(early).not.toContain("In the first ten: 0");
});

it("[G.3] [G.5] with readings off nothing is said to be collected, and what is missing is said beside the way to add it", async () => {
  const { id, left } = await followed();
  await db.update(site).set({ autoPausedAt: new Date(), businessType: "local_service" }).where(eq(site.id, id));
  await db.update(followedPhrase).set({ onMaps: true }).where(eq(followedPhrase.id, left));
  const maps = Array.from({ length: 7 }, (_, i) => ({ followedId: left, siteId: id, surface: "maps" as const, day: ago(i), rank: 2, url: "https://www.google.com/maps?cid=1", otherUrls: [], depth: 40 }));
  await db.insert(positionReading).values(maps);
  // Seven days for a place, and a change of the website that leaves too few of them to compare with.
  await db.delete(positionReading).where(lt(positionReading.day, ago(6)));
  const [{ id: pageId }] = await db.insert(page).values({ siteId: id, address: "/" }).returning();
  await db.insert(siteChange).values({ siteId: id, pageId, at: noon(5), planned: true });
  for (const screen of [await Positions({ siteId: id }), await Maps({ siteId: id })]) {
    const [opening] = (await words(screen)).split(en.overview.whereFrom);
    expect(opening).not.toContain(en.positions.collectingReference);
    expect(opening.split(`Automatic readings have been off since ${shown(0)}.`)).toHaveLength(2);
  }
  // What to connect stands on the page, not in what is closed.
  expect((await words(await Positions({ siteId: id }))).split(en.overview.whereFrom)[0]).toContain(en.positions.clicks.missing);
  await db.update(site).set({ autoPausedAt: null }).where(eq(site.id, id));
  expect(await words(await Positions({ siteId: id }))).toContain(en.positions.collectingReference);
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "positions", status: "done" }).returning();
  await db.insert(runStep).values({ runId, position: 1, key: "read_maps", status: "done", errorCode: "no_listing", finishedAt: new Date() });
  expect((await words(await Maps({ siteId: id }))).split(en.overview.whereFrom)[0]).toContain(en.positions.maps.fill);
});

it("[G.3] without a reference, or on the day of point zero, higher and lower are no data and never 0", async () => {
  const { id } = await followed();
  const opening = async () => (await words(await Positions({ siteId: id }))).trim().split(" Data from ")[0];
  // Point zero of today: a day is not compared with itself.
  await db.update(run).set({ createdAt: noon(0) }).where(eq(run.siteId, id));
  expect(await opening()).toBe("In the first ten: 1 of 2 phrases. In the top ten 1 of 2 Lastingly higher — Still collecting readings to compare with. Lastingly lower — Still collecting readings to compare with.");
  await db.delete(run).where(eq(run.siteId, id));
  expect(await opening()).toBe("In the first ten: 1 of 2 phrases. In the top ten 1 of 2 Lastingly higher — No reference yet Lastingly lower — No reference yet");
  const sheet = await words(await Positions({ siteId: id, figure: "phrases_lasting_down" }));
  expect(sheet.slice(sheet.indexOf(" | "))).toContain("Value no data");
});

it("[G.3] a figure of lasting changes opens the phrases it is counted from, those that moved that way first", async () => {
  const { id } = await followed();
  const text = await words(await Positions({ siteId: id, figure: "phrases_lasting_down" }));
  const sheet = text.slice(text.indexOf(" | "));
  expect(sheet).toContain("Value 1 Unit");
  expect(sheet).toMatch(/Compared with Changes are counted from point zero\. .*przegląd ekspresu 4–10 → 11–20 lower .*naprawa młynka no lasting change/);
});

it("[G.3] a phrase that stays below its reference and still moves is not said to be unchanged", async () => {
  const { id, turns } = await followed();
  // Under point zero for good, first in one range and then in another.
  for (const [from, rank] of [[12, 5], [5, 15]]) await db.update(positionReading).set({ rank }).where(and(eq(positionReading.followedId, turns), gt(positionReading.day, ago(from))));
  const row = (await words(await Positions({ siteId: id }))).match(/naprawa młynka offer .*?(?=przegląd ekspresu|$)/)![0];
  expect(row).toContain(en.positions.change.moving.zero.down);
  expect(row).not.toContain(en.positions.change.same);
});

it("[G.5] the results and Maps are tabs of a firm that is read there, and what got worse in Maps is said beside the results", async () => {
  const { id, left } = await followed();
  const tabs = "Google results Maps Links ";
  // Without Maps there is no such tab, whatever the address asks for.
  expect((await words(await Google({ siteId: id, isMaps: true }))).trim()).toMatch(/^Google results Links In the first ten: /);
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, id));
  await db.update(followedPhrase).set({ onMaps: true }).where(eq(followedPhrase.id, left));
  await db.insert(positionReading).values(Array.from({ length: 22 }, (_, days) => ({ followedId: left, siteId: id, surface: "maps" as const, day: ago(days), rank: days < 12 ? 5 : 2, url: "https://www.google.com/maps?cid=1", otherUrls: [], depth: 40 })));
  const results = (await words(await Google({ siteId: id, isMaps: false }))).trim();
  expect(results.startsWith(`${tabs}In the first ten: 1 of 2 phrases.`)).toBe(true);
  expect(results).toContain("Phrases in the first three of Maps: was 1 of 1, is 0 of 1. Maps");
  const maps = (await words(await Google({ siteId: id, isMaps: true }))).trim();
  expect(maps.startsWith(`${tabs}In the first three on Maps: 0 of 1 phrase.`)).toBe(true);
  expect(maps).not.toContain("naprawa młynka");
});

it("[G.4] [D.2] a phrase opens its days, its two pages, what is not known, and the question it belongs to", async () => {
  const { id, left, turns } = await followed();
  const text = await words(await Positions({ siteId: id, phrase: turns }));
  const sheet = text.slice(text.indexOf(" | "));
  expect(sheet).toContain("Google switched from one page to the other and back within two weeks. Days with one of them: 14.");
  expect(sheet).toContain("AI Overview we do not know");
  expect(sheet).toContain("The stored results are no longer kept.");
  expect(sheet).toContain("no question assigned");
  expect(sheet.match(/ place 2 yes/g)).toHaveLength(7);
  expect(sheet.match(/ place 2 no/g)).toHaveLength(15);
  expect(await words(await Positions({ siteId: id, phrase: left }))).toContain("Ile kosztuje przegląd?");
});

it("[G.2] a phrase read on Monday is not called unread on Tuesday", async () => {
  const { id } = await followed();
  await db.delete(positionReading).where(eq(positionReading.day, ago(0)));
  const figure = await words(await Positions({ siteId: id, figure: "phrases_read" }));
  expect(figure).toContain("Read today: 0 of 2.");
  expect(figure).not.toContain("Not read yet.");
});

it("[G.3] the report has the phrases by range, and the sheet of a page those that show it", async () => {
  const { id } = await followed();
  const report = await words(await PositionsBefore({ siteId: id, at: noon(14) }));
  expect(report).toMatch(/1–3 1 of 2 \d.*4–10 1 of 2 \d.*11–20 0 of 2/);
  expect(report).toContain(`in the 28 days before point zero: ${shown(21)} – ${shown(15)}.`);
  const offer = await words(await PagePhrases({ siteId: id, isPage: isOffer }));
  expect(offer).toMatch(/naprawa młynka : 1–3 .*Two of our pages compete for this phrase\./);
  expect(offer).not.toContain("przegląd ekspresu");
  expect(await words(await PagePhrases({ siteId: id, isPage: () => false }))).toContain("none of the phrases that were read: 2.");
});

it("[D.2] the question map has a column of Google only for questions with a followed phrase", async () => {
  const { id, topicId } = await followed();
  const topics = [{ id: topicId, question: "Ile kosztuje przegląd?", subject: "price" as const, demand: null }, { id: crypto.randomUUID(), question: "Kto naprawi?", subject: "other" as const, demand: null }];
  const google = await topicPlaces(id);
  const map = await words(await QuestionMap({ id, topics, search: {}, google }));
  expect(map).toContain("11–20");
  expect(map).toContain(en.map.noPhrase);
  const figure = await words(await QuestionMap({ id, topics, search: { figure: "topic_in_google" }, google }));
  expect(figure.slice(figure.indexOf(" | "))).toContain("questions with a followed phrase: 1 of 2");
  expect(await words(await QuestionMap({ id, topics, search: {} }))).not.toContain(en.metrics.topic_in_google.name);
});

it("[G.5] Maps stand beside Google only for a firm of a city: first three, reference, what the view depends on, and why nothing is read", async () => {
  const { id, left } = await followed();
  expect((await words(await Maps({ siteId: id }))).trim()).toBe("");
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, id));
  await db.update(followedPhrase).set({ onMaps: true }).where(eq(followedPhrase.id, left));
  await db.insert(positionReading).values(Array.from({ length: 22 }, (_, days) => ({ followedId: left, siteId: id, surface: "maps" as const, day: ago(days), rank: days < 12 ? 2 : 5, url: "https://www.google.com/maps?cid=1", otherUrls: [], depth: 40 })));
  const text = await words(await Maps({ siteId: id }));
  expect(text).toContain("Maps show different firms depending on where the customer stands.");
  expect(text).toMatch(/In the first three on Maps: 1 of 1 phrase\. In the top three of Maps 1 of 1 Better Better: it was 0 of 1, now 1 of 1 against point zero Lastingly higher 1 Better Better Lastingly lower 0 Data from /);
  expect(text).toMatch(/przegląd ekspresu Kraków 1–3 Better Lasting change to a higher range: from 4–10 to 1–3\./);
  expect(text).not.toMatch(/Days with a reading|Last reading/);
  expect(text).not.toContain("naprawa młynka");
  const sheet = await words(await Maps({ siteId: id, phrase: left }));
  expect(sheet).toContain("A customer in another district may see another order.");
  expect(sheet).toMatch(/Readings from .* Last reading [^:]+: /);
  expect(sheet).toMatch(/Point zero: 4–10\. Days with a reading: /);
  expect(sheet).toContain("The stored results are no longer kept.");
  const figure = await words(await Maps({ siteId: id, figure: "maps_first_three" }));
  expect(figure).toContain(en.metrics.maps_first_three.what);
  expect(figure).toContain("Lasting changes: 1 higher, 0 lower.");
  expect((await rows(id)).maps).toMatch(/Phrases in the first three of Maps .*Lasting changes: 1 higher, 0 lower\. 1 of 1 0 of 1 /);
  const report = await words(await PositionsBefore({ siteId: id, at: noon(14) }));
  expect(report).toMatch(/Phrases in Google Maps: what they are compared with.*1–3 0 of 1.*4–10 1 of 1/);
  // The figures of Google stay as they were.
  expect((await rows(id)).google).toContain("1 of 2 2 of 2");

  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "positions", status: "done" }).returning();
  await db.insert(runStep).values({ runId, position: 1, key: "read_maps", status: "done", errorCode: "no_listing", finishedAt: new Date() });
  const unlisted = (await rows(id)).maps;
  expect(unlisted).toContain("1 of 1");
  expect(unlisted).toContain(en.positions.maps.unlisted);
  const listed = await words(await Maps({ siteId: id }));
  expect(listed).toContain("In the first three on Maps: 1 of 1 phrase.");
  expect(listed).toContain("has no listing with the address of this website");
  // With nothing read before, it is not said to be collecting.
  await db.delete(positionReading).where(eq(positionReading.surface, "maps"));
  const nothing = (await rows(id)).maps;
  expect(nothing).toContain(en.positions.maps.unlisted);
  expect(nothing).toContain("no data");
  expect(nothing).not.toContain("days needed");
  expect((await words(await Maps({ siteId: id }))).trim()).toMatch(/^No listing with the address of this website was found\. In the top three of Maps — no data Lastingly higher — no data Lastingly lower — no data Add the phone and the address to the facts\. /);
});
