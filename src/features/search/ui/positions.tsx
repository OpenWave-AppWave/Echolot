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
import { FigureLink } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import type { PositionFigure } from "../metrics";
import { candidates, shortList } from "../propose";
import { type Clicks, clicksOf, positionsOf } from "../view";
import { Course, Headline, LeftFirstTen } from "./headline";
import { AddPhrase, Chooser, ProposeButton } from "./phrase-controls";
import { PhraseFigure } from "./phrase-figure";
import { PhraseSheet } from "./phrase-sheet";
import { about, PhraseTable } from "./phrase-table";
import { type Words, words } from "./words";

/** What the address asks for. `choose`: the list to choose from is open; `partial`, when one of its sources did not answer. */
type Asked = { figure?: PositionFigure; choose?: "1" | "partial"; phrase?: string; purpose?: Purpose; service?: string; topic?: "none" };

/** Where the website stands in Google for the phrases a person chose. */
export async function Positions({ siteId, figure, choose, phrase, ...asked }: Asked & { siteId: string }) {
  const [w, now, clicks] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId)), withoutQueryValues(clicksOf(siteId))]);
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
  const shown = phrases.filter((one) => (!view.purpose || one.purpose === view.purpose) && (!view.service || one.service === view.service) && (!view.topic || !one.topicId));
  const opened = phrases.find(({ id }) => id === phrase);
  const chips = [
    ...(view.purpose ? [{ key: "purpose", label: t(`positions.groups.${view.purpose}`), rest: { ...view, purpose: undefined } }] : []),
    ...(view.service ? [{ key: "service", label: view.service, rest: { ...view, service: undefined } }] : []),
    ...(view.topic ? [{ key: "topic", label: t("positions.topic.none"), rest: { ...view, topic: undefined } }] : []),
  ].map(({ key, label, rest }) => ({ key, label, removeLabel: label, removeHref: address(rest) }));
  return (
    <Panel variant="plain" title={<span id="positions-list" tabIndex={-1}>{t("positions.title")}</span>} data-testid="positions">
      {!phrases.length ? (
        <EmptyState headingLevel={3} title={t("positions.empty")} description={now.pausedSince ? t("positions.paused", { when: w.day(now.pausedSince) }) : t("positions.emptyHelp")} action={<ProposeButton siteId={siteId} primary />} />
      ) : (
        <div className="grid grid-cols-1 min-w-0 gap-8">
          <div className="max-w-2xl" data-testid="positions-headline"><Headline siteId={siteId} now={now} words={w} /></div>
          <LeftFirstTen siteId={siteId} now={now} words={w} />
          <Course now={now} words={w} />
          <div className="grid grid-cols-1 min-w-0 gap-3">
            <p className="text-sm" data-testid="phrases-read">
              {t("positions.readToday", { count: phrases.filter(({ last }) => last?.day === today).length, all: phrases.length })} <FigureLink metric="phrases_read" href={address({ ...view, figure: "phrases_read" })} />
            </p>
            {!clicks && <SearchConsole siteId={siteId} clicks={clicks} words={w} />}
            <FilterBar chips={chips} clearHref={address({})}>
              <LiveFilterForm className="grid gap-3 sm:grid-cols-3 sm:max-w-3xl">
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
            {shown.length ? <PhraseTable siteId={siteId} phrases={shown} clicks={clicks} href={(id) => address({ ...view, phrase: id })} figureHref={(metric) => address({ ...view, figure: metric })} words={w} /> : <p className="text-sm text-text-secondary">{t("positions.filter.nothing")}</p>}
          </div>
          <section className="grid grid-cols-1 max-w-2xl gap-3">
            <h3 className="text-sm font-medium">{t("positions.add.title")}</h3>
            <AddPhrase siteId={siteId} list={list} />
          </section>
          <Explain label={t("positions.how")}>
            <p>{now.pausedSince ? t("positions.paused", { when: w.day(now.pausedSince) }) : t("positions.about")}</p>
            <p>{t("positions.single", { days: DAYS_NEEDED })}</p>
            {now.course.length > 0 && <p>{t("positions.course.about")}</p>}
            {clicks && <SearchConsole siteId={siteId} clicks={clicks} words={w} />}
            <p>{t("positions.add.title")}: {t("positions.add.about")}</p>
          </Explain>
        </div>
      )}
      {figure && <PhraseFigure metric={figure} now={now} clicks={clicks} back={address(view)} words={w} />}
      {opened && !figure && <PhraseSheet siteId={siteId} zone={now.zone} today={today} phrase={opened} clicks={clicks} back={address(view)} pageHref={(url) => address({ ...view, page: url })} words={w} />}
    </Panel>
  );
}

/** Two sources stand side by side and are never one number: which days the clicks are of, or what they need. */
function SearchConsole({ siteId, clicks, words: { t, day } }: { siteId: string; clicks: Clicks; words: Words }) {
  return (
    <p className="text-sm" data-testid="phrase-clicks">
      {clicks ? `${t("positions.clicks.about", { from: day(clicks.from), to: day(clicks.to) })} ${t(clicks.isShort ? "positions.clicks.short" : "positions.clicks.rare")}` : <>{t("positions.clicks.missing")} <Link href={`/sites/${siteId}/connect`} className="underline underline-offset-4">{t("traffic.connect")}</Link></>}
    </p>
  );
}
