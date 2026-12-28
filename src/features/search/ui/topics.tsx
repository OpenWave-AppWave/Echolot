import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DayBars } from "@/components/day-bars";
import { Panel } from "@/components/panel";
import { SegmentedControl } from "@/components/segmented-control";
import { StatusLine } from "@/components/status-line";
import { Badge } from "@/components/ui/badge";
import { rangeOf } from "@/lib/ranges";
import type { Result } from "@/platform/auth/access";
import { withoutQueryValues } from "@/platform/db/client";
import type { Purpose } from "@/platform/db/schema";
import { readSerp } from "@/platform/providers/dataforseo";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Conclusion, ShareBar, WhereFrom } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { Rows } from "@/platform/shell/rows";
import { RunProgress } from "@/platform/shell/run-progress";
import { ShowMore } from "@/platform/shell/show-more";
import { keywordsEstimate } from "../estimate";
import { type GroupRow, groupsOf, type GroupState, type PhraseRow, topicsView, type View } from "../groups-view";
import { FIRST_TEN } from "../history";
import { stored } from "../results";
import { topicsOf } from "../topics";
import { CheckTopic, ChooseGroup, FindTopics, FollowPhrase, MoveGroup, RestoreGroup, SkipGroup } from "./topics-controls";
import { words, type Words } from "./words";

export const GROUP_FILTERS = ["open", "chosen", "skipped"] as const;
type Filter = (typeof GROUP_FILTERS)[number];
const FILTER_OF: Record<GroupState, Filter> = { open: "open", tasked: "chosen", followed: "chosen", skipped: "skipped" };
const PER_PAGE = 10;
/** More than this nobody decides in a month; the rest comes when these are decided. */
const MOST = 30;
const IN_GROUP = 10;
const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

