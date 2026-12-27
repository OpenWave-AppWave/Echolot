import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { fact, finding, page, pageReading, run, runStep, site } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { openDisagreements } from "../recognition/facts";
import { Register } from "./register";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
// The real one draws into the page of a browser.
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ title, children }: { title: ReactNode; children: ReactNode }) => createElement("dialog", null, title, " | ", children) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(id: string, search: Record<string, string> = {}) {
  const screen = await Register({ id, task: null, search });
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const conclusion = (text: string) => /data-testid="conclusion">([^<]*)</.exec(text)?.[1];
const rows = (text: string) => text.match(/id="read-[0-9a-f-]{36}"/g)?.length ?? 0;

/** A website that gives this many phone numbers twice, each on two pages, and was read. */
async function disagreeing(count: number) {
  const { id: siteId } = await newSite("example.com");
  const [home, contact] = await db.insert(page).values(["/", "/kontakt"].map((address) => ({ siteId, address }))).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "recognition", status: "done" }).returning();
  await db.insert(runStep).values({ runId, position: 0, key: "build_register", status: "done" });
  const found = [];
  for (let i = 0; i < count; i++) {
    const sides = [{ factId: randomUUID(), pageId: home.id, address: "/", value: `600 100 1${i}`, read: true }, { factId: randomUUID(), pageId: contact.id, address: "/kontakt", value: `600 100 2${i}`, read: true }];
    await db.insert(fact).values(sides.map(({ factId, pageId, value }) => ({ id: factId, siteId, type: "phone" as const, value, source: "site" as const, quote: `Telefon ${value}`, pageId })));
    found.push(...(await db.insert(finding).values({ siteId, runId, stage: 4, strength: "strong", receiver: "task", code: "phone_differs", details: { subject: null, sides }, evidence: "hypothesis", confirmedBy: "owner_answer" }).returning()));
  }
  return { siteId, found };
}

it("a site without facts says so and leads to adding one, without figures or a list", async () => {
  const { id } = await newSite("example.com");
  const text = await html(id);
  expect(conclusion(text)).toBe(en.register.empty);
  expect(text).toContain("add=1");
  expect(text).not.toContain('id="facts-list"');
  expect(await html(id, { add: "1" })).toContain("<dialog>Add a fact");
});

it("two thousand facts stand 25 on a page, by kind, and a page that is not there is the last one", async () => {
  const { id: siteId } = await newSite("example.com");
  await db.insert(fact).values(Array.from({ length: 2000 }, (_, i) => ({ siteId, type: i < 30 ? ("price" as const) : ("number" as const), subject: null, value: `${i} sztuk`, source: "owner" as const, reference: "email", sourceDate: "2026-01-02", confirmedAt: new Date() })));
  const text = await html(siteId);
  // Nobody has read the website, so "nothing waits" would not be true.
  expect(conclusion(text)).toBe("Facts: 2,000. The website has not been read yet.");
  expect(rows(text)).toBe(25);
  expect(text).toContain("Page 1 of 80");
  expect(text).toMatch(/From you and from documents<[^]*?2,000 of 2,000/);
  const last = await html(siteId, { list: "all", type: "price", part: "999" });
  expect(rows(last)).toBe(5);
  expect(last).toContain("Page 2 of 2");
  expect(rows(await html(siteId, { list: "nonsense", type: "nonsense", part: "-1", fact: "nonsense" }))).toBe(25);
});

it("[F0.1] [W1.3] what waits for a decision is what the menu counts, with both values, their pages and the controls of each", async () => {
  const { siteId, found } = await disagreeing(27);
  const text = await html(siteId);
  expect(await openDisagreements(siteId)).toBe(27);
  expect(conclusion(text)).toBe("27 contradictions are waiting for you.");
  expect(rows(text)).toBe(25);
  expect(rows(await html(siteId, { part: "2" }))).toBe(2);
  expect(text).toMatch(/600 100 10<[^]*page=%2F"[^]*600 100 20<[^]*page=%2Fkontakt"/);
  // The list has no controls; the sheet of a row has those of both facts.
  expect(text).not.toContain("No longer true");
  const sheet = (await html(siteId, { fact: found[0].id })).split("<dialog>")[1];
  for (const value of ["600 100 10", "600 100 20"]) for (const does of ["The owner confirms", "No longer true", "Correct"]) expect(sheet).toContain(`${does}: ${value}`);
  expect(sheet).toContain("Telefon 600 100 20");
  // The sheet of a page of the website stands alone; closing it leads back to this one.
  expect(await html(siteId, { fact: found[0].id, page: "/kontakt" })).not.toContain("<dialog>");
});

