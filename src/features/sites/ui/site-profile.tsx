import { getLocale } from "next-intl/server";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { BUSINESS_TYPES, GENDERS, PLATFORMS, VOICES } from "@/platform/db/schema";
import { reasonText } from "@/platform/providers/reasons";
import { Closed } from "@/platform/shell/explain";
import { countryOptions, languageOptions } from "../recognition/places";
import type { Profile, ProposedFirm } from "../recognition/profile";
import type { Words } from "./flow-text";
import { ProfileEditor } from "./profile-form";

/** The profile of a site as a form: proposed values before the first save, saved ones after it. */
export async function ProfilePanel({ profile, words: { t }, ready }: { profile: Profile; words: Words; ready: boolean }) {
  const locale = await getLocale();
  const { site, values, pages, firms, proposals } = profile;
  const choices = <T extends string>(list: readonly T[], label: (one: T) => string) => list.map((value) => ({ value, label: label(value) }));
  const text = (value: string | null) => value ?? "";
  const asked = proposals.competitors?.searches.length ?? 0;
  return (
    <ProfileEditor
      ready={ready}
      version={site.confirmedAt ? `${site.confirmedAt.getTime()}-${profile.version}` : profile.version}
      siteId={site.id}
      confirmed={site.confirmedAt !== null}
      values={{
        brand: text(values.brand), brandVariants: values.brandVariants.join("\n"), businessType: text(values.businessType), country: text(values.country), language: text(values.language), city: text(values.city),
        cityCode: site.confirmedAt && site.locationCode ? String(site.locationCode) : "", services: values.services.join("\n"), pages: pages.map(({ address }) => address).join("\n"), platform: text(values.platform), voice: text(values.voice), gender: text(values.gender), firms: values.firms,
      }}
      options={{
        countries: countryOptions(locale), languages: languageOptions(locale), businessTypes: choices(BUSINESS_TYPES, (one) => t(`site.businessTypes.${one}`)), platforms: choices(PLATFORMS, (one) => t(`profile.platforms.${one}`)), voices: choices(VOICES, (one) => t(`profile.voices.${one}`)), genders: choices(GENDERS, (one) => t(`profile.genders.${one}`)),
      }}
      firms={firms.map((one) => ({ key: one.key, name: one.host && one.name !== one.host ? `${one.name} (${one.host})` : one.name, reason: firmReason(one, t) }))}
      firmsNote={profile.otherMarket ? t("profile.firmsOther") : firms.length ? t("profile.firmsHelp") : asked ? t("profile.noFirms", { count: asked }) : t("profile.firmsNotRead")}
    />
  );
}

/** Where a firm was seen, in counts: never "a strong competitor". */
function firmReason({ searches, asked, maps, mapsAsked, phrases }: ProposedFirm, t: Words["t"]) {
  const parts = [searches > 0 && t("profile.reasons.searches", { count: searches, asked }), maps > 0 && t("profile.reasons.maps", { count: maps, asked: mapsAsked }), phrases !== null && t("profile.reasons.phrases", { count: phrases })].filter((one) => one !== false);
  return parts.join(". ") || t("profile.reasons.unknown");
}

