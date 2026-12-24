import { eq, sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { newSite } from "@/test/sites";
import { db } from "./client";
import { fact, page, run, site, siteProposal } from "./schema";

afterAll(() => db.$client.end());

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "stored",
    (error: { cause?: { constraint?: string; message?: string } }) => error.cause?.constraint ?? error.cause?.message ?? String(error),
  );

async function sitePage(host: string) {
  const { id: siteId } = await newSite(host);
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/" }).returning();
  return { siteId, pageId };
}

it("[W1.2] [F0.1] a fact of the site has its page and sentence; one of the owner or a document has its reference and date", async () => {
  const { siteId, pageId } = await sitePage("fact-sources.example");
  const store = (values: object) => refusal(db.insert(fact).values({ siteId, type: "price", value: "1200 zł", source: "site", ...values }));
  expect(await store({ pageId, quote: "Logo od 1200 zł" })).toBe("stored");
  expect(await store({ quote: "Logo od 1200 zł" })).toBe("fact_source_check");
  expect(await store({ pageId })).toBe("fact_source_check");
  expect(await store({ pageId, quote: " " })).toBe("fact_source_check");
  expect(await store({ pageId, quote: "Logo od 1200 zł", reference: "an e-mail" })).toBe("fact_source_check");
  for (const source of ["owner", "document"]) {
    expect(await store({ source, reference: "Price list 2026", sourceDate: "2026-12-01" })).toBe("stored");
    expect(await store({ source, reference: "Price list 2026" })).toBe("fact_source_check");
    expect(await store({ source, sourceDate: "2026-12-01" })).toBe("fact_source_check");
    expect(await store({ source, reference: "Price list 2026", sourceDate: "2026-12-01", pageId, quote: "x" })).toBe("fact_source_check");
  }
  expect(await store({ type: "rumour", pageId, quote: "x" })).toBe("fact_type_check");
});

it("[F0.1] a fact is confirmed and closed, never rewritten, opened again or deleted, except with its site", async () => {
  const { siteId, pageId } = await sitePage("fact-keep.example");
  const [{ id }] = await db.insert(fact).values({ siteId, type: "price", value: "1200 zł", source: "site", quote: "Logo od 1200 zł", pageId }).returning();
  const change = (values: Partial<typeof fact.$inferInsert>) => refusal(db.update(fact).set(values).where(eq(fact.id, id)));
  expect(await change({ value: "1000 zł" })).toBe("a fact keeps what it says");
  expect(await change({ quote: "Logo od 1000 zł" })).toBe("a fact keeps what it says");
  expect(await change({ confirmedAt: new Date() })).toBe("stored");
  expect(await change({ until: new Date() })).toBe("stored");
  expect(await change({ until: null })).toBe("a fact keeps what it says");
  expect(await refusal(db.delete(fact).where(eq(fact.id, id)))).toBe("a fact is closed, never deleted");
  expect(await refusal(db.delete(page).where(eq(page.id, pageId)))).toBe("a fact is closed, never deleted");
  expect(await refusal(db.execute(sql`truncate fact cascade`))).toBe("a fact is closed, never deleted");
  await db.delete(site).where(eq(site.id, siteId));
  expect(await db.$count(fact, eq(fact.id, id))).toBe(0);
});

it("[W0.5] a site may be stored before its brand, country and language are known, but not confirmed or measured", async () => {
  const unknown = { brand: null, country: null, language: null };
  const { id } = await newSite("not-known.example", unknown);
  expect(await refusal(newSite("not-known-active.example", { ...unknown, status: "active" }))).toBe("site_confirmed_check");
  expect(await refusal(db.update(site).set({ confirmedAt: new Date() }).where(eq(site.id, id)))).toBe("site_confirmed_check");
  expect(await refusal(db.update(site).set({ confirmedAt: new Date(), brand: "Example", country: "PL", language: "pl" }).where(eq(site.id, id)))).toBe("stored");
});

it("a new recognition replaces a proposal instead of adding a second one", async () => {
  const { siteId } = await sitePage("proposal.example");
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "recognition" }).returning();
  const values = { siteId, field: "profile" as const, value: { brand: "A" }, runId };
  await db.insert(siteProposal).values(values);
  expect(await refusal(db.insert(siteProposal).values(values))).toBe("site_proposal_site_id_field_pk");
});
