import { isHeld } from "@/platform/db/google-schema";
import { and, eq, gt, inArray, notInArray } from "drizzle-orm";
import type { Result } from "@/platform/auth/access";
import { endExpiredSignIns, linkHolds, revokeLink } from "@/platform/auth/connect-link";
import { db } from "@/platform/db/client";
import { type GoogleCandidate, type GoogleFacts, type GoogleKind, GOOGLE_KINDS, googleGrant, googleSource, site, siteSource } from "@/platform/db/schema";
import { GoogleError, listProperties, listSites, oauthClient, readProperty, refreshedToken, serviceAccount, serviceToken, WATCH_MS, webAddresses } from "@/platform/providers/google";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { type Address, gscFit, measures } from "./match";
import { planRead } from "./plan";

/** The dates of Search Console are Pacific, whatever the site's zone is. */
const GSC_ZONE = "America/Los_Angeles";
/** Stream addresses are asked for every visible property on every look; kept this long for the list, never for a check. */
const STREAMS_MS = 5 * 60_000;
const streams = new Map<string, { at: number; addresses: string[] }>();

async function listedAddresses(key: string, token: string, property: string) {
  const kept = streams.get(key);
  if (kept && Date.now() - kept.at < STREAMS_MS) return kept.addresses;
  const addresses = await webAddresses(token, property);
  for (const [other, { at }] of streams) if (Date.now() - at >= STREAMS_MS) streams.delete(other);
  streams.set(key, { at: Date.now(), addresses });
  return addresses;
}

const binding = (grantId: string, siteId: string) => ({ table: "google_grant", row: grantId, field: "sealed_token", context: [siteId] });
const once = <T>(work: () => Promise<T>) => {
  let done: Promise<T> | undefined;
  return () => (done ??= work());
};
const codeOf = (error: unknown) => {
  if (error instanceof GoogleError) return error;
  throw error;
};

export async function tokenOf(siteId: string, grantId: string | null) {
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
      .flatMap((property) => {
        const fit = gscFit(property, address);
        return fit ? [{ property, name: property.replace(/^sc-domain:/, ""), ...fit }] : [];
      })
      .sort((a, b) => a.rank - b.rank)
      .map(({ property, name, matches }) => ({ property, name, matches }));
  });
  /** Every property the access sees, those of the site first. */
  const ga4 = once(async (): Promise<GoogleCandidate[]> => {
    const access = await token();
    const all = await listProperties(access);
    const found: GoogleCandidate[] = [];
    for (let from = 0; from < all.length; from += 10) found.push(...(await Promise.all(all.slice(from, from + 10).map(async (one) => ({ ...one, matches: measures(await listedAddresses(`${siteId}:${grantId}:${one.property}`, access, one.property), address) })))));
    return found.sort((a, b) => Number(b.matches) - Number(a.matches));
  });
  return { gsc, ga4, token };
}
type View = ReturnType<typeof viewOf>;

/**
 * What is offered to choose from: of a member's own account everything; of the address shared by all sites, and of an
 * account of somebody outside the team, only what is the site's.
 */
const offered = (kind: GoogleKind, seen: GoogleCandidate[], isMembers: boolean) => (isMembers || kind === "gsc" ? seen : seen.filter(({ matches }) => matches));

/**
 * One chosen property, asked about by itself. A GA4 property is read directly, as the list of an address may be cut; only
 * Google's refusal says there is no access. Null: Search Console does not list it.
 */
async function lookAt(view: View, address: Address, kind: GoogleKind, property: string): Promise<{ candidate: GoogleCandidate; timeZone: string } | null> {
  if (kind === "gsc") {
    const candidate = (await view.gsc()).find((one) => one.property === property);
    return candidate ? { candidate, timeZone: GSC_ZONE } : null;
  }
  const token = await view.token();
  const [{ name, timeZone }, addresses] = await Promise.all([readProperty(token, property), webAddresses(token, property)]);
  return { candidate: { property, name, matches: measures(addresses, address) }, timeZone };
}

async function siteOf(siteId: string) {
  const [found] = await db.select({ host: site.host, basePath: site.basePath, displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId));
  return found ?? null;
}


