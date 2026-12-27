import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { FilterBar } from "@/components/filter-bar";
import { FormMessage } from "@/components/form-message";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { withoutQueryValues } from "@/platform/db/client";
import { PURPOSES, type Purpose } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import type { PositionFigure } from "../metrics";
import { candidates, shortList } from "../propose";
import { clicksOf } from "../view";
import { mapsWorse, placesNow } from "./headline";
import { Course, Opening, PlacesFrom, TextLink } from "./opening";
import { AddPhrase, Chooser, ProposeButton } from "./phrase-controls";
import { PhraseFigure } from "./phrase-figure";
import { PhraseSheet } from "./phrase-sheet";
import { about, byNeed, PhraseTable } from "./phrase-table";
import { words } from "./words";

/** What the address asks for. `choose`: the list to choose from is open; `partial`, when one of its sources did not answer. */
type Asked = { figure?: PositionFigure; choose?: "1" | "partial"; phrase?: string; purpose?: Purpose; service?: string; topic?: "none"; /** Which page of the table. */ rows?: number };
/** Phrases on a page of the table. */
const PAGE = 25;

/** Where the website stands in Google for the phrases a person chose. */
export async function Positions({ siteId, figure, choose, phrase, rows = 1, ...asked }: Asked & { siteId: string }) {
  const [w, now, clicks, maps] = await Promise.all([words(), placesNow(siteId, "google"), withoutQueryValues(clicksOf(siteId)), mapsWorse(siteId)]);
  if (!now) return null;
  const { t } = w;
  const { phrases, today } = now;
  const known = phrases.length || choose ? shortList(await withoutQueryValues(candidates(siteId))) : { list: [], more: 0 };
  const list = known.list.map((one) => ({ id: one.id, text: one.text, purpose: one.purpose, about: about(one, w) }));
  if (choose)
    return (
      <Panel variant="plain" title={t("positions.choose.title")} description={t(phrases.length ? "positions.choose.later" : "positions.choose.about")} data-testid="phrase-chooser">
        <div className="grid grid-cols-1 min-w-0 gap-4">
          <FormMessage error={choose === "partial" ? t("positions.choose.partial") : null} />
          {known.more > 0 && <p className="text-sm text-text-secondary">{t("positions.choose.shown", { shown: list.length, total: list.length + known.more })}</p>}
          {list.length ? <Chooser siteId={siteId} followed={phrases.length} list={list} paused={!!now.pausedSince} /> : <EmptyState headingLevel={3} title={t("positions.choose.none")} description={t("positions.choose.noneHelp")} action={<Link href={`/sites/${siteId}/google`} className={buttonVariants({ variant: "secondary" })}>{t("positions.choose.back")}</Link>} />}
        </div>
      </Panel>
    );
  const services = [...new Set(phrases.flatMap(({ service }) => service ?? []))].sort();
  // The address is typed by anybody: a service nobody has is as if it said nothing.
  const view = { ...asked, service: services.find((one) => one === asked.service) };
  const address = (to: Record<string, string | undefined>) => {
    const query = new URLSearchParams(Object.entries(to).flatMap(([name, value]) => (value ? [[name, value]] : []))).toString();
    return `/sites/${siteId}/google${query ? `?${query}` : ""}`;
  };
  const shown = byNeed(phrases).filter((one) => (!view.purpose || one.purpose === view.purpose) && (!view.service || one.service === view.service) && (!view.topic || !one.topicId));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const page = Math.min(rows, pages);
  /** The list as it stands behind a sheet. */
  const kept = { ...view, rows: page > 1 ? `${page}` : undefined };
  const opened = phrases.find(({ id }) => id === phrase);
  const chips = [
    ...(view.purpose ? [{ key: "purpose", label: t(`positions.groups.${view.purpose}`), rest: { ...view, purpose: undefined } }] : []),
    ...(view.service ? [{ key: "service", label: view.service, rest: { ...view, service: undefined } }] : []),
    ...(view.topic ? [{ key: "topic", label: t("positions.topic.none"), rest: { ...view, topic: undefined } }] : []),
  ].map(({ key, label, rest }) => ({ key, label, removeLabel: label, removeHref: address(rest) }));
  const figureHref = (metric: string) => address({ ...kept, figure: metric });
  return (
    <div className="grid grid-cols-1 min-w-0 gap-10" data-testid="positions">
      {!phrases.length ? (
        <EmptyState headingLevel={2} title={t("positions.empty")} description={now.pausedSince ? t("positions.paused", { when: w.day(now.pausedSince) }) : t("positions.emptyHelp")} action={<ProposeButton siteId={siteId} primary />} />
      ) : (
        <>
          <Opening now={now} surface="google" href={figureHref} words={w}>
            {/* Maps are on the other tab, and what got worse there is said on the first view. */}
            {maps && <p className="max-w-[34em] text-sm" data-testid="maps-worse">{t("overview.worse", { name: maps.name, thenHits: maps.then.hits, thenOf: maps.then.of, hits: maps.now.hits, of: maps.now.of })} <TextLink href={address({ surface: "maps" })}>{t("positions.tab.maps")}</TextLink></p>}
          </Opening>
          <Course now={now} surface="google" words={w} />
          <Panel variant="plain" title={<span id="positions-list" tabIndex={-1}>{t("positions.before.phrases")}</span>}>
            <div className="grid grid-cols-1 min-w-0 gap-3">
              <FilterBar chips={chips} clearHref={address({})}>
                <LiveFilterForm className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3 sm:max-w-3xl">
                  {[
                    { name: "purpose", label: t("positions.filter.purpose"), value: view.purpose, options: PURPOSES.map((value) => ({ value, label: t(`positions.groups.${value}`) })) },
                    ...(services.length ? [{ name: "service", label: t("positions.filter.service"), value: view.service, options: services.map((value) => ({ value, label: value })) }] : []),
                    { name: "topic", label: t("positions.topic.title"), value: view.topic, options: [{ value: "none", label: t("positions.topic.none") }] },
                  ].map(({ name, label, value, options }) => (
                    <div key={name} className="grid min-w-0 gap-1.5">
                      <Label htmlFor={`filter-${name}`}>{label}</Label>
                      <Select id={`filter-${name}`} name={name} defaultValue={value ?? ""} markActive options={[{ value: "", label: t("positions.filter.all") }, ...options]} />
                    </div>
                  ))}
                </LiveFilterForm>
              </FilterBar>
              {shown.length ? <PhraseTable label={t("positions.title")} id="phrase" phrases={shown.slice((page - 1) * PAGE, page * PAGE)} all={phrases} clicks={clicks} href={(id) => address({ ...kept, phrase: id })} words={w} /> : <p className="text-sm text-text-secondary">{t("positions.filter.nothing")}</p>}
              {pages > 1 && (
                <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 text-sm">
                  {page > 1 && <Link href={address({ ...view, rows: `${page - 1}` })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.previous")}</Link>}
                  <span>{t("costs.pageOf", { page, pages })}</span>
                  {page < pages && <Link href={address({ ...view, rows: `${page + 1}` })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.next")}</Link>}
                </nav>
              )}
              {!clicks && <p className="max-w-[34em] text-xs text-muted-foreground" data-testid="phrase-clicks">{t("positions.clicks.missing")} <TextLink href={`/sites/${siteId}/connect`}>{t("traffic.connect")}</TextLink></p>}
            </div>
          </Panel>
          <div className="grid min-w-0 gap-4">
            <Explain isWide label={t("positions.add.title")}>
              <p>{t("positions.add.about")}</p>
              <AddPhrase siteId={siteId} list={list} />
            </Explain>
            <PlacesFrom now={now} surface="google" href={figureHref} figures={clicks ? ["phrase_impressions", "phrase_clicks"] : []} words={w}>
              {/* Two sources stand side by side and are never one number. */}
              {clicks && <p data-testid="phrase-clicks">{t("positions.clicks.about", { from: w.day(clicks.from), to: w.day(clicks.to) })} {t(clicks.isShort ? "positions.clicks.short" : "positions.clicks.rare")}</p>}
            </PlacesFrom>
          </div>
        </>
      )}
      {figure && <PhraseFigure metric={figure} now={now} clicks={clicks} back={address(kept)} words={w} />}
      {opened && !figure && <PhraseSheet siteId={siteId} zone={now.zone} today={today} phrase={opened} clicks={clicks} back={address(kept)} pageHref={(url) => address({ ...kept, page: url })} words={w} />}
    </div>
  );
}
