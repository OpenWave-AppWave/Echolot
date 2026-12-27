import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { Facts } from "@/components/facts";
import { Ledger } from "@/components/ledger";
import { Figure, FigureRow } from "@/components/figure";
import { LinkChip } from "@/components/link-chip";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import type { SourceType } from "@/platform/db/answer-kinds";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { FigureLink, FigureSheet, type Metric } from "@/platform/shell/figure-sheet";
import { rangeOf } from "@/lib/ranges";
import { CANDIDATE_CODES, INDEX_CODES, OPENED_BY, OUTSIDE_SETTLED_BY } from "../codes";
import { FEWEST_PHRASES, kindIn, mainKind, type Place, placesOn, reviewsOf } from "../outside/checks";
import type { Outside } from "../outside/material";
import { outsideNow } from "../outside/stage";
import { CheckSheet, Part } from "./check-sheet";
import { type OpenStage, stageAddress } from "./stage-of";
import { type AnyCheck, Checks, NotChecked, pageLink, type T, Verdict } from "./stage-parts";

type Now = NonNullable<Awaited<ReturnType<typeof outsideNow>>>;
type Format = Awaited<ReturnType<typeof getFormatter>>;
/** Lets a member say what kind of website a host is. It belongs to another feature, so the page hands it in. */
export type TypeControl = (host: string, type: SourceType | null) => ReactNode;

/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ check: z.enum([...INDEX_CODES, ...CANDIDATE_CODES]).optional().catch(undefined), phrase: z.string().max(700).optional().catch(undefined), all: z.enum(["index", "candidate"]).optional().catch(undefined) });
const PHRASES = "audit-phrases";

