import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { bingSource, finding, googleSource, guideStep, indexNow, logAlive, logDay, logSource, panelConfirmation, run, runStep, site, siteSource, type SourceKind, user } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { checkLogin, currentLogin } from "@/platform/providers/dataforseo";
import { googleConnection, oauthClient } from "@/platform/providers/google";
import { checkKey, current } from "@/platform/providers/openrouter";
import { type Facts, GUIDES, type GuideKey, INSTANCE_GUIDES } from "./types";

export const isInstance = (guide: GuideKey) => (INSTANCE_GUIDES as readonly GuideKey[]).includes(guide);

export async function factsOf(siteId: string, listingFound: boolean): Promise<Facts> {
  const newestJudged = db.select({ id: run.id }).from(run).innerJoin(runStep, and(eq(runStep.runId, run.id), eq(runStep.key, "judge_access"), eq(runStep.status, "done"))).where(eq(run.siteId, siteId)).orderBy(desc(run.createdAt)).limit(1);
  const [[about], [behind], google] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    // An audit stores this finding only for a website that answers through Cloudflare. An older audit says nothing of today's host.
    db.select({ id: finding.id }).from(finding).where(and(inArray(finding.runId, newestJudged), eq(finding.code, "cloudflare_training"))).limit(1),
    googleConnection(),
  ]);
  return {
    address: about.displayUrl,
    host: about.host,
    account: google.account.name,
    platform: about.platform,
    behindCloudflare: !!behind,
    // The same rule as for reading Google Maps (`search/place.ts`).
    servesPlace: about.businessType === "local_service" && about.locationCode !== null,
    listingFound,
  };
}

/** The tutorials that fit the website; those of the instance are for admins. */
export function offeredFor({ platform, behindCloudflare, servesPlace }: Facts, admin: boolean): GuideKey[] {
  const unfit: Partial<Record<GuideKey, boolean>> = { logs_server: platform === "wordpress", logs_wordpress: platform === "nextjs", cloudflare: !behindCloudflare, google_listing: !servesPlace };
  return GUIDES.filter((guide) => !unfit[guide] && (admin || !isInstance(guide)));
}

const BY_REASON: Record<string, GuideKey | "logs"> = {
  bot_refused: "cloudflare",
  cloudflare_training: "cloudflare",
  real_bot_access: "cloudflare",
  bots_absent: "logs",
  bing_page_unknown: "indexnow",
};

type Reason = { code: string; details?: Record<string, unknown> };

/** The listing tutorial only fills in the website field, so it does the task only when that field alone is empty. */
function guideOfReason({ code, details }: Reason) {
  if (code !== "listing_fields") return BY_REASON[code];
  const missing = details?.missing;
  return Array.isArray(missing) && missing.length === 1 && missing[0] === "website" ? "google_listing" : undefined;
}

/** The tutorial a task with these reasons needs. It may not fit the website: ask `offeredFor`. */
export function guideFor(reasons: Reason[], platform: Facts["platform"]): GuideKey | null {
  const found = reasons.map(guideOfReason).find(Boolean);
  if (found !== "logs") return found ?? null;
  return platform === "wordpress" ? "logs_wordpress" : "logs_server";
}

/**
 * Read from what is stored now. `why` it is not done, when it is more than "not yet": `broken` it worked and fails now,
 * `gone` it was connected and somebody took it away, `unchecked` the provider did not say. `confirmed`: a person said so, no API can.
 */
export type Done = { done: boolean; why?: "broken" | "gone" | "unchecked"; confirmed?: { at: Date; by: string } };
const state = (done: boolean, broken: unknown, worked: unknown): Done => (done ? { done } : broken ? { done, why: "broken" } : worked ? { done, why: "gone" } : { done });

async function sourceOf(siteId: string, kind: SourceKind) {
  const [found] = await db.select({ state: siteSource.state, lastSuccessAt: siteSource.lastSuccessAt }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind)));
  return found;
}

