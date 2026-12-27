import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { and, eq, gt, lt } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../../messages/en.json";
import { Traffic } from "@/features/google";
import { QuestionMap } from "@/features/score-report";
import { GoogleFigure, Maps, MapsFigure, PagePhrases, Positions, PositionsBefore, topicPlaces } from "@/features/search";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { analyticsRow, finding, followedPhrase, googleSource, page, phrase, positionReading, run, runStep, searchRow, site, siteChange, siteSource, topic, topicAnswer } from "@/platform/db/schema";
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

/** The words of a screen, as somebody reads them. */
async function words(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
}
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
  const text = await words(await GoogleFigure({ siteId: id }));
  expect(text).toContain(`Phrases in Google’s first ten 1 of 2 ${shown(0)}. Point zero: 2 of 2.`);
  expect(text).toContain("1 lower Lower for good: 1.");
  expect(text).not.toContain("Higher for good");
  expect(text).not.toContain("przegląd ekspresu");
  expect(await words(await Positions({ siteId: id }))).toMatch(/Out of the first ten przegląd ekspresu since /);
  // Too few days for a place: no zero, and the reason.
  await db.delete(positionReading).where(gt(positionReading.day, ago(20)));
  const early = await words(await GoogleFigure({ siteId: id }));
  expect(early).toContain("first ten — ");
  expect(early).not.toContain("0 of");
  expect((await words(await GoogleFigure({ siteId: (await newSite("example.pl")).id }))).trim()).toBe("");
});

it("[G.2] [G.3] the first screen does not call a reference point zero when a part of it is later, nor hide that readings are off", async () => {
  const { id, turns } = await followed();
  await db.delete(positionReading).where(and(eq(positionReading.followedId, turns), lt(positionReading.day, ago(11))));
  const mixed = await words(await GoogleFigure({ siteId: id }));
  expect(mixed).toContain("Compared with: 2 of 2.");
  expect(mixed).not.toContain("Point zero");
  await db.update(site).set({ autoPausedAt: new Date() }).where(eq(site.id, id));
  const off = await words(await GoogleFigure({ siteId: id }));
  expect(off).toContain("1 of 2");
  expect(off).toContain(`Automatic readings have been off since ${shown(0)}.`);
  // A change for good stands beside it, so what it is compared with stays.
  expect(off).toContain("Compared with: 2 of 2.");
});

it("[G.3] [G.6] the tab says value and change of each phrase, its sheet the reference and last reading, and what Search Console needs", async () => {
  const { id, left, turns } = await followed();
  const text = await words(await Positions({ siteId: id }));
  // The table: the place, whether it moved and no more.
  expect(text).toMatch(/przegląd ekspresu offer .*11–20 .*lower/);
  expect(text).toContain("no lasting change");
  // Once above the table: the days the places rest on and what a change is counted from.
  expect(text).toMatch(/Readings from [^.]+\. Changes are counted from point zero\./);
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
  expect(await sheetOf(turns)).toContain("https://kowalski.example/oferta");
  expect(text).toContain("Impressions and clicks for the phrases need Search Console.");
  expect(text).toContain("50% (1 of 2 phrases)");
  // With nothing left to choose, the line beside the waiting button does not ask for a choice.
  expect(text).toContain(en.positions.choose.none);
  expect(text).not.toContain(en.positions.add.why);
  // The filter for phrases that belong to no question, and a service that nobody has.
  expect(await words(await Positions({ siteId: id, topic: "none" }))).not.toContain("question: Ile kosztuje przegląd?");
  expect(await words(await Positions({ siteId: id, service: "nieznana" }))).toContain("question: Ile kosztuje przegląd?");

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
  expect(text).toContain("In the first ten: 1 of 2 phrases. Phrases in Google’s first ten 1 of 2 Point zero: 2 of 2.");
  expect(text).not.toContain("Lasting changes");
  expect(await words(await Positions({ siteId: id, figure: "phrases_first_ten" }))).toContain("Lasting changes: 0 higher, 1 lower.");
  await db.update(site).set({ autoPausedAt: new Date() }).where(eq(site.id, id));
  await db.delete(positionReading).where(gt(positionReading.day, ago(20)));
  const early = await words(await Positions({ siteId: id }));
  expect(early).toContain(`In the last 28 days, read on 2 of the 7 days needed. Automatic readings have been off since ${shown(0)}. Phrases in Google’s first ten —`);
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
    const [opening] = (await words(screen)).split(en.positions.how);
    expect(opening).not.toContain(en.positions.collectingReference);
    expect(opening.split(`Automatic readings have been off since ${shown(0)}.`)).toHaveLength(2);
  }
  // What to connect stands on the page, not in what is closed.
  expect((await words(await Positions({ siteId: id }))).split(en.positions.how)[0]).toContain(en.positions.clicks.missing);
  await db.update(site).set({ autoPausedAt: null }).where(eq(site.id, id));
  expect(await words(await Positions({ siteId: id }))).toContain(en.positions.collectingReference);
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "positions", status: "done" }).returning();
  await db.insert(runStep).values({ runId, position: 1, key: "read_maps", status: "done", errorCode: "no_listing", finishedAt: new Date() });
  expect(await words(await Maps({ siteId: id }))).toContain(en.positions.maps.fill);
});