/** Stage 1 or 2, the one that is open: whether search engines hold the website of today, and whether the firm is among those that are chosen from. */
export async function OutsideStages({ id, stage, search, typeControl }: { id: string; stage: OpenStage | null; search: Record<string, string | string[] | undefined>; typeControl: TypeControl }) {
  if (stage !== 1 && stage !== 2) return null;
  const shown = SHOWN.parse(search);
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(outsideNow(id))]);
  // The page says that nothing was measured yet.
  if (!now) return null;
  const { run, outside, index, candidate, proofs } = now;
  const { timeZone, language } = outside.us.site;
  const address = stageAddress(id, stage, shown.all);
  const linkOf = pageLink(outside.us.site, address, t);
  const measured = t("audit.measured", { when: format.dateTime(run.createdAt, { dateStyle: "long", timeStyle: "short", timeZone }), run: t(`runs.kinds.${run.kind}`) });
  const nameOf = (code: AnyCheck["code"] | null) => (code ? t(`audit.checks.${code}.name`) : "");
  const missing = ({ code, state }: AnyCheck) => (code === "bing_current" && state === "unknown") ? t("audit.missing.bing_title") : t(`audit.missing.${OPENED_BY[code as "links"] ?? "backlinks"}`);
  const check = (stage === 1 ? index : candidate).checks.find(({ code }) => code === shown.check);
  const places = placesOn(outside);
  const place = places.find(({ phrase }) => phrase === shown.phrase);
  return (
    <>
      {stage === 1 && (
        <div className="grid min-w-0 gap-10" data-testid="index-stage">
          <Panel variant="plain" title={t("audit.index.title")} description={measured}>
            <div className="grid max-w-[56ch] justify-items-start gap-2 text-sm">
              <Verdict verdict={index.verdict} lead={{ works: t("audit.index.lead.works"), partial: t(index.checks.some(({ code, state }) => code === index.first && state === "unknown") ? "audit.index.lead.unseen" : "audit.index.lead.partial", { first: nameOf(index.first) }), gap: t("audit.index.lead.gap"), needs_access: t("audit.index.lead.needs_access"), none: t("audit.lead.none") }} testId="index-verdict" t={t} />
            </div>
          </Panel>
          <Checks checks={index.checks} id={id} number={1} list="index-checks" stage={t("audit.index.title")} all="index" isAll={shown.all === "index"} address={address} verdict={index.verdict} help={t("audit.outsideHelp")} t={t} />
          <NotChecked checks={index.checks} address={address} always={[t("audit.index.always.unseen"), ...(outside.cited?.facts?.isCapped ? [t("audit.index.always.capped")] : [])]} missing={missing} testId="index-not-checked" t={t} />
        </div>
      )}
      {stage === 2 && (
        <div className="grid min-w-0 gap-10" data-testid="candidate-stage">
          <Panel variant="plain" title={t("audit.candidate.title")} description={measured}>
            <div className="grid max-w-2xl justify-items-start gap-2 text-sm">
              <Verdict verdict={candidate.verdict} lead={{ works: t("audit.candidate.lead.works"), partial: t("audit.candidate.lead.partial", { first: nameOf(candidate.first) }), gap: t("audit.candidate.lead.gap", { first: nameOf(candidate.first) }), needs_access: "", none: t("audit.lead.none") }} testId="candidate-verdict" t={t} />
            </div>
            <Headline now={now} places={places} opened={search.figure} address={address} t={t} format={format} />
          </Panel>
          <Phrases outside={outside} places={places} address={address} t={t} format={format} />
          <Listing outside={outside} address={address} t={t} format={format} />
          <Estimates now={now} link={linkOf} address={address} t={t} format={format} />
          <Checks checks={candidate.checks} id={id} number={2} list="candidate-checks" stage={t("audit.candidate.title")} all="candidate" isAll={shown.all === "candidate"} address={address} verdict={candidate.verdict} help={t("audit.outsideHelp")} t={t} />
          <NotChecked checks={candidate.checks} address={address} always={(["listing", "profiles"] as const).map((key) => t(`audit.candidate.always.${key}`))} missing={missing} testId="candidate-not-checked" t={t} />
        </div>
      )}
      {check && (
        <AddressSheet key={check.code} id={check.code} list={stage === 1 ? "index-checks" : "candidate-checks"} name={nameOf(check.code)} title={nameOf(check.code)} about={t(`audit.strength.${check.strength}`)} back={address({})}>
          <CheckSheet check={check} proof={check.rawId ? (proofs.get(check.rawId) ?? null) : null} missing={missing(check)} settledBy={t(`audit.settledBy.${OUTSIDE_SETTLED_BY[check.code] ?? "another_measurement"}`)} link={linkOf} timeZone={timeZone} language={language} />
        </AddressSheet>
      )}
      {stage === 2 && !check && place && (
        <AddressSheet key={place.phrase} id={`phrase-${places.indexOf(place)}`} list={PHRASES} name={place.phrase} title={<span lang={language ?? undefined}>{place.phrase}</span>} about={place.at ? t("audit.phrase.about", { when: format.dateTime(place.at, { dateStyle: "long", timeStyle: "short", timeZone }) }) : t("audit.phrase.unread")} back={address({})}>
          <PhraseSheet outside={outside} place={place} link={linkOf} typeControl={typeControl} t={t} />
        </AddressSheet>
      )}
    </>
  );
}