export async function stateOf(siteId: string) {
  const [sources, states, grants] = await Promise.all([
    db.select().from(googleSource).where(eq(googleSource.siteId, siteId)),
    db.select().from(siteSource).where(and(eq(siteSource.siteId, siteId), inArray(siteSource.kind, [...GOOGLE_KINDS]))),
    db.select({ id: googleGrant.id, email: googleGrant.email, linkId: googleGrant.linkId }).from(googleGrant).where(eq(googleGrant.siteId, siteId)),
  ]);
  return GOOGLE_KINDS.map((kind) => {
    const row = sources.find((one) => one.kind === kind);
    const status = states.find((one) => one.kind === kind);
    const grant = grants.find(({ id }) => id === (row?.grantId ?? row?.facts.grant));
    return { kind, row, state: status?.state ?? ("not_connected" as const), code: status?.lastErrorCode ?? null, email: grant?.email ?? null, linkId: grant?.linkId ?? null };
  });
}

type State = (typeof siteSource.$inferSelect)["state"];
type Change = { source?: Partial<typeof googleSource.$inferInsert>; state?: State; code?: string | null };

/**
 * The one writer of a source: the row is locked and read again, so that a person who chose, skipped or disconnected while
 * Google was asked is not overruled. `change` returns null to leave it. `link`: whoever writes has only this connect link.
 */
async function write(siteId: string, kind: GoogleKind, change: (row: typeof googleSource.$inferSelect, state: State) => Change | null, link?: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (link && !(await linkHolds(tx, link, siteId))) return false;
    await tx.insert(googleSource).values({ siteId, kind }).onConflictDoNothing();
    const [row] = await tx.select().from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind))).for("update");
    const [status] = await tx.select().from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind)));
    const next = change(row, status?.state ?? "not_connected");
    if (!next) return false;
    // What can be read now is read now: a source that was not connected, or lost its access, has a gap.
    if (next.state === "connected" && status?.state !== "connected") await planRead(tx, siteId, new Date());
    if (next.source) await tx.update(googleSource).set(next.source).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));
    const values = { state: next.state ?? status?.state ?? "not_connected", lastErrorCode: next.code === undefined ? (status?.lastErrorCode ?? null) : next.code };
    await tx.insert(siteSource).values({ siteId, kind, ...values }).onConflictDoUpdate({ target: [siteSource.siteId, siteSource.kind], set: values });
    return true;
  });
}

/** Drops the tokens nothing reads with and nothing waits for. */
async function pruneGrants(siteId: string) {
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(googleSource).where(eq(googleSource.siteId, siteId)).for("update");
    const kept = rows.flatMap(({ grantId, facts }) => [grantId, facts.grant].filter((id) => !!id) as string[]);
    await tx.delete(googleGrant).where(and(eq(googleGrant.siteId, siteId), kept.length ? notInArray(googleGrant.id, kept) : undefined));
  });
}

type Looked = NonNullable<Awaited<ReturnType<typeof lookAt>>>;
const now = () => new Date().toISOString();
/** The source as connected to this property; nothing of the candidates stays. */
const connected = ({ candidate, timeZone }: Looked, grantId: string | null, by: string | null) => ({
  property: candidate.property,
  name: candidate.name,
  grantId,
  timeZone,
  confirmedAt: new Date(),
  confirmedBy: by,
  watchUntil: null,
  facts: { matches: candidate.matches, checkedAt: now() } satisfies GoogleFacts,
});
const watch = () => ({ watchUntil: new Date(Date.now() + WATCH_MS) });

/**
 * Looks at Google for a site. Nothing is connected here: a source that waits only learns what can be chosen, and a member
 * confirms it. A connected one is looked at when a person opens the page (`opened`) or a changed key queued it
 * (`watchUntil`). Nobody retries a signed-in access that was refused. `link`: the owner looks through a connect link, also at
 * a source the team skipped meanwhile; it stays skipped until it is connected, so that the team's own steps do not go back.
 */