/** Asks the provider, for free. A page that reloads without end is not answered, and then it is said that nothing was checked. */
async function toolAnswers(tool: "openrouter" | "dataforseo"): Promise<Done> {
  const model = tool === "openrouter" ? await current() : null;
  const credentials = model ? model.key : await currentLogin();
  // With no model chosen to read with, the work of this tool waits, whatever the key says.
  if (!credentials || (model && !model.reading)) return { done: false };
  if (!allow(`key-check:guide:${tool}`, 60, 60_000)) return { done: false, why: "unchecked" };
  const checked = typeof credentials === "string" ? await checkKey(credentials, 5_000) : await checkLogin(credentials, 5_000);
  // Only a refusal says that it stopped working: a timeout or a busy provider says nothing about the key.
  if (!checked.ok) return { done: false, why: checked.code === "key_refused" || ("meaning" in checked && checked.meaning === "stopped") ? "broken" : "unchecked" };
  // A key without a spending limit is not finished.
  return { done: !("left" in checked) || checked.left !== null };
}

/** `siteId`: null only for a tutorial of the instance. */
export async function doneOf(guide: GuideKey, siteId: string | null, facts: Pick<Facts, "listingFound">): Promise<Done> {
  if (guide === "openrouter" || guide === "dataforseo") return toolAnswers(guide);
  if (guide === "google_client") return { done: !!(await oauthClient()) };
  if (!siteId) return { done: false };
  switch (guide) {
    case "search_console":
    case "analytics": {
      const kind = guide === "analytics" ? "ga4" : "gsc";
      const [source, [own]] = await Promise.all([sourceOf(siteId, kind), db.select({ facts: googleSource.facts }).from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)))]);
      return state(source?.state === "connected", source?.state === "needs_attention", source?.lastSuccessAt || own?.facts.disconnected);
    }
    case "bing": {
      // The row is made when a key is first accepted.
      const [source, [once]] = await Promise.all([sourceOf(siteId, "bing"), db.select({ siteId: bingSource.siteId }).from(bingSource).where(eq(bingSource.siteId, siteId))]);
      return state(source?.state === "connected", source?.state === "needs_attention", once);
    }
    case "logs_server": {
      // Stored days stay after the token is revoked and may come from a file, so only the sender's own call connects it.
      const [[sender], [alive]] = await Promise.all([
        db.select({ heartbeatAt: logSource.heartbeatAt }).from(logSource).where(eq(logSource.siteId, siteId)),
        db.select({ hour: logAlive.hour }).from(logAlive).where(eq(logAlive.siteId, siteId)).limit(1),
      ]);
      return state(!!sender?.heartbeatAt, false, alive);
    }
    case "logs_wordpress": {
      const [day] = await db.select({ day: logDay.day }).from(logDay).where(eq(logDay.siteId, siteId)).limit(1);
      return { done: !!day };
    }
    case "indexnow": {
      const [setup] = await db.select().from(indexNow).where(eq(indexNow.siteId, siteId));
      return state(!!setup?.enabledAt && !setup.problem, setup?.problem, setup?.checkedAt);
    }
    case "cloudflare": {
      const [confirmed] = await db.select({ at: panelConfirmation.at, by: user.name }).from(panelConfirmation).innerJoin(user, eq(user.id, panelConfirmation.by)).where(and(eq(panelConfirmation.siteId, siteId), eq(panelConfirmation.setting, "cloudflare")));
      return confirmed ? { done: true, confirmed } : { done: false };
    }
    case "google_listing":
      return { done: facts.listingFound };
  }
}

const rowOf = (guide: GuideKey, siteId: string | null) => and(siteId ? eq(guideStep.siteId, siteId) : isNull(guideStep.siteId), eq(guideStep.guide, guide));

/** The step the tutorial was left at, the first when it was never opened. */
export async function savedStep(guide: GuideKey, siteId: string | null): Promise<number> {
  const [found] = await db.select({ step: guideStep.step }).from(guideStep).where(rowOf(guide, siteId));
  return found?.step ?? 1;
}

export async function saveStep(guide: GuideKey, siteId: string | null, step: number) {
  const values = { step, at: new Date() };
  await db.insert(guideStep).values({ siteId, guide, ...values }).onConflictDoUpdate({ target: [guideStep.siteId, guideStep.guide], set: values });
}
