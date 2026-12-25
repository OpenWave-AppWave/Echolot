import { and, eq, gt, inArray, isNull, notInArray, or } from "drizzle-orm";
import type { Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { type GoogleCandidate, type GoogleFacts, type GoogleKind, GOOGLE_KINDS, googleGrant, googleSource, site, siteSource } from "@/platform/db/schema";
import { GoogleError, listProperties, listSites, oauthClient, propertyTimeZone, refreshedToken, serviceAccount, serviceToken, WATCH_MS, webAddresses } from "@/platform/providers/google";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { type Address, gscRank, measures } from "./match";

/** The dates of Search Console are Pacific, whatever the site's zone is. */
const GSC_ZONE = "America/Los_Angeles";

const binding = (grantId: string, siteId: string) => ({ table: "google_grant", row: grantId, field: "sealed_token", context: [siteId] });
const once = <T>(work: () => Promise<T>) => {
  let done: Promise<T> | undefined;
  return () => (done ??= work());
};
const codeOf = (error: unknown) => {
  if (error instanceof GoogleError) return error;
  throw error;
};

async function tokenOf(siteId: string, grantId: string | null) {
  if (!grantId) {
    const account = await serviceAccount();
    if (!account) throw new GoogleError("not_connected");
    return serviceToken(account);
  }
  const [client, [grant]] = await Promise.all([oauthClient(), db.select().from(googleGrant).where(and(eq(googleGrant.id, grantId), eq(googleGrant.siteId, siteId)))]);
  if (!client || !grant) throw new GoogleError("not_connected");
  return refreshedToken(client, decryptSecret(grant.sealedToken, binding(grant.id, siteId)));
}

/** What one access sees for a site, asked once. */
function viewOf(siteId: string, address: Address, grantId: string | null) {
  const token = once(() => tokenOf(siteId, grantId));
  const gsc = once(async (): Promise<GoogleCandidate[]> => {
    const sites = await listSites(await token());
    return sites
      .map((property) => ({ property, rank: gscRank(property, address) }))
      .filter((one) => one.rank !== null)
      .sort((a, b) => a.rank! - b.rank!)
      .map(({ property }) => ({ property, name: property.replace(/^sc-domain:/, ""), matches: true }));
  });
  /** Every property the access sees, those of the site first. */
  const ga4 = once(async (): Promise<GoogleCandidate[]> => {
    const access = await token();
    const all = await listProperties(access);
    const found: GoogleCandidate[] = [];
    // shortcut: the addresses of every visible property are read on each look; keep them when one address sees hundreds.
    for (let from = 0; from < all.length; from += 10) found.push(...(await Promise.all(all.slice(from, from + 10).map(async (one) => ({ ...one, matches: measures(await webAddresses(access, one.property), address) })))));
    return found.sort((a, b) => Number(b.matches) - Number(a.matches));
  });
  return { gsc, ga4, token };
}
type View = ReturnType<typeof viewOf>;

/** What is offered to choose from: of the shared address only what is the site's, of a signed-in account everything. */
const offered = (seen: GoogleCandidate[], grantId: string | null) => (grantId ? seen : seen.filter(({ matches }) => matches));

async function siteOf(siteId: string) {
  const [found] = await db.select({ host: site.host, basePath: site.basePath }).from(site).where(eq(site.id, siteId));
  return found ?? null;
}

export async function stateOf(siteId: string) {
  const [sources, states, grants] = await Promise.all([
    db.select().from(googleSource).where(eq(googleSource.siteId, siteId)),
    db.select().from(siteSource).where(and(eq(siteSource.siteId, siteId), inArray(siteSource.kind, [...GOOGLE_KINDS]))),
    db.select({ id: googleGrant.id, email: googleGrant.email }).from(googleGrant).where(eq(googleGrant.siteId, siteId)),
  ]);
  return GOOGLE_KINDS.map((kind) => {
    const row = sources.find((one) => one.kind === kind);
    const status = states.find((one) => one.kind === kind);
    return { kind, row, state: status?.state ?? ("not_connected" as const), code: status?.lastErrorCode ?? null, email: grants.find((grant) => grant.id === (row?.grantId ?? row?.facts.grant))?.email ?? null };
  });
}

type State = (typeof siteSource.$inferSelect)["state"];
type Change = { source?: Partial<typeof googleSource.$inferInsert>; state?: State; code?: string | null };

/**
 * The one writer of a source: the row is locked and read again, so that a person who chose, skipped or disconnected while
 * Google was asked is not overruled. `change` returns null to leave it.
 */
async function write(siteId: string, kind: GoogleKind, change: (row: typeof googleSource.$inferSelect, state: State) => Change | null, tx?: Tx): Promise<boolean> {
  const work = async (tx: Tx) => {
    await tx.insert(googleSource).values({ siteId, kind }).onConflictDoNothing();
    const [row] = await tx.select().from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind))).for("update");
    const [status] = await tx.select().from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind)));
    const next = change(row, status?.state ?? "not_connected");
    if (!next) return false;
    if (next.source) await tx.update(googleSource).set(next.source).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));
    const values = { state: next.state ?? status?.state ?? "not_connected", lastErrorCode: next.code === undefined ? (status?.lastErrorCode ?? null) : next.code };
    await tx.insert(siteSource).values({ siteId, kind, ...values }).onConflictDoUpdate({ target: [siteSource.siteId, siteSource.kind], set: values });
    return true;
  };
  return tx ? work(tx) : db.transaction(work);
}

