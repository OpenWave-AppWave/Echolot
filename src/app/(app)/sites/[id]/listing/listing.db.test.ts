import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { and, eq, isNull, type SQLWrapper, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addTopics } from "@/features/questions/server";
import { exportSite } from "@/features/sites";
import { db } from "@/platform/db/client";
import { type ListingNow, waitingReviews } from "@/platform/db/listing";
import { appSetting, fact, followedPhrase, phrase, positionReading, providerCall, providerError, rawResponse, review, run, runPlan, runStep, site, siteProbe, topic } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import reviewsGiven from "@/test/dataforseo/fixtures/google_reviews.json";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { newMember, newSite } from "@/test/sites";
import { listingSteps, planListings } from "@/features/listing/server";
import { listingView } from "@/features/listing";

const [data, models] = await Promise.all([startFake(), startFakeModels()]);
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, OPENROUTER_TEST_URL: models.url, OPENROUTER_API_KEY: FAKE_KEY, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
beforeEach(async () => {
  data.control({ reset: true });
  models.control({ reset: true });
  for (const table of [providerError, site]) await db.delete(table);
  const value = JSON.stringify({ sealed: null, reading: MODEL, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
});
afterAll(async () => {
  await Promise.all([data.close(), models.close()]);
  await db.$client.end();
});

const CID = "1000000000000000001";
const DAY = 86_400_000;
const listed = { cid: CID, placeId: "invented-place-1", title: "Serwis Kowalski", category: "Coffee machine repair", more: [], services: null, hasDescription: true, hasHours: true, phone: "+48123456789", address: "Długa 5", url: "https://kowalski.example/", photos: null, rating: 4.8, votes: 120 };
const seen = (listings: ListingNow["listings"] = [listed]): ListingNow => ({ at: new Date(), listings, median: 40, ratingMedian: 4.6, counted: { votes: 8, rating: 8 } });

async function newFirm(values: Partial<typeof site.$inferInsert> = {}) {
  const by = await newMember();
  const { id } = await newSite("kowalski.example", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", city: "Kraków", locationCode: 1011367, services: ["Naprawa ekspresów", "Wynajem ekspresów"], ...values });
  const told = { siteId: id, source: "owner" as const, reference: "rozmowa", sourceDate: "2026-12-01" };
  await db.insert(fact).values([{ ...told, type: "phone", value: "+48 999 888 777" }, { ...told, type: "address", value: "Długa 5, Kraków" }]);
  return { id, by };
}
/** One reading of the listing, to its end. */
async function reads(siteId: string, audit: ListingNow | null = seen()) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "listing" }).returning();
  const steps = listingSteps({ listingNow: async () => audit, addTopics });
  for (let i = 0; i < 4; i++) {
    await executeRun(id, { listing: steps }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    await collectOrders();
  }
  const rows = await db.select({ key: runStep.key, status: runStep.status, code: runStep.errorCode }).from(runStep).where(eq(runStep.runId, id)).orderBy(runStep.position);
  return Object.fromEntries(rows.map(({ key, status, code }) => [key, code ?? status]));
}
const ALL_DONE = { read_profile: "done", read_reviews: "done", read_review_topics: "done", draft_replies: "done" };
const items = reviewsGiven.result[0].items;
/** The next reading as if a day had passed since the last one. */
async function later(siteId: string) {
  // What was asked and answered may not be changed, so for a moment nothing keeps it.
  await db.execute(sql`alter table provider_call disable trigger user`);
  const earlier = (column: SQLWrapper) => sql`${column} - interval '2 days'`;
  await db.update(providerCall).set({ createdAt: earlier(providerCall.createdAt), settledAt: earlier(providerCall.settledAt), readAt: earlier(providerCall.readAt) }).where(eq(providerCall.siteId, siteId));
  await db.execute(sql`alter table provider_call enable trigger user`);
  await db.update(siteProbe).set({ at: earlier(siteProbe.at) }).where(eq(siteProbe.siteId, siteId));
  await db.update(review).set({ readAt: earlier(review.readAt) }).where(eq(review.siteId, siteId));
}
const viewOf = async (siteId: string, audit = seen()) => (await listingView(siteId, audit))!;

describe("[V.1] the listing against the register of facts", () => {
  it("names the phone that differs with both values, a service it lacks, and what the leaders of Maps have", async () => {
    const { id, by } = await newFirm();
    const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "positions" }).returning();
    const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 1, key: "read_maps", total: 1 }).returning();
    const [{ id: phraseId }] = await db.insert(phrase).values({ siteId: id, text: "naprawa ekspresu", country: "PL", language: "pl", origin: "idea" }).returning();
    const [{ id: followedId }] = await db.insert(followedPhrase).values({ phraseId, siteId: id, purpose: "offer", city: "Kraków", locationCode: 1011367, core: true, onMaps: true, addedBy: by }).returning();
    const firms = JSON.parse(readFileSync("src/test/dataforseo/fixtures/google_maps.json", "utf8"));
    const answer = gzipSync(JSON.stringify({ status_code: 20000, tasks: [{ id: "invented", status_code: 20000, result: firms.result }] }));
    const [{ id: rawResponseId }] = await db.insert(rawResponse).values({ body: answer, bytes: answer.length }).returning();
    const [{ id: callId }] = await db.insert(providerCall).values({ siteId: id, runStepId, unit: "maps", endpoint: "google_maps", mode: "queue", shared: false, state: "done", parameters: {}, rawResponseId, settledAt: new Date(), readAt: new Date() }).returning();
    await db.insert(positionReading).values({ followedId, siteId: id, surface: "maps", day: "2026-12-20", rank: 2, url: `https://www.google.com/maps?cid=${CID}`, callId });

    expect(await reads(id)).toEqual(ALL_DONE);
    const view = await viewOf(id);
    const field = Object.fromEntries(view.fields.map((one) => [one.key, one]));
    expect(field.phone).toMatchObject({ state: "different", value: ["+48123456789"], register: ["+48 999 888 777"] });
    expect([field.address.state, field.link.state]).toEqual(["same", "different"]);
    expect(field.services).toMatchObject({ state: "different", lacks: ["Wynajem ekspresów"] });
    // Our own listing stands second on the map and is not among those that lead it.
    expect(view.leaders).toEqual(["Serwis numer 1", "Serwis numer 3"]);
    expect(field.photos).toMatchObject({ value: 14, leaders: [41, 43] });
  });

  it("a firm without a listing, and one nobody has looked for, buys nothing and says so", async () => {
    const { id } = await newFirm();
    for (const audit of [seen([]), null]) expect(await reads(id, audit)).toMatchObject({ read_profile: "no_listing" });
    expect(await db.select().from(providerCall).where(eq(providerCall.siteId, id))).toEqual([]);
    expect(await listingView(id, null)).toMatchObject({ listings: null, profile: null, figures: null, isRead: false, waiting: [] });
    // Of two listings the first is read, and the page names both.
    expect(await reads(id, seen([listed, { ...listed, cid: "1000000000000000009" }]))).toEqual(ALL_DONE);
    expect((await db.select().from(providerCall).where(and(eq(providerCall.siteId, id), eq(providerCall.endpoint, "google_reviews")))).map(({ parameters }) => parameters)).toMatchObject([{ cid: CID, depth: 120, sort_by: "newest" }]);
  });
});