export async function checkSite(siteId: string, { opened, link }: { opened: boolean; link?: string }) {
  const address = await siteOf(siteId);
  if (!address) return;
  const [account, client] = await Promise.all([serviceAccount(), oauthClient()]);
  const sources = await stateOf(siteId);
  if (!account && !client && sources.every(({ row }) => !row?.property)) return;
  const views = new Map<string | null, View>();
  const view = (grantId: string | null) => views.get(grantId) ?? views.set(grantId, viewOf(siteId, address, grantId)).get(grantId)!;

  for (const { kind, row, state, linkId } of sources) {
    if (link ? state === "connected" : state === "skipped") continue;
    if (row?.property) {
      const queued = !!row.watchUntil && row.watchUntil > new Date();
      if ((!opened && state === "connected" && !queued) || (row.grantId && state === "needs_attention")) continue;
      let looked: Looked | null = null;
      let refused: string | null = null;
      let failed: string | null = null;
      try {
        looked = await lookAt(view(row.grantId), address, kind, row.property);
        if (!looked) refused = "google_no_access";
      } catch (error) {
        const { auth, code } = codeOf(error);
        // A passing trouble says nothing about the access: the state stays, the failed check is told.
        if (auth) refused = code;
        else failed = code;
      }
      await write(siteId, kind, (current, was) => {
        if (current.property !== row.property || was === "skipped") return null;
        if (looked) return { source: { name: looked.candidate.name, watchUntil: null, facts: { matches: looked.candidate.matches, checkedAt: now() } }, state: "connected", code: null };
        if (failed) return { source: { facts: { ...current.facts, code: failed, checkedAt: now() } } };
        // An address source that broke is watched, so that access given back is noticed with the page closed.
        const broke = was === "connected" && !current.grantId;
        return { source: { facts: { ...current.facts, code: null, checkedAt: now() }, ...(broke ? watch() : was === "connected" && { watchUntil: null }) }, state: "needs_attention", code: refused };
      }, link);
      continue;
    }
    const grantId = row?.facts.grant ?? null;
    // A signed-in way without anybody signed in has nothing to look with.
    if (!grantId && !account) continue;
    // Somebody of the team signed in and chooses: their account is not the owner's to look with.
    if (link && grantId && linkId !== link) continue;
    let seen: GoogleCandidate[] = [];
    let code: string | null = null;
    try {
      seen = offered(kind, await view(grantId)[kind](), grantId !== null && linkId === null);
    } catch (error) {
      code = codeOf(error).code;
    }
    // A sign-in that was withdrawn before anything was chosen is not asked again.
    const dead = grantId !== null && code === "google_revoked";
    const found = seen.some(({ matches }) => matches);
    await write(siteId, kind, (current, was) => {
      if (current.property || current.facts.grant !== (grantId ?? undefined) || (was === "skipped" && !link)) return null;
      const wanted = opened && !current.facts.disconnected && was !== "skipped";
      return { source: { facts: { ...current.facts, ...(dead && { grant: undefined }), seen, code, checkedAt: now() }, ...(found ? { watchUntil: null } : wanted && watch()) }, ...(was !== "skipped" && { state: "not_connected", code: null }) };
    }, link);
  }
  await pruneGrants(siteId);
}

/** The hourly job: the sites where access was asked for, lost or has to be checked again. */
export async function watchGoogle(at = new Date()) {
  await endExpiredSignIns(at);
  const due = await db.selectDistinct({ siteId: googleSource.siteId }).from(googleSource).where(gt(googleSource.watchUntil, at));
  for (const { siteId } of due) await checkSite(siteId, { opened: false }).catch((error: unknown) => console.error(`google access not checked: ${error instanceof Error ? error.name : "error"}`));
}

export type Choice = { property: string } | { number: string };

/**
 * A person presses Connect. The property is read from Google again, so that only what the access really sees is stored.
 * `by`: a member, or whoever holds a connect link: that person gives a source its first property, one that is the site's,
 * with their own account or the shared address. A property of another site is refused as one that does not exist.
 */