it("[K.2] the traffic page opens with the sessions from AI of all sessions, and says when they are not known", async () => {
  const { id } = await newSite("example.com");
  await db.insert(siteSource).values((["gsc", "ga4"] as const).map((kind) => ({ siteId: id, kind, state: "connected" as const })));
  await db.insert(googleSource).values({ siteId: id, kind: "ga4", property: "properties/111", dataProperty: "properties/111", timeZone: ZONE, dataUntil: ago(1), confirmedAt: new Date(), confirmedBy: await newMember(), sync: { history: true, keyEvents: [] } });
  const opening = async () => (await words(await Traffic({ siteId: id }))).trim();
  expect(await opening()).toMatch(/^It is not known yet how many sessions came from AI\./);
  await db.insert(analyticsRow).values([{ siteId: id, day: ago(28), report: "all", sessions: 40 }]);
  expect(await opening()).toMatch(/^Google Analytics recorded no session from AI \(of 40\)\. .* A visitor who declines cookies is not counted\./);
  await db.insert(analyticsRow).values([{ siteId: id, day: ago(28), report: "ai", source: "chatgpt.com", page: "/", sessions: 3 }]);
  expect(await opening()).toMatch(/^At least 3 of 40 sessions came from AI\./);
  await db.update(analyticsRow).set({ sessions: 0 });
  expect(await opening()).toMatch(/^Google Analytics showed no session in this time\./);
  await db.delete(googleSource).where(eq(googleSource.kind, "ga4"));
  await db.update(siteSource).set({ state: "not_connected" }).where(and(eq(siteSource.siteId, id), eq(siteSource.kind, "ga4")));
  expect(await opening()).toMatch(/^Without Google Analytics it is not known/);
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
  expect(text).toMatch(/In the first three on Maps: 1 of 1 phrase\. .*Phrases in the first three of Maps 1 of 1 Point zero: 0 of 1\. How it is counted/);
  expect(text).toMatch(/przegląd ekspresu Kraków 1–3 .*higher/);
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
  expect(await words(await MapsFigure({ siteId: id }))).toContain("1 of 1");
  const report = await words(await PositionsBefore({ siteId: id, at: noon(14) }));
  expect(report).toMatch(/Phrases in Google Maps: what they are compared with.*1–3 0 of 1.*4–10 1 of 1/);
  // The figures of Google stay as they were.
  expect(await words(await GoogleFigure({ siteId: id }))).toContain("Point zero: 2 of 2.");

  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "positions", status: "done" }).returning();
  await db.insert(runStep).values({ runId, position: 1, key: "read_maps", status: "done", errorCode: "no_listing", finishedAt: new Date() });
  const unlisted = await words(await MapsFigure({ siteId: id }));
  expect(unlisted).toContain("1 of 1");
  expect(unlisted).toContain(en.positions.maps.unlisted);
  const listed = await words(await Maps({ siteId: id }));
  expect(listed).toContain("In the first three on Maps: 1 of 1 phrase.");
  expect(listed).toContain("has no listing with the address of this website");
  // With nothing read before, it is not said to be collecting.
  await db.delete(positionReading).where(eq(positionReading.surface, "maps"));
  const nothing = await words(await MapsFigure({ siteId: id }));
  expect(nothing).toContain(`— ${en.positions.maps.unlisted}`);
  expect(nothing).not.toContain("days needed");
});
