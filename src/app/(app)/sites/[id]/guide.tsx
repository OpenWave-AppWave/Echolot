import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ToolConnect } from "@/features/accounts";
import { BingForm, IndexNowSetup, submissionsOf } from "@/features/bing";
import { LiveLogs } from "@/features/bot-logs";
import { ConfirmCloudflare, GoogleConnect, GoogleSignIn, OwnerLink } from "@/features/google";
import { factsOf, type Facts, GuideBody, GuideHint, type GuideKey, GUIDES, guideTitle, INSTANCE_GUIDES, offeredFor } from "@/features/guides";
import { listingFound, ListingReading } from "@/features/search";
import { siteNames } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { googleConnection } from "@/platform/providers/google";
import { AddressSheet } from "@/platform/shell/address-sheet";

export type Search = Record<string, string | string[] | undefined>;

/** The tutorial the address asks for. */
export const guideIn = (search: Search) => GUIDES.find((guide) => guide === search.guide);
const isInstance = (guide: GuideKey) => (INSTANCE_GUIDES as readonly GuideKey[]).includes(guide);

/** What the tutorials of a website go by. Null: there is no such website, which the page says. */
export async function factsOfSite(id: string) {
  const isThere = z.uuid().safeParse(id).success && (await withoutQueryValues(siteNames())).some((one) => one.id === id);
  return isThere ? withoutQueryValues(listingFound(id).then((found) => factsOf(id, found))) : null;
}

/** A tutorial of the app itself shows nothing of a website. */
const noSite = async (): Promise<Facts> => ({ address: "", host: "", account: (await withoutQueryValues(googleConnection())).account.name, platform: null, behindCloudflare: false, servesPlace: false, listingFound: false });

/** The control of the last step: the one that completes the connection elsewhere in the app. Null: only an admin may. */
async function finishOf(guide: GuideKey, id: string | null, admin: boolean) {
  if (guide === "openrouter" || guide === "dataforseo") return admin ? <ToolConnect tool={guide} admin /> : null;
  if (guide === "google_client") {
    if (!admin) return null;
    const [t, { client }] = await Promise.all([getTranslations("google"), withoutQueryValues(googleConnection())]);
    return (
      <div className="grid justify-items-start gap-4">
        <div className="w-full">
          <ToolConnect tool="google_oauth" admin />
        </div>
        {/* Signing in connects a website, so it stands only where one is open. */}
        {id && client.from && <GoogleSignIn siteId={id} variant="default" label={t("signIn.button")} />}
      </div>
    );
  }
  if (!id) return null;
  switch (guide) {
    case "search_console":
    case "analytics":
      return <GoogleConnect siteId={id} kind={guide === "analytics" ? "ga4" : "gsc"} admin={admin} />;
    case "bing":
      return admin ? <BingForm siteId={id} variant="default" /> : null;
    case "logs_server":
      return <LiveLogs siteId={id} admin={admin} />;
    case "logs_wordpress":
      return <LiveLogs siteId={id} admin={admin} only="wordpress" />;
    case "indexnow":
      return (
        <div className="grid grid-cols-1 gap-3">
          <IndexNowSetup siteId={id} />
        </div>
      );
    case "cloudflare":
      return <ConfirmCloudflare siteId={id} />;
    case "google_listing":
      return <ListingReading siteId={id} />;
  }
}

/** What the last step of IndexNow needs from here, for the message to whoever puts the file on the website. */
async function keyFileOf(siteId: string) {
  const [t, { indexNow }] = await Promise.all([getTranslations("submissions.indexnow"), withoutQueryValues(submissionsOf(siteId))]);
  return indexNow ? [`${t("name")}: ${indexNow.key}.txt`, `${t("content")}: ${indexNow.key}`, `${t("address")}: ${indexNow.file}`] : [];
}

/** The one sheet of a tutorial: `?guide=` opens it. `id`: null on the pages of the app, which have only the app's own. */
export async function SiteGuide({ id, search, here }: { id: string | null; search: Search; /** The screen behind it. */ here: string }) {
  const guide = guideIn(search);
  if (!guide || (!id && !isInstance(guide))) return null;
  const [{ user }, facts] = await Promise.all([requireMember(), isInstance(guide) ? noSite() : factsOfSite(id!)]);
  if (!facts) return null;
  const admin = user.role === "admin";
  // The tutorials of the app itself name its redirect address and ask its providers: only for who may change them.
  if (isInstance(guide) && !admin) return null;
  const [t, title, finish, atEnd] = await Promise.all([getTranslations(), guideTitle(guide), finishOf(guide, id, admin), guide === "indexnow" && id ? keyFileOf(id) : []]);
  const rest = new URLSearchParams(Object.entries(search).flatMap(([name, value]) => (name !== "guide" && typeof value === "string" ? [[name, value]] : []))).toString();
  return (
    <AddressSheet key={guide} id={`guide-${guide}`} list="main" name={title} title={title} about={t("site.tabs.guides")} back={`${here}${rest ? `?${rest}` : ""}`}>
      {/* Only an admin's link carries Bing: a member's would open a page without it. */}
      <GuideBody guide={guide} siteId={isInstance(guide) ? null : id} facts={facts} admin={admin} finish={finish} atEnd={atEnd} ownerLink={id && (guide !== "bing" || admin) && <OwnerLink siteId={id} admin={admin} bare />} />
    </AddressSheet>
  );
}

/** A tutorial's link by its own name, where "How to do it" alone would not say of what. */
export async function GuideLink({ guide, href }: { guide: GuideKey; href: string }) {
  return (
    <Link id={`read-guide-${guide}`} href={href} scroll={false} className="inline-flex min-h-6 items-center text-sm underline underline-offset-4">
      {await guideTitle(guide)}
    </Link>
  );
}

/** The way to the logs tutorial that fits; both by name while the kind of website is not known. */
export function LogHints({ facts, admin, href, withCost }: { facts: Facts; admin: boolean; href: (guide: GuideKey) => string; withCost?: boolean }) {
  const logs = offeredFor(facts, admin).filter((guide) => guide === "logs_server" || guide === "logs_wordpress");
  if (logs.length === 1) return <GuideHint guide={logs[0]} href={href(logs[0])} withCost={withCost} />;
  return (
    <div className="flex flex-wrap gap-x-4">
      {logs.map((guide) => (
        <GuideLink key={guide} guide={guide} href={href(guide)} />
      ))}
    </div>
  );
}