describe("[V.2] reviews", () => {
  it("counts who waits, the newest and the answered ones, beside the reading before", async () => {
    const { id } = await newFirm();
    expect(await waitingReviews(id)).toBeNull();
    await reads(id);
    const none = items.filter((one) => !one.owner_answer).length;
    const first = await viewOf(id);
    expect(first.figures).toMatchObject({ now: { hits: items.length - none, of: items.length }, before: null });
    expect(first).toMatchObject({ alert: 2, median: { votes: 40, rating: 4.6, of: { votes: 8, rating: 8 } }, profile: { rating: 4.8, votes: 120 } });
    expect(first.waiting).toHaveLength(none);
    expect(await waitingReviews(id)).toMatchObject({ all: none, low: 2 });

    // The next week the low one is answered, one is written anew and one is gone from Google.
    await later(id);
    const [a, b, , ...rest] = structuredClone(items) as Record<string, unknown>[];
    const now = new Date(Date.now() - DAY).toISOString().slice(0, 19).replace("T", " ") + " +00:00";
    data.control({ of: "google/reviews", result: { items_count: items.length - 1, items: [{ ...a, owner_answer: "Dziękujemy, wyjaśniamy to.", owner_timestamp: now }, { ...b, review_text: "Jednak naprawili. Dziękuję." }, ...rest] } });
    expect(await reads(id)).toEqual(ALL_DONE);
    const second = await viewOf(id);
    expect(second.figures).toMatchObject({ now: { hits: items.length - none + 1, of: items.length - 1 }, before: { hits: items.length - none, of: items.length } });
    expect(second.waiting.map(({ reviewId }) => reviewId)).not.toContain("invented-review-1");
    // Its words are gone with it.
    expect(await db.select({ gone: review.goneAt, text: review.text, read: review.read }).from(review).where(and(eq(review.siteId, id), eq(review.reviewId, "invented-review-3")))).toMatchObject([{ gone: expect.any(Date), text: null, read: null }]);
    expect(await db.select({ text: review.text, read: review.read }).from(review).where(and(eq(review.siteId, id), eq(review.reviewId, "invented-review-2")))).toMatchObject([{ text: "Jednak naprawili. Dziękuję.", read: { topics: [] } }]);
  });

  it("an answer with a review nobody can read takes none away", async () => {
    const { id } = await newFirm();
    await reads(id);
    await later(id);
    data.control({ of: "google/reviews", result: { items_count: 2, items: [items[0], { ...items[1], rating: null }] } });
    expect(await reads(id)).toEqual(ALL_DONE);
    expect(await db.$count(review, and(eq(review.siteId, id), isNull(review.goneAt)))).toBe(items.length);
  });

  it("a review older than the reading reaches is not counted, since nobody knows whether it was answered", async () => {
    const { id } = await newFirm();
    await reads(id);
    await later(id);
    // Google has more reviews than the answer holds, and the newest five are all it holds.
    data.control({ of: "google/reviews", result: { items_count: 5, reviews_count: 500, items: items.slice(0, 5).map((one, i) => ({ ...one, timestamp: new Date(Date.now() - (i + 1) * 60_000).toISOString().slice(0, 19).replace("T", " ") + " +00:00" })) } });
    expect(await reads(id)).toEqual(ALL_DONE);
    const view = await viewOf(id);
    const none = items.slice(0, 5).filter((one) => !one.owner_answer).length;
    expect(view.figures).toMatchObject({ now: { of: 5, hits: 5 - none }, before: { of: items.length } });
    expect(view.waiting).toHaveLength(none);
    expect(await waitingReviews(id)).toMatchObject({ all: none });
    expect(await db.$count(review, and(eq(review.siteId, id), isNull(review.goneAt)))).toBe(items.length);
  });

  it("reviews that could not be read keep their own date, and are never none", async () => {
    const { id } = await newFirm();
    data.control({ of: "google/reviews", result: { items_count: 0, reviews_count: 0, items: [] } });
    await reads(id);
    expect(await viewOf(id)).toMatchObject({ isRead: true, figures: null, profile: { votes: 120 } });
    data.control({ reset: true });
    await later(id);
    await reads(id);
    const first = await viewOf(id);
    await later(id);
    data.control({ of: "google/reviews", result: { items_count: 1, items: [{ type: "something else" }] } });
    expect(await reads(id)).toMatchObject({ read_profile: "done", read_reviews: "not_understood" });
    const second = await viewOf(id);
    expect(second.failed).toBe("read_reviews");
    expect(second.figures!.now).toMatchObject({ hits: first.figures!.now.hits, of: first.figures!.now.of });
    expect(second.figures!.now.at.getTime()).toBeLessThan(second.readAt!.getTime() - DAY);
  });

  it("a topic of three reviews becomes one question of the bank, and a quote nobody wrote is dropped", async () => {
    const { id } = await newFirm();
    await reads(id);
    const { topics, unknown } = await viewOf(id);
    expect(topics.map(({ label }) => label)).not.toContain("wymyślony temat");
    expect(topics.find(({ label }) => label === "czas naprawy")!.count).toBeGreaterThanOrEqual(3);
    expect(await db.select({ question: topic.question, source: topic.source, sourceText: topic.sourceText }).from(topic).where(eq(topic.siteId, id))).toEqual([{ question: "Ile dni trwa naprawa ekspresu?", source: "reviews", sourceText: "czas naprawy" }]);
    expect(unknown).toMatchObject([{ value: "parking", count: expect.any(Number), quote: expect.stringMatching(/parking/i) }]);
    // The owner's answer in the register ends the question.
    await db.insert(fact).values({ siteId: id, type: "number", value: "parking przed wejściem", source: "owner", reference: "rozmowa", sourceDate: "2026-12-01" });
    expect((await viewOf(id)).unknown).toEqual([]);
  });
});