const usd = (value: number, { format }: Pick<Words, "format">) => format.number(value, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** What a whole list costs at most, in words. `monthly`: it comes back every month while the measurement repeats itself. */
export async function ListEstimate({ monthly = false }: { monthly?: boolean }) {
  const [t, format] = await Promise.all([getTranslations("newTopics"), getFormatter()]);
  return <>{t(monthly ? "costMonthly" : "cost", { cost: usd(keywordsEstimate(false), { format }) })}</>;
}

/** Where the website stands for a phrase, in words. */
function placeText({ place, usual }: Pick<PhraseRow, "place" | "usual">, { t, place: range }: Words) {
  if (usual !== null) return range(usual);
  return place === null ? t("newTopics.notRead") : place === "none" ? t("audit.range.beyond") : range(rangeOf(place.rank));
}
const demandText = ({ median, isAsked }: Pick<PhraseRow, "median" | "isAsked">, { t, format }: Words) => (median !== null ? format.number(median) : t(isAsked ? "audit.noData" : "newTopics.notRead"));

function Row({ group, most, href, words: w }: { group: GroupRow; most: number; href: string; words: Words }) {
  const { t, format } = w;
  const { head, median, best, read, decision, phrases } = group;
  return (
    <li className="grid gap-1.5 border-t border-border py-3 text-sm">
      <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link id={`read-group-${head}`} href={href} scroll={false} className="min-w-0 font-medium underline underline-offset-4 [overflow-wrap:anywhere]">{head}</Link>
        <Badge variant={decision.kind === "unknown" ? "outline" : "secondary"}>{t(`newTopics.decision.${decision.kind}`)}</Badge>
      </span>
      {median !== null && <ShareBar value={median} of={most} />}
      <span className="text-xs text-text-secondary">
        {[median === null ? t("newTopics.noDemand") : t("newTopics.demand", { count: median, value: format.number(median) }), best ? t("newTopics.place", { place: placeText(best, w) }) : read === phrases.length ? t("newTopics.noPlace") : read ? t("newTopics.placeSome", { read, all: phrases.length }) : t("newTopics.placeNotRead"), t("newTopics.phrases", { count: phrases.length })].join(" · ")}
      </span>
    </li>
  );
}

/** What the page says first. */
function saidOf(view: View, open: GroupRow[], { t }: Words) {
  if (view.isUnderWay && !view.groups.length) return t("newTopics.making");
  if (!view.groups.length) return t(view.listedAt || view.typed ? "newTopics.nothing" : "newTopics.none");
  return open.length ? t("newTopics.toDecide", { count: open.length }) : t("newTopics.allDecided");
}

/** Who stands in the first ten of Google for the main phrase. Text only: these are other people's websites. */
async function FirstTen({ phrase: { callId, text, readAt }, day, words: { t } }: { phrase: PhraseRow; day: (at: Date) => string; words: Words }) {
  const answer = await stored(callId);
  const organic = answer && readSerp(answer).organic;
  if (!organic || organic.state !== "present") return null;
  const rows = organic.items.filter(({ rank_group: rank }) => rank <= FIRST_TEN);
  return (
    <Closed title={t("newTopics.firstTen")}>
      {readAt && <p className="text-xs text-muted-foreground">{t("newTopics.firstTenOf", { phrase: text, when: day(readAt) })}</p>}
      <ol className="grid gap-1 text-sm">{rows.map(({ rank_group: rank, url }) => <li key={rank} className="[overflow-wrap:anywhere]">{rank}. {URL.parse(url ?? "")?.host ?? t("audit.noData")}</li>)}</ol>
    </Closed>
  );
}

async function GroupSheet({ siteId, group, country, zone, back, choose, words: w }: { siteId: string; group: GroupRow; country: string | null; zone: string; back: string; choose: Choose; words: Words }) {
  const { t, format } = w;
  const { head, decision, phrases, state, purpose } = group;
  const [main] = phrases;
  const [topics, countryName] = [await withoutQueryValues(topicsOf(siteId)), country ? format.displayName(country, { type: "region" }) : null];
  const months = [...main.months].sort((a, b) => a.year - b.year || a.month - b.month).slice(-12);
  const month = ({ year, month: number }: { year: number; month: number }) => format.dateTime(new Date(Date.UTC(year, number - 1, 15)), { month: "short", year: "numeric", timeZone: "UTC" });
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone: zone });
  const path = decision.url && (URL.parse(decision.url)?.pathname ?? null);
  const isTask = decision.kind === "improve" || decision.kind === "article" || decision.kind === "offer_page";
  const rows = (some: PhraseRow[]) => some.map((one) => ({ key: one.id, cells: [
    <span key="text">{one.text}<span className="block text-xs text-muted-foreground">{[t(`positions.origins.${one.origin}`), one.impressions && t("newTopics.impressions", { value: format.number(one.impressions) })].filter(Boolean).join(" · ")}</span></span>,
    demandText(one, w), <span key="place">{placeText(one, w)}{one.usual === null && one.readAt && <span className="block text-xs text-muted-foreground">{t("newTopics.once", { when: day(one.readAt) })}</span>}</span>,
  ] }));
  const head3 = [t("positions.phrase"), t("metrics.phrase_demand.name"), t("positions.place")];
  return (
    <AddressSheet key={head} id={`group-${head}`} list="groups-list" name={head} title={head} about={`${t(`positions.groups.${purpose}`)} · ${t("newTopics.phrases", { count: phrases.length })}`} back={back}>
      <div className="grid justify-items-start gap-3" data-testid="group-decision">
        <h3 className="text-base font-medium">{t(`newTopics.decision.${decision.kind}`)}{decision.kind === "improve" && path ? `: ${path === "/" ? t("audit.home") : path}` : ""}</h3>
        <p className="max-w-[56ch] text-sm">{t(`newTopics.because.${decision.kind}`, { read: group.read, all: phrases.length })}</p>
        {state === "skipped" ? (
          <>
            {group.skipped && <p className="text-sm text-text-secondary">{t("newTopics.skippedOn", { reason: t(`newTopics.reasons.${group.skipped.reason}`), when: day(group.skipped.at), who: group.skipped.by ?? "–" })}</p>}
            <RestoreGroup siteId={siteId} head={head} />
          </>
        ) : group.taskId ? (
          <Link href={`/sites/${siteId}/tasks/${group.taskId}`} className={`${link} text-sm`}>{t("newTopics.toTask")}</Link>
        ) : isTask ? (
          <ChooseGroup siteId={siteId} head={head} choose={choose} />
        ) : main.followedId ? (
          <Link href={`/sites/${siteId}/google?phrase=${main.followedId}`} className={`${link} text-sm`}>{t("newTopics.isFollowed")}</Link>
        ) : (
          <FollowPhrase primary={decision.kind === "follow"} siteId={siteId} id={main.id} purpose={purpose} />
        )}
      </div>
      {months.length > 0 && (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">{t("newTopics.byMonth")}</h3>
          <DayBars label={t("newTopics.months", { phrase: head })} points={months.map((one) => ({ label: month(one), value: one.volume }))} average={false} />
          <p className="text-xs text-muted-foreground">{t("newTopics.estimated", { country: countryName ?? "–", when: main.askedAt ? day(main.askedAt) : "–" })}</p>
        </section>
      )}
      <Rows label={t("newTopics.inGroup")} head={head3} empty={t("audit.noData")} rows={rows(phrases.slice(0, IN_GROUP))} />
      <div className="grid gap-3">
        {phrases.length > IN_GROUP && <Rows isClosed label={t("newTopics.moreInGroup", { count: phrases.length - IN_GROUP })} head={head3} empty="" rows={rows(phrases.slice(IN_GROUP))} />}
        <FirstTen phrase={main} day={day} words={w} />
        <Closed title={t("positions.topic.title")}>
          <p className="text-sm text-text-secondary">{group.topic ? group.topic.question : t("newTopics.noTopic")}</p>
          {topics.length > 0 && <MoveGroup siteId={siteId} head={head} topicId={group.topic?.id ?? null} topics={topics} />}
        </Closed>
        {isTask && !main.followedId && state !== "skipped" && <Closed title={t("newTopics.followToo")}><FollowPhrase siteId={siteId} id={main.id} purpose={purpose} /></Closed>}
        {state !== "skipped" && <Closed title={t("newTopics.skipTitle")}><SkipGroup siteId={siteId} head={head} /></Closed>}
      </div>
    </AddressSheet>
  );
}