/** Drops the tokens nothing reads with and nothing waits for. */
async function pruneGrants(siteId: string) {
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(googleSource).where(eq(googleSource.siteId, siteId)).for("update");
    const kept = rows.flatMap(({ grantId, facts }) => [grantId, facts.grant].filter((id) => !!id) as string[]);
    await tx.delete(googleGrant).where(and(eq(googleGrant.siteId, siteId), kept.length ? notInArray(googleGrant.id, kept) : undefined));
  });
}

type Taken = { kind: GoogleKind; candidate: GoogleCandidate; grantId: string | null; view: View; by: string | null };
/** The source as connected to this property. */
async function connected({ kind, candidate, grantId, view, by }: Taken) {
  return {
    source: {
      property: candidate.property,
      name: candidate.name,
      grantId,
      timeZone: kind === "gsc" ? GSC_ZONE : await propertyTimeZone(await view.token(), candidate.property),
      confirmedAt: new Date(),
      confirmedBy: by,
    },
    state: "connected" as const,
    code: null,
    facts: { matches: candidate.matches, checkedAt: new Date().toISOString() } satisfies GoogleFacts,
  };
}

/**
 * Looks at Google for a site: a source that waits finds what can be chosen, and takes the only property that fits when it
 * comes from the shared address; a connected one is looked at only when a person opens the page (`opened`). Nobody retries
 * a signed-in access that was refused.
 */
export async function checkSite(siteId: string, { opened }: { opened: boolean }) {
  const address = await siteOf(siteId);
  if (!address) return;
  const [account, client] = await Promise.all([serviceAccount(), oauthClient()]);
  const sources = await stateOf(siteId);
  if (!account && !client && sources.every(({ row }) => !row?.property)) return;
  const views = new Map<string | null, View>();
  const view = (grantId: string | null) => views.get(grantId) ?? views.set(grantId, viewOf(siteId, address, grantId)).get(grantId)!;
  const watch = () => ({ watchUntil: new Date(Date.now() + WATCH_MS) });

  for (const { kind, row, state } of sources) {
    if (state === "skipped") continue;
    if (row?.property) {
      if ((!opened && state === "connected") || (row.grantId && state === "needs_attention")) continue;
      let found: { state: State; code: string | null } | null = null;
      try {
        const sees = (await view(row.grantId)[kind]()).some(({ property }) => property === row.property);
        found = sees ? { state: "connected", code: null } : { state: "needs_attention", code: "google_no_access" };
      } catch (error) {
        const { auth, code } = codeOf(error);
        // A passing trouble says nothing about the access.
        if (auth) found = { state: "needs_attention", code };
      }
      if (found) await write(siteId, kind, (now, was) => (now.property === row.property && was !== "skipped" ? found : null));
      continue;
    }
    const grantId = row?.facts.grant ?? null;
    // A signed-in way without anybody signed in has nothing to look with.
    if (!grantId && !account) continue;
    let seen: GoogleCandidate[] = [];
    let code: string | null = null;
    let take: Awaited<ReturnType<typeof connected>> | null = null;
    try {
      seen = offered(await view(grantId)[kind](), grantId);
      const only = kind === "gsc" || seen.length === 1 ? seen[0] : undefined;
      if (only && !grantId && !row?.facts.manual) take = await connected({ kind, candidate: only, grantId: null, view: view(null), by: null });
    } catch (error) {
      code = codeOf(error).code;
    }
    // A sign-in that was withdrawn before anything was chosen is not asked again.
    const dead = grantId !== null && code === "google_revoked";
    await write(siteId, kind, (now, was) => {
      if (now.property || was === "skipped") return null;
      const manual = now.facts.manual;
      if (take && !manual && !now.facts.grant) return { source: { ...take.source, watchUntil: null, facts: { ...take.facts, seen } }, state: take.state, code: null };
      return { source: { facts: { ...now.facts, ...(dead && { grant: undefined }), seen, code, checkedAt: new Date().toISOString() }, ...(opened && !manual && watch()) }, state: "not_connected", code: null };
    });
  }
  await pruneGrants(siteId);
}