const FROM = { age: "domain_age", technologies: "technologies", listing: "listing" } as const;
/** What the last recognition read, and in plain words what did not go as it should. `folded`: a step of setting up, where only the latter is shown at once. */
export function ReadingPanel({ profile, words: { t, format }, folded }: { profile: Profile; words: Words; folded?: boolean }) {
  const { site, proposals, reading, steps, facts, contradictions, run } = profile;
  if (!run) return null;
  const { domain_age: age, technologies, listing, brand_search: brand } = proposals;
  const home = reading.home;
  const problem = home && !home.plain?.words && !home.js?.words ? (home.plain?.problem ?? home.js?.problem ?? home.html?.problem) : null;
  const certificate = home?.html?.problem?.startsWith("certificate_") ? home.html.problem : null;
  const failed = steps.filter(({ status, errorCode }) => status === "failed" && errorCode && !(errorCode === "site_not_read" && problem));
  const from = brand && brand.ownRank === null && brand.others.length > 0 && !profile.before("brand_search");
  const notes = [
    site.typedAddress && t("reading.redirected", { from: site.typedAddress, to: site.host + site.basePath }),
    problem && (problem === "reader_refused" ? t("reading.refused") : t("reading.homeProblem", { reason: reasonText(t, problem) })),
    certificate && t("reading.certificate", { reason: reasonText(t, certificate) }),
    reading.scripted.length > 0 && t("reading.scripted", { pages: format.list(reading.scripted.map(({ address }) => address)) }),
    !problem && reading.unread.length > 0 && t("reading.unread", { read: reading.read, all: reading.all, pages: format.list(reading.unread.map(({ address, problem: why }) => (why ? `${address} (${reasonText(t, why)})` : address))) }),
    listing?.found.length === 0 && !profile.before("listing") && t("reading.noListing", { host: site.host }),
    from && t("reading.sharedName", { name: brand.query, others: format.list([...new Set(brand.others.map(({ host }) => host))].slice(0, 3)) }),
    (proposals.profile?.otherCities.length ?? 0) > 0 && t("reading.cities", { cities: format.list(proposals.profile!.otherCities) }),
    proposals.profile && !proposals.profile.city && !site.confirmedAt && t("reading.noCity"),
    ...failed.map(({ key, errorCode }) => t("runs.because", { what: t.has(`runs.steps.${key}`) ? t(`runs.steps.${key}` as "runs.steps.read_home", { platform: "" }) : key, reason: reasonText(t, errorCode) })),
  ].filter((one) => typeof one === "string");
  const found = [
    { key: "pages", value: reading.all > 0 && t("reading.pagesRead", { read: reading.read, all: reading.all }) },
    { key: "words", value: home?.plain?.words != null && home.js?.words != null && t("reading.homeWords", { plain: home.plain.words, js: home.js.words }) },
    { key: "register", value: facts > 0 && t("reading.registerCount", { facts, contradictions }) },
    { key: "age", value: age && (age.created ? format.dateTime(new Date(age.created), { dateStyle: "long", timeZone: "UTC" }) : t("reading.ageUnknown")) },
    { key: "technologies", wide: true, value: technologies && (format.list([...new Set(technologies.groups.flatMap(({ names }) => names))].slice(0, 12)) || t("reading.noTechnologies")) },
    { key: "listing", wide: true, value: listing && listing.found.length > 0 && format.list(listing.found.slice(0, 5).map(({ title, city, rating, votes }) => [title, city, rating !== null && (votes === null ? t("reading.ratingOnly", { rating }) : t("reading.rating", { rating, votes }))].filter(Boolean).join(", "))) },
  ].flatMap(({ value, key, wide }) => {
    if (typeof value !== "string") return [];
    // What this run did not bring anew carries its own day.
    const before = key in FROM ? profile.before(FROM[key as keyof typeof FROM]) : null;
    return [{ key, label: t(`reading.${key as "pages"}`), value: before ? t("reading.before", { value, when: format.dateTime(before, { dateStyle: "medium", timeZone: site.timeZone }) }) : value, wide }];
  });
  if (!notes.length && !found.length) return null;
  const when = run.finishedAt ? t("reading.when", { when: format.dateTime(run.finishedAt, { dateStyle: "long", timeStyle: "short", timeZone: site.timeZone }) }) : undefined;
  const noted = notes.length > 0 && (
    <ul className="grid max-w-[56ch] gap-2 text-sm [overflow-wrap:anywhere]" aria-label={t("reading.notes")} data-testid="reading-notes">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
  if (folded)
    return (
      <div className="grid gap-3">
        {noted}
        {found.length > 0 && (
          <Closed title={t("reading.title")}>
            {when && <p className="text-xs text-muted-foreground">{when}</p>}
            <Facts items={found} />
          </Closed>
        )}
      </div>
    );
  return (
    <Panel title={t("reading.title")} description={when}>
      <div className="grid gap-5">
        {noted}
        {found.length > 0 && <Facts items={found} />}
      </div>
    </Panel>
  );
}