type Choose = (siteId: string, head: string) => Promise<Result>;
/** What people search for that the firm could answer, one group of phrases for each need, with what to do about it. `choose`: makes a task of a group. */
export async function NewTopics({ siteId, choose, show = "open", purpose, group, rows = PER_PAGE }: { siteId: string; choose: Choose; show?: Filter; purpose?: Purpose; group?: string; rows?: number }) {
  const [w, view] = await Promise.all([words(), withoutQueryValues(topicsView(siteId))]);
  if (!view) notFound();
  const { t, format } = w;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone: view.zone });
  const of = Map.groupBy(view.groups, ({ state }) => FILTER_OF[state]);
  const [open, inFilter] = [of.get("open") ?? [], of.get(show) ?? []];
  const kinds = new Set(inFilter.map((one) => one.purpose));
  const listed = inFilter.filter((one) => !purpose || one.purpose === purpose).slice(0, MOST);
  const shown = listed.slice(0, rows);
  const most = Math.max(1, ...listed.map(({ median }) => median ?? 0));
  const address = (more: Record<string, string | undefined>) => {
    const query = new URLSearchParams(Object.entries({ show: show === "open" ? undefined : show, purpose, ...more }).flatMap(([name, value]) => (value ? [[name, value]] : []))).toString();
    return `/sites/${siteId}/topics${query ? `?${query}` : ""}`;
  };
  const kept = rows > PER_PAGE ? String(rows) : undefined;
  const opened = group === undefined ? undefined : view.groups.find(({ head }) => head === group);
  const isFirst = !view.listedAt && !view.isUnderWay;
  const typedCost = t("newTopics.typed.help", { cost: usd(keywordsEstimate(true), w) });
  return (
    <div className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10" data-testid="new-topics">
      <div className="grid gap-5">
        <Conclusion>{saidOf(view, open.slice(0, MOST), w)}</Conclusion>
        {(view.listedAt || view.typed) && <p className="text-xs text-muted-foreground" data-testid="topics-fresh">{[view.listedAt && t("newTopics.listedAt", { when: day(view.listedAt) }), view.typed && t("newTopics.typed.last", { topic: view.typed.topic, when: view.typed.at ? day(view.typed.at) : "–" })].filter(Boolean).join(" · ")}</p>}
        {view.hasFailed && <StatusLine tone="error" items={[t("newTopics.failed")]} />}
        {view.isUnderWay && <RunProgress steps={view.steps} starting={t("newTopics.starting")} expect={t("newTopics.expect")} />}
        {isFirst && (
          <div className="grid justify-items-start gap-2">
            <p className="max-w-[56ch] text-sm text-text-secondary">{t("newTopics.about")}</p>
            <FindTopics primary siteId={siteId} label={t("newTopics.find")} />
            <p className="max-w-[56ch] text-xs text-muted-foreground"><ListEstimate /></p>
          </div>
        )}
      </div>

      {view.groups.length > 0 && (
        <Panel variant="plain" title={<span id="groups-list" tabIndex={-1}>{t("newTopics.list")}</span>} data-testid="groups">
          <div className="grid min-w-0 grid-cols-1 gap-4">
            <div className="flex min-w-0 flex-wrap gap-3">
              <SegmentedControl label={t("newTopics.filter")} value={show} items={GROUP_FILTERS.map((value) => ({ value, label: t(`newTopics.filters.${value}`), href: address({ show: value === "open" ? undefined : value, purpose: undefined }), count: of.get(value)?.length ?? 0 }))} />
              {(kinds.size > 1 || purpose) && <SegmentedControl label={t("positions.filter.purpose")} value={purpose ?? "all"} items={(["all", "offer", "advice"] as const).map((value) => ({ value, label: value === "all" ? t("positions.filter.all") : t(`positions.groups.${value}`), href: address({ purpose: value === "all" ? undefined : value }) }))} />}
            </div>
            {shown.length ? <ul>{shown.map((one) => <Row key={one.head} group={one} most={most} href={address({ group: one.head, rows: kept })} words={w} />)}</ul> : <p className="text-sm text-text-secondary">{t(`newTopics.emptyFilter.${show}`)}</p>}
            <ShowMore href={address({ rows: String(rows + PER_PAGE) })} next={listed[rows] && `read-group-${listed[rows].head}`}>{t("newTopics.more", { count: Math.min(PER_PAGE, listed.length - rows) })}</ShowMore>
          </div>
        </Panel>
      )}

      <div className="grid gap-3">
        {!view.isUnderWay && <Closed title={t("newTopics.typed.title")}><CheckTopic siteId={siteId} about={typedCost} /></Closed>}
        {!isFirst && (
          <WhereFrom>
            <p>{t("newTopics.how")}</p>
            <p>{t("newTopics.googleEstimate")}</p>
            {inFilter.length > MOST && <p>{t("newTopics.capped", { count: MOST, all: inFilter.length })}</p>}
            {view.isCut && <p>{t("newTopics.cut")}</p>}
            {!view.hasConsole && <p>{t("newTopics.noConsole")} <Link href={`/sites/${siteId}/connect`} className={link}>{t("traffic.connect")}</Link></p>}
            {view.partly.length > 0 && <p>{t("newTopics.partly", { steps: view.partly.map((key) => t(`runs.steps.${key}`)).join(", ") })}</p>}
            <p>{view.nextAt ? t("costs.rhythm.nextTime", { when: day(view.nextAt) }) : t(view.isRepeating ? "newTopics.soon" : "newTopics.notRepeating")}</p>
            {!view.isUnderWay && <div className="grid justify-items-start gap-2"><FindTopics siteId={siteId} label={t("newTopics.findAgain")} /><span className="text-xs"><ListEstimate /></span></div>}
          </WhereFrom>
        )}
      </div>
      {opened && <GroupSheet siteId={siteId} group={opened} country={view.country} zone={view.zone} back={address({ rows: kept })} choose={choose} words={w} />}
    </div>
  );
}

/** The groups that one page of the website stands in, or should. */
export async function PageGroups({ siteId, isPage }: { siteId: string; isPage: (address: string) => boolean }) {
  const [t, groups] = await Promise.all([getTranslations(), withoutQueryValues(groupsOf(siteId))]);
  const own = groups.filter(({ state, decision, phrases }) => state !== "skipped" && [decision.url, ...phrases.map(({ place }) => (place && place !== "none" ? place.url : null))].some((url) => url && isPage(url)));
  if (!own.length) return null;
  return (
    <Closed title={t("newTopics.onPage")} count={own.length}>
      <ul className="grid gap-2 text-sm">
        {own.slice(0, IN_GROUP).map(({ head, decision }) => <li key={head}><Link href={`/sites/${siteId}/topics?${new URLSearchParams({ group: head })}`} className={link}>{head}</Link> <span className="text-xs text-muted-foreground">{t(`newTopics.decision.${decision.kind}`)}</span></li>)}
      </ul>
    </Closed>
  );
}