/** The hourly job: the sites somebody asked access for in the last days. */
export async function watchGoogle(now = new Date()) {
  const due = await db
    .selectDistinct({ siteId: googleSource.siteId })
    .from(googleSource)
    .innerJoin(siteSource, and(eq(siteSource.siteId, googleSource.siteId), eq(siteSource.kind, googleSource.kind)))
    .where(and(gt(googleSource.watchUntil, now), or(isNull(googleSource.property), eq(siteSource.state, "needs_attention"))));
  for (const { siteId } of due) await checkSite(siteId, { opened: false }).catch((error: unknown) => console.error(`google access not checked: ${error instanceof Error ? error.name : "error"}`));
}

export type Choice = { property: string } | { number: string };

/** A person confirms a property. It is read from Google again, so that only what the access really sees is stored. */
export async function chooseProperty(siteId: string, kind: GoogleKind, choice: Choice, by: string): Promise<Result | { ok: false; error: "google_failed"; detail: string }> {
  const address = await siteOf(siteId);
  if (!address) return { ok: false, error: "site_gone" };
  let property: string;
  if ("number" in choice) {
    const typed = choice.number.trim();
    if (/^G-/i.test(typed)) return { ok: false, error: "google_measurement_id" };
    if (kind !== "ga4" || !/^\d{3,20}$/.test(typed)) return { ok: false, error: "google_property_number" };
    property = `properties/${typed}`;
  } else property = choice.property;

  const source = (await stateOf(siteId)).find((one) => one.kind === kind)!;
  const ways = [...(source.row?.facts.grant ? [source.row.facts.grant] : []), ...((await serviceAccount()) ? [null] : [])];
  if (!ways.length) return { ok: false, error: "google_failed", detail: "not_connected" };
  let failed: string | null = null;
  for (const grantId of ways) {
    const view = viewOf(siteId, address, grantId);
    try {
      const candidate = (await view[kind]()).find((one) => one.property === property);
      if (!candidate) continue;
      const take = await connected({ kind, candidate, grantId, view, by });
      await write(siteId, kind, (now) => ({ source: { ...take.source, watchUntil: null, facts: { ...take.facts, seen: now.facts.seen } }, state: take.state, code: null }));
      await pruneGrants(siteId);
      return { ok: true };
    } catch (error) {
      failed = codeOf(error).code;
    }
  }
  if (failed) return { ok: false, error: "google_failed", detail: failed };
  return { ok: false, error: kind === "gsc" ? "google_property_elsewhere" : "google_property_unseen" };
}

const NOTHING = { grantId: null, property: null, name: null, timeZone: null, confirmedAt: null, confirmedBy: null, watchUntil: null };

/** Our token is deleted; the person takes the access back in Google, if they want to. What was collected stays. */
export async function disconnect(siteId: string, kind: GoogleKind) {
  await write(siteId, kind, (row) => // What the shared address saw stays to be chosen again; what a signed-in account saw goes with its token.
  (row.property ? { source: { ...NOTHING, facts: { manual: true, seen: row.grantId ? [] : row.facts.seen } }, state: "not_connected", code: null } : null));
  await pruneGrants(siteId);
}

export async function skip(siteId: string, kinds: readonly GoogleKind[] = GOOGLE_KINDS) {
  for (const kind of kinds) await write(siteId, kind, (row) => (row.property ? null : { source: { watchUntil: null, facts: {} }, state: "skipped", code: null }));
  await pruneGrants(siteId);
}

/** A skipped source is wanted after all. */
export const unskip = (siteId: string, kind: GoogleKind) => write(siteId, kind, (_, state) => (state === "skipped" ? { state: "not_connected" } : null));

/**
 * Somebody signed in for this site. A source that lost its access takes the new one when it sees the same property; a source
 * without one waits for a choice.
 */
export async function signedInAccount(siteId: string, account: { email: string; refreshToken: string }) {
  const address = await siteOf(siteId);
  if (!address) return;
  const id = crypto.randomUUID();
  await db.insert(googleGrant).values({ id, siteId, email: account.email, sealedToken: encryptSecret(account.refreshToken, binding(id, siteId)) });
  const view = viewOf(siteId, address, id);
  for (const { kind, row, state } of await stateOf(siteId)) {
    if (row?.property && state !== "needs_attention") continue;
    let seen: GoogleCandidate[] = [];
    let code: string | null = null;
    try {
      seen = await view[kind]();
    } catch (error) {
      code = codeOf(error).code;
    }
    await write(siteId, kind, (now) => {
      if (now.property) return seen.some(({ property }) => property === now.property) ? { source: { grantId: id, watchUntil: null }, state: "connected", code: null } : null;
      return { source: { facts: { ...now.facts, grant: id, seen, code, checkedAt: new Date().toISOString() } }, state: "not_connected", code: null };
    });
  }
  await pruneGrants(siteId);
}
