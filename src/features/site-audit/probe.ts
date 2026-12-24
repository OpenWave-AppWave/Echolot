import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, sql } from "drizzle-orm";
import { problemOf, visibleText } from "@/lib/html";
import { storable } from "@/lib/storable";
import { siteAddress } from "@/lib/site-address";
import { wordCount } from "@/lib/text";
import type { Tx } from "@/platform/db/client";
import { page, type ProbeKind, rawResponse, siteProbe } from "@/platform/db/schema";
import { type OwnReading, packedAnswer } from "@/platform/net/visit-website";
import { recordSiteChange } from "@/platform/runs/events";
import { directivesIn, type PageFacts, pageFacts } from "./page-facts";

/** What is kept of one request besides the raw answer, so that a screen does not unpack megabytes. */
export type ProbeFacts = { /** The whole address that was asked for. */ asked?: string; page: PageFacts | null; challenge: boolean; headers: Record<string, string>; hops: { address: string; status: number }[]; bytes: number };
/** The headers W2 names, and what tells a challenge from a page. */
const HEADERS = ["link", "vary", "x-robots-tag", "server", "cf-ray", "cf-mitigated", "content-type"];
const REFUSALS = [401, 403, 407, 429, 451];

export function factsOf({ answer }: OwnReading, host: string): ProbeFacts {
  if (!answer) return { page: null, challenge: false, headers: {}, hops: [], bytes: 0 };
  const { asked, status, text, address, hops } = answer;
  const headers = Object.fromEntries(HEADERS.flatMap((name) => (answer.headers[name] ? [[name, [answer.headers[name]].flat().join(", ").slice(0, 2000)]] : [])));
  const seen = visibleText(text);
  // A challenge is one whatever its status; a plain refusal says so by its status.
  const challenge = headers["cf-mitigated"] === "challenge" || problemOf(REFUSALS.includes(status) ? 200 : status, seen, wordCount(seen)) === "reader_refused";
  const bytes = Buffer.byteLength(text);
  // An address that leads to another website says nothing about this one.
  const isPage = status === 200 && !challenge && siteAddress(address)?.host === host && /html/i.test(headers["content-type"] ?? "html");
  const facts = isPage ? pageFacts(text, address, bytes) : null;
  const found: ProbeFacts = { asked, page: facts && { ...facts, directives: [...facts.directives, ...directivesIn(headers["x-robots-tag"])] }, challenge, headers, hops, bytes };
  // Text that was cut may end in half a sign, which the database refuses.
  return JSON.parse(JSON.stringify(found), storable) as ProbeFacts;
}
/** What a look reports. Its answer is kept as the proof of a change, and of nothing else: some websites differ at every visit. */
const told = ({ title, description, canonical, amounts }: PageFacts) => ({ title, description, canonical, amounts });

type Where = { siteId: string; runId: string };
type Probe = { kind: ProbeKind; address: string; agent?: string; pageId?: string | null };
/** Stores one request. A look keeps the answer and what it says only when that is something else than the last time. */
export async function keepProbe(tx: Tx, { siteId, runId }: Where, probe: Probe, { answer, error }: OwnReading, facts: Record<string, unknown>, packed: Awaited<ReturnType<typeof packedAnswer>> | null, isLook = false) {
  const at = answer?.at ?? new Date();
  const now = probe.kind === "page" && !probe.agent && probe.pageId ? (facts as ProbeFacts).page : null;
  const before = now && (await pageBefore(tx, probe.pageId!, at));
  const isSame = isLook && !!before && isDeepStrictEqual(told(before), told(now));
  const [raw] = packed && !isSame ? await tx.insert(rawResponse).values({ siteId, ...packed }).returning({ id: rawResponse.id }) : [];
  await tx.insert(siteProbe).values({ siteId, runId, ...probe, finalAddress: answer?.address ?? null, statusCode: answer?.status ?? null, problem: error?.code ?? null, facts: isSame ? {} : facts, rawResponseId: raw?.id, at });
  if (!now || !before) return;
  for (const field of ["title", "description", "canonical"] as const) if (before[field]?.replace(/\s+/g, " ").replace(/&nbsp;/g, " ") !== now[field]?.replace(/\s+/g, " ")) await recordSiteChange(tx, { siteId, pageId: probe.pageId, at, field, before: before[field], after: now[field], planned: false }, runId);
  const [gone, came] = [before.amounts.filter((one) => !now.amounts.includes(one)), now.amounts.filter((one) => !before.amounts.includes(one))];
  if (gone.length || came.length) await recordSiteChange(tx, { siteId, pageId: probe.pageId, at, field: "price", before: gone.join(", ") || null, after: came.join(", ") || null, planned: false }, runId);
}

/** What the page said the last time it was read. The lock keeps two runs from recording one change twice. */
async function pageBefore(tx: Tx, pageId: string, at: Date): Promise<PageFacts | null> {
  await tx.select({ id: page.id }).from(page).where(eq(page.id, pageId)).for("no key update");
  const [last] = await tx
    .select({ facts: siteProbe.facts, at: siteProbe.at })
    .from(siteProbe)
    .where(and(eq(siteProbe.pageId, pageId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), sql`${siteProbe.facts}->>'page' is not null`))
    .orderBy(desc(siteProbe.at))
    .limit(1);
  // One that was read earlier and is stored later changes nothing.
  return last && last.at < at ? (last.facts as ProbeFacts).page : null;
}