describe("[V.3] drafts of replies", () => {
  it("the model words them in Polish and English, and code where it may not or said too much", async () => {
    const { id } = await newFirm();
    await reads(id);
    const by = Object.fromEntries((await db.select().from(review).where(eq(review.siteId, id))).map((one) => [one.reviewId, [one.draftBy, one.draft]]));
    expect(by["invented-review-1"]).toEqual(["model", expect.stringContaining("prosimy o kontakt")]);
    expect(by["invented-review-5"]).toEqual(["model", expect.stringContaining("Thank you")]);
    // It repeated the illness; the next has no word; the last is in a language whose words code does not know.
    for (const one of ["2", "4", "6"]) expect(by[`invented-review-${one}`], one).toEqual(["template", expect.any(String)]);
    expect(by["invented-review-2"][1]).not.toMatch(/serc/);
    expect(by["invented-review-7"]).toEqual([null, null]);
  });

  it("without a model the page still has a reply to every review that waits", async () => {
    const { id } = await newFirm();
    await db.delete(appSetting);
    await reads(id);
    const { waiting } = await viewOf(id);
    expect(waiting.length).toBeGreaterThan(5);
    expect(waiting.every(({ reply, isDrafted }) => reply && !isDrafted)).toBe(true);
  });
});

it("[V.5] who wrote a review is in no table, no raw answer and no export", async () => {
  const { id } = await newFirm();
  const answers: Record<string, string> = { "Zofia Wymyślona": "Szanowna Zofio, dziękujemy.", "Emma Invented": "Dear Emma, thank you.", "Hans Nowak-Erfunden": "Dear Mr Erfunden, thank you." };
  data.control({ of: "google/reviews", result: { items: items.map((one) => (one.profile_name === "Hans Erfunden" ? { ...one, profile_name: "Hans Nowak-Erfunden" } : one)).map((one) => ({ ...one, owner_answer: answers[one.profile_name] ?? one.owner_answer })) } });
  await reads(id);
  const raw = (await db.select().from(rawResponse)).map(({ body }) => gunzipSync(body).toString("utf8")).join("\n");
  const kept = JSON.stringify([await db.select().from(review), await db.select().from(siteProbe), await db.select().from(topic)]);
  let given = "";
  for await (const part of exportSite(id)) given += part;
  // The owner greets by the first name alone, and in another form of it.
  for (const said of ["Szanowna Zofio", "Dear Emma", "Mr Erfunden"]) expect(raw).not.toContain(said);
  expect(raw).toContain("invented-review-1");
  expect(given).toContain("invented-review-1");
  for (const { profile_name: name } of items) for (const [where, text] of Object.entries({ raw, kept, given })) expect(text.includes(name), `${name} in ${where}`).toBe(false);
  for (const address of ["maps.example/contrib", "pictures.example"]) expect(raw + kept + given).not.toContain(address);
});

it("reads the listing every week once somebody started it, and never by itself before", async () => {
  const { id } = await newFirm();
  const plans = () => db.select({ kind: runPlan.kind, at: runPlan.startsAt }).from(runPlan).where(eq(runPlan.siteId, id));
  await planListings();
  expect(await plans()).toEqual([]);
  await db.insert(run).values({ siteId: id, kind: "listing", status: "done" });
  await planListings();
  const [{ kind, at }] = await plans();
  expect(kind).toBe("listing");
  expect((at.getTime() - Date.now()) / DAY).toBeGreaterThan(5);
  expect((at.getTime() - Date.now()) / DAY).toBeLessThan(8);
});