export async function chooseProperty(siteId: string, kind: GoogleKind, choice: Choice, by: string | { link: string }): Promise<Result | { ok: false; error: "google_failed"; detail: string }> {
  const address = await siteOf(siteId);
  if (!address) return { ok: false, error: "site_gone" };
  const link = typeof by === "string" ? undefined : by.link;
  let property: string;
  if ("number" in choice) {
    const typed = choice.number.trim();
    if (/^G-/i.test(typed)) return { ok: false, error: "google_measurement_id" };
    if (kind !== "ga4" || !/^\d{3,20}$/.test(typed)) return { ok: false, error: "google_property_number" };
    property = `properties/${typed}`;
  } else property = choice.property;
  // It becomes a path of a request to Google, so the browser's word is not taken for its shape.
  if (kind === "ga4" && !/^properties\/\d{3,20}$/.test(property)) return { ok: false, error: "google_property_unseen" };

  const source = (await stateOf(siteId)).find((one) => one.kind === kind)!;
  const waiting = source.row?.facts.grant;
  const ways = [...(waiting && (!link || source.linkId === link) ? [waiting] : []), ...((await serviceAccount()) ? [null] : [])];
  if (!ways.length) return { ok: false, error: "google_failed", detail: "not_connected" };
  let failed: string | null = null;
  for (const grantId of ways) {
    const view = viewOf(siteId, address, grantId);
    try {
      const looked = await lookAt(view, address, kind, property);
      // Of an account of somebody outside the team only what is the site's can be chosen, whoever chooses.
      const outsiders = !!link || (grantId !== null && source.linkId !== null);
      if (!looked || (outsiders && kind === "ga4" && !looked.candidate.matches)) continue;
      const written = await write(siteId, kind, (current) => (link && current.property ? null : { source: connected(looked, grantId, typeof by === "string" ? by : null), state: "connected", code: null }), link);
      if (!written) return { ok: false, error: "link_closed" };
      await pruneGrants(siteId);
      return { ok: true };
    } catch (error) {
      const { code } = codeOf(error);
      // Google refusing one property only says this way does not see it.
      if (code !== "google_no_access") failed = code;
    }
  }
  if (failed) return { ok: false, error: "google_failed", detail: failed };
  return { ok: false, error: kind === "gsc" ? "google_property_elsewhere" : "google_property_unseen" };
}

const NOTHING = { grantId: null, property: null, name: null, timeZone: null, confirmedAt: null, confirmedBy: null, watchUntil: null };

/** Our token and what was seen are deleted; the person takes the access back in Google, if they want to. */
export async function disconnect(siteId: string, kind: GoogleKind) {
  let byLink = false;
  await write(siteId, kind, (row) => {
    byLink = !!row.property && row.confirmedBy === null;
    return row.property ? { source: { ...NOTHING, facts: { disconnected: true } }, state: "not_connected", code: null } : null;
  });
  // Whoever chose it still has the link and could choose it again.
  if (byLink) await revokeLink(siteId);
  await pruneGrants(siteId);
}

/** `broken`: one source that needs attention may be skipped too; skipping the whole step leaves it. */
export async function skip(siteId: string, kinds: readonly GoogleKind[] = GOOGLE_KINDS, broken = false) {
  for (const kind of kinds) await write(siteId, kind, (row, state) => (row.property && !(broken && state === "needs_attention") ? null : { source: { ...NOTHING, facts: {} }, state: "skipped", code: null }));
  await pruneGrants(siteId);
}

/** A skipped source is wanted after all. */
export const unskip = (siteId: string, kind: GoogleKind) => write(siteId, kind, (_, state) => (state === "skipped" ? { state: "not_connected" } : null));

/**
 * Somebody signed in for this site. A source that lost its access takes the new one when it sees the same property, and says
 * so when it does not; a source without a property waits for a choice. `link`: it was somebody with this connect link.
 */
export async function signedInAccount(siteId: string, account: { email: string; refreshToken: string }, link?: string) {
  const address = await siteOf(siteId);
  if (!address) return;
  const id = crypto.randomUUID();
  await db.insert(googleGrant).values({ id, siteId, email: account.email, sealedToken: encryptSecret(account.refreshToken, binding(id, siteId)), linkId: link });
  const view = viewOf(siteId, address, id);
  for (const { kind, row, state } of await stateOf(siteId)) {
    if (row?.property) {
      if (state !== "needs_attention") continue;
      let looked: Looked | null = null;
      let code: string | null = null;
      try {
        looked = await lookAt(view, address, kind, row.property);
      } catch (error) {
        const failed = codeOf(error).code;
        if (failed !== "google_no_access") code = failed;
      }
      await write(siteId, kind, (current) => {
        if (current.property !== row.property) return null;
        if (looked) return { source: { grantId: id, watchUntil: null, facts: { matches: looked.candidate.matches, checkedAt: now() } }, state: "connected", code: null };
        return { source: { facts: { ...current.facts, lacks: code ? undefined : account.email, code, checkedAt: now() } } };
      }, link);
      continue;
    }
    let seen: GoogleCandidate[] = [];
    let code: string | null = null;
    try {
      seen = offered(kind, await view[kind](), !link);
    } catch (error) {
      code = codeOf(error).code;
    }
    await write(siteId, kind, (current, was) => (current.property ? null : { source: { facts: { grant: id, seen, code, checkedAt: now() } }, state: link ? was : "not_connected", code: null }), link);
  }
  await pruneGrants(siteId);
}

export { isHeld };
