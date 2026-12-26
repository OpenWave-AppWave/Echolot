import { eq } from "drizzle-orm";
import { storable } from "@/lib/storable";
import { db } from "@/platform/db/client";
import { run, siteProbe } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import { judgedContent } from "./content/judge";
import { PRICES_READ, readingOf } from "./content/page-reading";
import { aboutUs, filesHeld, htmlOf, openedPages, pageFactsIn, readingIn } from "./content/steps";
import { judgedOutside } from "./outside/judge";
import { probes } from "./outside/kept";
import { pageFacts } from "./page-facts";
import { judgedAccess } from "./steps";

// What a run stored, read and judged again with the rules of today. Nothing is asked of anybody, stored answers stay as
// they are, and it is safe to run twice or to begin again after it broke off.

const storeFacts = async (id: string, facts: object) => void (await db.update(siteProbe).set({ facts: JSON.parse(JSON.stringify(facts, storable)) }).where(eq(siteProbe.id, id)));

/** The prices of the stored pages, ours and those of competitors, read again from their HTML. One no longer kept stays as it was read. */
async function readPricesAgain(siteId: string, runId: string) {
  const [pages, rows] = await Promise.all([openedPages(runId), probes(runId, "content", "firm_content")]);
  if (!rows.length) return;
  const about = await aboutUs(siteId);
  for (const row of rows) {
    const old = readingIn(row);
    const isFirm = row.kind === "firm_content";
    const visit = isFirm ? row : pages.find(({ address }) => address === row.address);
    const html = old && visit ? await htmlOf(visit) : null;
    if (!old || !visit || html === null) continue;
    // A competitor's visit keeps only its reading, so the head is taken from the HTML; our register says nothing about them.
    const { description, counts } = isFirm ? pageFacts(html, row.finalAddress ?? row.address, Buffer.byteLength(html)) : pageFactsIn(visit)!;
    const now = readingOf(html, isFirm ? { ...about, phones: [], register: [] } : about, { description, h1: counts.h1 });
    const elements = old.elements.map((one) => (one.key === "price" ? now.elements.find(({ key }) => key === "price")! : one));
    await storeFacts(row.id, { ...row.facts, reading: { ...old, pricesRead: now.pricesRead, offers: now.offers, prices: now.prices, elements } });
  }
  const files = rows.find(({ kind, address }) => kind === "content" && address === "files");
  if (!files) return;
  const { held, isGone } = await filesHeld(runId, pages);
  if (!isGone) await storeFacts(files.id, { ...files.facts, ...held });
}

async function again(siteId: string, runId: string) {
  await db.transaction(async (tx) => {
    // Two processes take one run in turns, so that no finding is written twice.
    await tx.select({ id: run.id }).from(run).where(eq(run.id, runId)).for("no key update");
    await readPricesAgain(siteId, runId);
    for (const judge of [() => judgedAccess(siteId, runId), () => judgedOutside("index", siteId, runId), () => judgedOutside("candidate", siteId, runId), () => judgedContent("understanding", siteId, runId), () => judgedContent("citation", siteId, runId)]) {
      // A stage the run never read has no findings to replace.
      const store = await judge().catch((error: unknown) => {
        if (error instanceof StepError) return null;
        throw error;
      });
      await store?.(tx);
    }
  });
}

/** Whether a page of this run was read before prices were read as they are today. */
export const isReadOld = async (runId: string) => (await probes(runId, "content", "firm_content")).some((row) => {
  const reading = readingIn(row);
  return !!reading && reading.pricesRead !== PRICES_READ;
});

/** In this process they wait in line, so that they never hold every connection while each needs one more. */
let line: Promise<unknown> = Promise.resolve();
/** Who asks for a run while it is read waits for that reading, not for one more of the same. */
const reading = new Map<string, Promise<void>>();
export function readAgain(siteId: string, runId: string) {
  const waited = reading.get(runId);
  if (waited) return waited;
  const mine = line.then(() => again(siteId, runId)).finally(() => reading.delete(runId));
  reading.set(runId, mine);
  line = mine.catch(() => {});
  return mine;
}