/** The four figures of the stage. Each says what it is counted from, and none is a zero where nothing was read. */
function Headline({ now: { outside, candidate }, places, opened, address, t, format }: { now: Now; places: Place[]; opened: unknown; address: (to: Record<string, string>) => string; t: T; format: Format }) {
  const { timeZone } = outside.us.site;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone });
  const read = places.filter(({ got }) => got).length;
  const { listing, around, counted, median } = reviewsOf(outside);
  const { rank, clean } = outside;
  const isInactive = candidate.checks.find(({ code }) => code === "links")!.state === "access";
  const times = places.flatMap(({ at }) => at?.getTime() ?? []);
  const nothing = <p className="text-sm text-text-secondary">{t("audit.noData")}</p>;
  const label = (text: string) => <span className="[overflow-wrap:anywhere]">{text}</span>;
  const estimated = rank?.facts?.rank;
  const medians = !around ? t("audit.candidate.medianNone") : median !== null ? t("audit.candidate.median", { median: format.number(median), count: counted }) : t(around.isWhole ? "audit.candidate.medianFew" : "audit.candidate.medianPart", { count: counted });
  const domains = clean?.facts && !clean.isEmpty ? clean.facts : null;
  const figures: { metric: Metric; value: string | null; note: string; of: string; at: Date | null | undefined; reference?: string; rows: ReactNode }[] = [
    {
      metric: "phrases_high",
      value: read ? t("audit.of", { count: places.filter(({ isHit }) => isHit).length, all: places.length }) : null,
      note: read ? t(read < FEWEST_PHRASES ? "audit.candidate.readFew" : "audit.candidate.readOf", { read, all: places.length, fewest: FEWEST_PHRASES }) : t("audit.noData"),
      of: t("figure.phrases", { count: places.length }),
      at: times.length ? new Date(Math.min(...times)) : null,
      rows: places.length ? <Ledger rows={places.map((one) => ({ key: one.phrase, label: label(one.phrase), value: !one.got ? t("audit.noData") : [t(`audit.range.${rangeOf(one.rank)}`), ...(one.onMap ? [t("figure.onMap")] : [])].join(", ") }))} /> : nothing,
    },
    {
      metric: "listing_reviews",
      value: listing?.reviews == null ? null : format.number(listing.reviews),
      note: listing ? medians : t("audit.noData"),
      of: t("figure.listing"),
      at: (outside.own ?? outside.named)?.at,
      reference: medians,
      rows: listing ? <Ledger rows={[{ key: "own", label: label(listing.title), value: listing.reviews === null ? t("audit.noData") : format.number(listing.reviews) }, ...(around?.reviews ?? []).toSorted((a, b) => b - a).map((reviews, i) => ({ key: `${i}`, label: t("figure.otherListing", { number: i + 1 }), value: format.number(reviews) }))]} /> : nothing,
    },
    {
      metric: "phrases_estimated",
      value: estimated ? format.number(estimated.first10) : null,
      note: rank?.facts ? (estimated ? t("audit.candidate.estimate", { when: day(rank.at) }) : t("audit.candidate.unknownToLabs")) : t("audit.noData"),
      of: estimated ? t("figure.phrases", { count: estimated.phrases }) : t("audit.noData"),
      at: rank?.facts ? rank.at : null,
      rows: estimated ? <Ledger rows={([["1–3", estimated.first3], ["1–10", estimated.first10], ["11–20", estimated.to20]] as const).map(([key, value]) => ({ key, label: t("figure.places", { range: key }), value: format.number(value) }))} /> : nothing,
    },
    {
      metric: "linking_domains",
      value: domains ? (domains.isWhole ? format.number(domains.domains) : t("audit.atLeast", { count: domains.domains })) : null,
      note: isInactive ? t("audit.candidate.inactive") : clean?.facts ? (clean.isEmpty ? t("audit.candidate.unknownToLinks") : day(clean.at)) : t("audit.noData"),
      of: t("figure.links"),
      at: clean?.facts ? clean.at : null,
      rows: domains?.first.length ? (
        <>
          <Ledger rows={domains.first.map(({ host, rank: points }) => ({ key: host, label: label(host), value: points === null ? t("audit.noData") : t("figure.rank", { points }) }))} />
          {domains.domains > domains.first.length && <p className="text-sm text-text-secondary">{t(domains.isWhole ? "figure.shown" : "figure.shownAtLeast", { shown: domains.first.length, total: domains.domains })}</p>}
        </>
      ) : domains ? <p className="text-sm">{t("audit.nothing")}</p> : nothing,
    },
  ];
  const mentions = outside.mentions?.facts;
  const held = mentions?.hosts.reduce((sum, { count }) => sum + count, 0) ?? 0;
  // These two stand further down, in the listing and among the estimates.
  const others: typeof figures = [
    {
      metric: "listing_rating",
      value: listing?.rating == null ? null : format.number(listing.rating),
      note: "",
      of: listing?.reviews == null ? t("audit.noData") : t("figure.reviews", { count: listing.reviews }),
      at: (outside.own ?? outside.named)?.at,
      rows: listing ? <Ledger rows={[{ key: "own", label: label(listing.title), value: listing.rating === null ? t("audit.noData") : format.number(listing.rating) }]} /> : nothing,
    },
    {
      metric: "brand_mentions",
      value: mentions?.count ? format.number(mentions.count) : null,
      note: mentions && !mentions.count ? t("audit.estimates.noMentions") : "",
      of: t("figure.texts"),
      at: mentions ? outside.mentions!.at : null,
      rows: mentions?.hosts.length ? (
        <>
          <Ledger rows={mentions.hosts.map(({ host, count }) => ({ key: host, label: label(host), value: format.number(count) }))} />
          {mentions.count > held && <p className="text-sm text-text-secondary">{t("figure.shownMentions", { shown: held, total: mentions.count })}</p>}
        </>
      ) : nothing,
    },
  ];
  const shown = [...figures, ...others].find(({ metric }) => metric === opened);
  return (
    <>
      <FigureRow className="mt-6">
        {figures.map(({ metric, value, note }) => <Figure key={metric} label={t(`metrics.${metric}.name`)} value={value} note={<>{note} <FigureLink metric={metric} href={address({ figure: metric })} /></>} />)}
      </FigureRow>
      {shown && <FigureSheet metric={shown.metric} value={shown.value} note={shown.reference || shown.note === t("audit.noData") ? undefined : shown.note} of={shown.of} measured={shown.at ? day(shown.at) : null} reference={shown.reference} back={address({})}>{shown.rows}</FigureSheet>}
    </>
  );
}