it("while no page could be read nobody says that nothing waits, and of some pages it says how many", async () => {
  const { siteId } = await disagreeing(0);
  const [{ id: runId }] = await db.select().from(run);
  await db.insert(fact).values({ siteId, type: "price", value: "200 zł", source: "owner", reference: "email", sourceDate: "2026-01-02", confirmedAt: new Date() });
  for (const { id: pageId, address } of await db.select().from(page)) await db.insert(pageReading).values({ siteId, runId, pageId, address, how: "plain", problem: "no_answer", at: new Date() });
  const text = await html(siteId);
  expect(conclusion(text)).toBe("Facts: 1. The website has not been read yet.");
  expect(text).toMatch(/Contradictions<\/p><p[^>]*><span[^>]*>—<\/span><\/p><div[^>]*>no data/);
  await db.update(pageReading).set({ problem: null, words: 300, droppedClaims: 0 }).where(eq(pageReading.address, "/"));
  const partly = await html(siteId);
  expect(conclusion(partly)).toBe("No fact waits.");
  expect(partly).toContain("Pages read: 1 of 2.");
  // Green is only for a website that was read whole: a page nobody read may still disagree.
  expect(text).not.toContain("facts-clear");
  expect(partly).not.toContain("facts-clear");
  await db.update(pageReading).set({ problem: null, words: 300, droppedClaims: 0 });
  expect(await html(siteId)).toContain("facts-clear");
});

it("[F0.1] the sheet of a fact lists every page that says it, and somebody else's fact opens nothing", async () => {
  const { siteId } = await disagreeing(0);
  const pages = await db.select().from(page);
  await db.insert(fact).values(pages.map(({ id: pageId }) => ({ siteId, type: "price" as const, subject: "Logo", value: "200 zł", source: "site" as const, quote: "Logo za 200 zł", pageId })));
  const list = await html(siteId);
  // One row for both, under the id of one of them.
  const id = /id="read-([0-9a-f-]{36})"/.exec(list)![1];
  expect(list).toContain("Logo: 200 zł");
  expect(list).toContain(" +1");
  expect(list).not.toContain("Logo za 200 zł");
  const sheet = (await html(siteId, { fact: id })).split("<dialog>")[1];
  expect(sheet).toContain("Logo za 200 zł");
  expect(sheet).toContain("/kontakt");
  const { id: other } = await newSite("example.pl");
  expect(await html(other, { fact: id })).not.toContain("<dialog>");
});

it("a correction that changes nothing cannot be sent, and the button says why", async () => {
  const { id: siteId } = await newSite("example.com");
  const [{ id }] = await db.insert(fact).values({ siteId, type: "price", value: "200 zł", source: "owner", reference: "email", sourceDate: "2026-01-02", confirmedAt: new Date() }).returning();
  const sheet = (await html(siteId, { fact: id })).split("<dialog>")[1];
  expect(sheet).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="([^"]+)"[^]*<p id="\1"[^>]*>To correct it, change “Fact”/);
  expect(await html(siteId, { add: "1" })).not.toContain(en.register.list.unchanged);
});

it("[M.3] confirmed facts are counted of all facts, apart from contradictions, and the number opens them", async () => {
  const { siteId, found } = await disagreeing(1);
  await db.update(fact).set({ confirmedAt: new Date("2026-12-20T11:00:00Z") }).where(eq(fact.value, "600 100 10"));
  const text = await html(siteId);
  expect(conclusion(text)).toBe("1 contradiction is waiting for you.");
  // One side of the contradiction is confirmed: it is a fact, and the contradiction is not.
  expect(text).toMatch(/aria-label="Confirmed, 1 of 2, where this number comes from"/);
  expect(text).toMatch(/aria-label="Contradictions: 1"/);
  expect(text).toMatch(/aria-label="All facts: 2"/);
  expect(text).not.toContain("facts-clear");
  expect(text).toContain(`aria-label="Choose: ${en.register.codes.phone_differs}"`);
  expect(text).toContain(`id="read-${found[0].id}"`);
  const sheet = (await html(siteId, { figure: "facts_confirmed" })).split("<dialog>")[1];
  for (const said of ["1 of 2", "All facts: 2", "600 100 10", "Dec 20, 2026"]) expect(sheet, said).toContain(said);
  expect(sheet).not.toContain("600 100 20");
  // Which one is not confirmed stands in the list of all.
  expect(await html(siteId, { list: "all" })).toMatch(/600 100 20[^]*?Not confirmed/);
});