function Phrases({ outside, places, address, t, format }: { outside: Outside; places: Place[]; address: (to: Record<string, string>) => string; t: T; format: Format }) {
  const { timeZone, language } = outside.us.site;
  const times = places.flatMap(({ at }) => at?.getTime() ?? []);
  const when = times.length ? format.dateTime(new Date(Math.min(...times)), { dateStyle: "medium", timeZone }) : null;
  const known = (value: boolean | null | undefined) => (value == null ? t("audit.noData") : t(value ? "audit.gate.yes" : "audit.gate.no"));
  return (
    <Panel variant="plain" headingLevel={3} title={<span id={PHRASES} tabIndex={-1}>{t("audit.phrase.title")}</span>} description={when ? t("audit.phrase.help", { when, place: outside.us.city ?? outside.us.country }) : undefined}>
      {!places.length ? (
        <p className="text-sm text-text-secondary">{t("audit.phrase.none")}</p>
      ) : (
        <Table aria-label={t("audit.phrase.title")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("audit.phrase.phrase")}</TableHead>
              <TableHead scope="col">{t("audit.phrase.place")}</TableHead>
              <TableHead scope="col" className="hidden @md:table-cell">{t("audit.phrase.map")}</TableHead>
              <TableHead scope="col" className="hidden @xl:table-cell">{t("audit.phrase.overview")}</TableHead>
              <TableHead scope="col" className="hidden @2xl:table-cell">{t("audit.phrase.main")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {places.map((one, i) => {
              const kind = one.got && mainKind(outside, one.got).kind;
              return (
                <TableRow key={one.phrase}>
                  <TableCell className="min-w-32 whitespace-normal">
                    <Link id={`read-phrase-${i}`} href={address({ phrase: one.phrase })} scroll={false} lang={language ?? undefined} className="inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]">{one.phrase}</Link>
                  </TableCell>
                  <TableCell className="whitespace-normal">{one.got ? t(`audit.range.${rangeOf(one.rank)}`) : t("audit.noData")}</TableCell>
                  <TableCell className="hidden @md:table-cell">{known(one.onMap)}</TableCell>
                  <TableCell className="hidden whitespace-normal @xl:table-cell">{one.got?.overview ? (!one.got.sources.length ? t("audit.phrase.noSourcesShort") : one.got.sources.some(({ host }) => outside.us.own.some((own) => own.host === host)) ? t("audit.phrase.overviewOurs") : t("audit.phrase.overviewOthers", { count: new Set(one.got.sources.map(({ host }) => host)).size })) : known(one.got?.overview)}</TableCell>
                  <TableCell className="hidden whitespace-normal @2xl:table-cell">{kind ? t(`audit.resultKinds.${kind}`) : one.got ? t("audit.phrase.mixed") : t("audit.noData")}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

function PhraseSheet({ outside, place: { got, rank, page, onMap }, link, typeControl, t }: { outside: Outside; place: Place; link: ReturnType<typeof pageLink>; typeControl: TypeControl; t: T }) {
  if (!got) return <p className="text-sm">{t("audit.phrase.unread")}</p>;
  const { language, host: ours } = outside.us.site;
  const names = (list: { title: string | null; host?: string | null }[] | null) => (list === null ? t("audit.noData") : list.length ? list.map(({ title, host }) => title ?? host).filter(Boolean).join(", ") : t("audit.nothing"));
  const newTab = t("register.newTab");
  const { kind } = mainKind(outside, got);
  return (
    <>
      <Facts
        items={[
          { key: "place", label: t("audit.phrase.place"), value: t(`audit.range.${rangeOf(rank)}`) },
          { key: "map", label: t("audit.phrase.map"), value: onMap === null ? t("audit.noData") : t(onMap ? "audit.gate.yes" : "audit.gate.no") },
          ...(page ? [{ key: "page", label: t("audit.phrase.ourPage"), value: <Link href={link(page)?.href ?? page} scroll={false} className="underline underline-offset-4">{page}</Link>, wide: true }] : []),
          { key: "main", label: t("audit.phrase.main"), value: kind ? t(`audit.resultKinds.${kind}`) : t("audit.phrase.mixed"), wide: true },
          { key: "maps", label: t("audit.phrase.inMap"), value: <span lang={language ?? undefined}>{names(got.maps)}</span>, wide: true },
        ]}
      />
      <Part title={t("audit.phrase.overview")}>
        {got.overview === null ? <p className="text-sm">{t("audit.noData")}</p> : !got.overview ? <p className="text-sm">{t("audit.phrase.noOverview")}</p> : got.sources.length ? (
          <ul className="grid gap-1.5 text-sm">{got.sources.map(({ url, host, title }, i) => <li key={`${url} ${i}`}><LinkChip href={url} newTab={newTab}>{title ? `${title}, ${host}` : host}</LinkChip></li>)}</ul>
        ) : <p className="text-sm">{t("audit.phrase.noSources")}</p>}
      </Part>
      {got.questions !== null && got.questions.length > 0 && (
        <Part title={t("audit.phrase.questions")}><ul className="grid gap-1.5 text-sm" lang={language ?? undefined}>{got.questions.map((one, i) => <li key={`${one} ${i}`}>{one}</li>)}</ul></Part>
      )}
      <Part title={t("audit.phrase.first")} help={t("audit.phrase.firstHelp")}>
        <ol className="grid">
          {got.organic!.filter((one) => one.rank <= 10).map((one, i) => {
            const kind = kindIn(outside, one);
            const isOurs = one.host === ours;
            const isRival = outside.us.rivals.some(({ host }) => host === one.host);
            return (
              <li key={`${one.url} ${i}`} className="grid gap-2 border-b border-border py-3 text-sm">
                <span className="[overflow-wrap:anywhere]"><span className="tabular-nums">{one.rank}.</span> <LinkChip href={one.url} newTab={newTab}>{one.title ?? one.host}</LinkChip></span>
                <span className="text-text-secondary">{[one.host, isOurs ? t("audit.phrase.ours") : isRival ? t("audit.phrase.rival") : kind ? t(`audit.resultKinds.${kind}`) : t("audit.phrase.unknownKind")].join(", ")}</span>
                {!isOurs && !isRival && (
                  <span className="grid gap-1">
                    <span className="text-xs text-muted-foreground" aria-hidden="true">{t("audit.phrase.domainKind")}</span>
                    {typeControl(one.host, outside.types.get(one.host)?.type ?? null)}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </Part>
    </>
  );
}

function Listing({ outside, address, t, format }: { outside: Outside; address: (to: Record<string, string>) => string; t: T; format: Format }) {
  const { listing } = reviewsOf(outside);
  const isRead = !!outside.own?.facts || !!outside.named?.facts;
  const at = (outside.own ?? outside.named)?.at;
  const none = t("audit.nothing");
  return (
    <Panel variant="plain" headingLevel={3} title={t("audit.listing.title")} description={at ? t("audit.listing.help", { when: format.dateTime(at, { dateStyle: "medium", timeZone: outside.us.site.timeZone }) }) : undefined}>
      {!listing ? <p className="text-sm text-text-secondary">{t(isRead ? "audit.listing.none" : "audit.noData")}</p> : (
        <Facts
          className="max-w-2xl"
          items={[
            { key: "name", label: t("audit.listingFields.name"), value: listing.title },
            { key: "category", label: t("audit.listingFields.category"), value: listing.category ?? none },
            { key: "address", label: t("audit.listingFields.address"), value: [listing.street, listing.city].filter(Boolean).join(", ") || none },
            { key: "phone", label: t("audit.listingFields.phone"), value: listing.phone ?? none },
            { key: "website", label: t("audit.listingFields.website"), value: listing.host ?? none },
            { key: "rating", label: t("metrics.listing_rating.name"), value: <>{listing.rating === null ? t("audit.noData") : format.number(listing.rating)} <FigureLink metric="listing_rating" href={address({ figure: "listing_rating" })} /></> },
            { key: "hours", label: t("audit.listingFields.hours"), value: t(listing.hasHours ? "audit.yes" : "audit.no") },
            { key: "description", label: t("audit.listingFields.description"), value: t(listing.hasDescription ? "audit.yes" : "audit.no") },
          ]}
        />
      )}
    </Panel>
  );
}

/** What the provider's databases say. All of it is an estimate, and it changes no verdict by itself. */
function Estimates({ now: { outside: m, candidate }, link, address, t, format }: { now: Now; address: (to: Record<string, string>) => string; link: ReturnType<typeof pageLink>; t: T; format: Format }) {
  const noData = t("audit.noData");
  const ours = m.us.site.host.replace(/:\d+$/, "");
  const isInactive = candidate.checks.find(({ code }) => code === "links")!.state === "access";
  const number = (value: number | null | undefined) => (value == null ? noData : format.number(value, { maximumFractionDigits: 0 }));
  // "None" is said only of a website that the database of links knows.
  const isKnown = !!m.clean?.facts && !m.clean.isEmpty;
  const count = (got: Outside["gained"]) => (!got?.facts || (!isKnown && got.isEmpty) ? noData : got.facts.isWhole ? number(got.facts.domains) : t("audit.atLeast", { count: got.facts.domains }));
  const month = (one: string) => format.dateTime(new Date(`${one}-15T12:00:00Z`), { month: "short", year: "numeric", timeZone: "UTC" });
  const day = (iso: string) => format.dateTime(new Date(`${iso}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const lines = (all: string[], lang?: string) => <ul className="grid gap-1 [overflow-wrap:anywhere]" lang={lang}>{all.map((one, i) => <li key={`${one} ${i}`}>{one}</li>)}</ul>;
  // The running month is not over, and beside the whole ones it would look like a drop.
  const months = (m.trend?.facts?.months ?? []).filter(({ month: one }) => one < m.trend!.at.toISOString().slice(0, 7)).slice(-6);
  const each = (rows: { host: string; value: number | null }[] | undefined) => (!rows?.length ? noData : lines([...rows].sort((a, b) => Number(b.host === ours) - Number(a.host === ours)).map(({ host, value }) => `${host}: ${number(value)}`)));
  const rank = m.rank?.facts?.rank;
  const mentions = m.mentions?.facts;
  const tone = mentions?.count ? mentions.tone : null;
  const pictures = m.firms.filter(({ host }) => host);
  return (
    <Panel variant="plain" headingLevel={3} title={t("audit.estimates.title")} description={t("audit.estimates.help")}>
      <div className="grid max-w-3xl gap-6">
        <Facts
          items={[
            { key: "ranges", label: t("audit.estimates.ranges"), value: rank ? t("audit.estimates.rangesValue", { first3: rank.first3, first10: rank.first10, to20: rank.to20 }) : m.rank?.facts ? t("audit.candidate.unknownToLabs") : noData, wide: true },
            { key: "strongest", label: t("audit.estimates.strongest"), value: m.strongest?.facts?.pages.length ? <ul className="grid gap-1">{m.strongest.facts.pages.slice(0, 3).map(({ url, first10 }) => <li key={url}>{link(url) ? <Link href={link(url)!.href} scroll={false} className="underline underline-offset-4">{url}</Link> : url}: {number(first10)}</li>)}</ul> : noData, wide: true },
            { key: "traffic", label: t("audit.estimates.traffic"), value: each(m.traffic?.facts?.sites.map(({ host, months }) => ({ host, value: months.at(-1)?.visits ?? null }))), wide: true },
            { key: "mentions", label: t("metrics.brand_mentions.name"), value: <>{mentions?.count ? number(mentions.count) : m.mentions?.facts ? t("audit.estimates.noMentions") : noData} <FigureLink metric="brand_mentions" href={address({ figure: "brand_mentions" })} /></> },
            { key: "tone", label: t("audit.estimates.tone"), value: tone && tone.positive !== null && tone.negative !== null && tone.neutral !== null ? t("audit.estimates.toneValue", { positive: tone.positive, neutral: tone.neutral, negative: tone.negative }) : noData },
            { key: "trend", label: t("audit.estimates.trend"), value: months.length ? lines(months.map(({ month: one, count: many }) => `${month(one)}: ${number(many)}`)) : noData, wide: true },
            ...m.films.map(({ service, got }) => ({ key: `films ${service}`, label: t("audit.estimates.films", { service }), value: got.facts?.films.length ? lines(got.facts.films.slice(0, 3).map(({ title, channel }) => [title, channel].filter(Boolean).join(", ")), m.us.language) : got.facts ? t("audit.nothing") : noData, wide: true })),
            ...(isInactive ? [{ key: "links", label: t("audit.estimates.links"), value: t("audit.candidate.inactive") }] : [
              { key: "gained", label: t("audit.estimates.gained", { since: m.gained?.facts ? day(m.gained.facts.since) : "" }), value: count(m.gained) },
              { key: "lost", label: t("audit.estimates.lost", { since: m.lost?.facts ? day(m.lost.facts.since) : "" }), value: count(m.lost) },
              { key: "rank", label: t("audit.estimates.rank"), value: each(m.ranks?.facts?.ranks.map(({ host, rank: value }) => ({ host, value }))), wide: true },
              { key: "spam", label: t("audit.estimates.spam"), value: each(m.spam?.facts?.spam.map(({ host, spam: value }) => ({ host, value }))), wide: true },
              { key: "anchors", label: t("audit.estimates.anchors"), value: m.anchors?.facts ? <span lang={m.us.language}>{m.anchors.facts.anchors.slice(0, 5).map(({ anchor }) => anchor ?? t("audit.estimates.noAnchor")).join(", ") || t("audit.nothing")}</span> : noData, wide: true },
            ]),
          ]}
        />
        {pictures.length > 0 && <p className="text-sm" data-testid="first-pictures">{t("audit.estimates.pictures", { count: pictures.filter(({ hasPicture }) => hasPicture).length, all: pictures.length })}</p>}
      </div>
    </Panel>
  );
}
