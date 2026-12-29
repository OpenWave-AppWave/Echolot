import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import type { PlaceReason } from "@/platform/db/schema";
import { Conclusion, NumberLink, WhereFrom } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { ShowMore } from "@/platform/shell/show-more";
import type { Shown, View } from "../view";
import { PlaceSheet } from "./place-sheet";

const FIGURES = { linking: "linking_domains", gained: "links_gained", lost: "links_lost" } as const;
type Part = keyof typeof FIGURES;
const PARTS = Object.keys(FIGURES) as Part[];
export const LINK_FIGURES = Object.values(FIGURES);
export type LinkFigure = (typeof LINK_FIGURES)[number];
/** One count of websites, as the audit stored it. */
type Count = { at: Date; count: number; isWhole: boolean; hosts: string[]; since: string | null };
export type Counts = { [Of in Part]: Count | null } & { isClosed: boolean; isPartial: boolean; history: Count[] };

const LINES = 8;
export const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

export async function wordsOf(zone: string) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  return {
    t, format,
    day: (at: Date | string) => format.dateTime(new Date(at), { dateStyle: "medium", timeZone: zone }),
    /** A day of a calendar is the same in every zone. */
    date: (day: string) => format.dateTime(new Date(`${day.slice(0, 10)}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" }),
    /** An address that a stranger's website named: only a web page can be opened. */
    outward: (href: string, text: ReactNode) => {
      const url = URL.parse(href);
      return url && /^https?:$/.test(url.protocol) ? <a href={url.href} target="_blank" rel="noopener noreferrer nofollow" className={link}>{text}<span className="sr-only"> ({t("register.newTab")})</span></a> : <>{text}</>;
    },
  };
}
export type Words = Awaited<ReturnType<typeof wordsOf>>;

/** Why the firm should be there, in one line. */
export function whyOf(reason: PlaceReason, { t }: Words): string {
  if (reason.code === "cited") return t("links.why.cited", { count: reason.answers, of: reason.of });
  if (reason.code === "press" || reason.code === "rivals") return t(`links.why.${reason.code}`, { count: reason.firms });
  return t(`links.why.${reason.code}`);
}

/** What stands in place of a reason that does not hold now. */
export function withoutReason({ state, reasons, checked }: Shown, { t }: Words): string {
  if (state === "linked" && checked?.linkAt) return checked.linkAt;
  return t(!reasons.length ? "links.noReason" : checked ? "links.notConfirmed" : "links.sheet.notSeen");
}

function Line({ one, href, words }: { one: Shown; href: string; words: Words }) {
  const { t, date, day } = words;
  const [first, ...more] = one.standing;
  return (
    <li className="grid gap-x-6 gap-y-1 border-t border-border py-3 text-sm @2xl/main:grid-cols-[minmax(0,1fr)_auto]" data-testid="place">
      <span className="grid min-w-0 gap-0.5">
        <span><Link id={`read-place-${one.id}`} href={href} scroll={false} className={`${link} font-medium`}>{one.host}</Link></span>
        <span className="text-text-secondary [overflow-wrap:anywhere]">{first ? whyOf(first, words) : withoutReason(one, words)}{more.length > 0 && ` · ${t("links.moreReasons", { count: more.length })}`}</span>
      </span>
      {one.state !== "todo" && (
        <span className="text-text-secondary @2xl/main:text-right">
          <span className={one.state === "gone" ? "text-destructive" : undefined}>{t(`links.states.${one.state}`)}</span>
          <span className="block text-xs text-muted-foreground">{one.nextOn && one.state === "sent" ? t("links.comeBack", { when: date(one.nextOn) }) : day(one.changedAt)}{one.isPlain && ` · ${t("links.plain")}`}</span>
        </span>
      )}
    </li>
  );
}

function Behind({ figure, counts, back, words }: { figure: LinkFigure; counts: Counts | null; back: string; words: Words }) {
  const { t, format, day, date, outward } = words;
  const part = PARTS.find((one) => FIGURES[one] === figure)!;
  const count = counts?.[part] ?? null;
  const said = ({ count: value, isWhole }: Count) => (isWhole ? format.number(value) : t("links.atLeast", { count: value }));
  const before = part === "linking" ? counts?.history.filter(({ at }) => at !== counts.linking?.at)[0] : undefined;
  return (
    <FigureSheet metric={figure} back={back} value={count && said(count)} of={count?.since ? t("links.since", { when: date(count.since) }) : t("links.ofBase")} measured={count && day(count.at)} reference={before && t("links.before", { value: said(before), when: day(before.at) })}>
      <Rows label={t("figure.rows")} isTitled={false} head={[t("links.website")]} empty={count ? t("links.none") : t("audit.noData")} rows={(count?.hosts ?? []).map((host) => ({ key: host, cells: [outward(`https://${host}/`, host)] }))}
        note={count && count.count > count.hosts.length && <p className="text-xs text-muted-foreground">{t("figure.shown", { shown: count.hosts.length, total: count.count })}</p>} />
      {part === "linking" && counts && counts.history.length > 1 && <Rows label={t("links.history")} head={[t("links.readOn"), t("metrics.linking_domains.name")]} empty="" rows={counts.history.map((one) => ({ key: one.at.toISOString(), cells: [day(one.at), said(one)] }))} />}
    </FigureSheet>
  );
}

/** Where the firm should be on other websites and why, with what was done about each. `counts`: websites that link to us, from the audit. */
export async function Links({ siteId, view, counts, figure, place, rows = LINES }: { siteId: string; view: View; counts: Counts | null; figure?: LinkFigure; place?: string; /** Lines of places to take. */ rows?: number }) {
  const words = await wordsOf(view.zone);
  const { t, format, day, date } = words;
  const here = `/sites/${siteId}/google/links`;
  const href = (more: Record<string, string>) => `${here}?${new URLSearchParams({ ...(rows > LINES && { rows: `${rows}` }), ...more })}`;
  const back = rows > LINES ? href({}) : here;
  const { open, waiting } = view;
  const [taken, dropped] = [view.taken.filter(({ state }) => state !== "dropped"), view.taken.filter(({ state }) => state === "dropped")];
  const gone = taken.filter(({ state }) => state === "gone");
  const opened = place && [...open, ...view.taken].find(({ id }) => id === place);
  const said = !view.gatheredAt && !open.length && !taken.length ? t("links.notGathered")
    : gone.length ? t("links.gone", { count: gone.length })
    : open.length ? t("links.toDo", { count: open.length })
    : view.toOpen ? t("links.toOpen", { count: view.toOpen })
    : t(counts?.isPartial ? "links.partial" : "links.nothingToDo");
  const line = (one: Shown) => <Line key={one.id} one={one} href={href({ place: one.id })} words={words} />;
  return (
    <div className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10" data-testid="links">
      <div className="grid gap-5">
        <Conclusion>{said}</Conclusion>
        {counts && (
          <FigureRow primary className="grid-cols-1 @md/main:grid-cols-3">
            {PARTS.map((part) => {
              const count = counts[part];
              const value = count ? (count.isWhole ? format.number(count.count) : t("links.atLeast", { count: count.count })) : null;
              return <Figure key={part} size="lg" label={t(`metrics.${FIGURES[part]}.name`)} value={<NumberLink metric={FIGURES[part]} label={t(`metrics.${FIGURES[part]}.name`)} href={href({ figure: FIGURES[part] })} value={value ?? t("audit.noData")}>{value ?? <span className="text-muted-foreground">—</span>}</NumberLink>}
                note={!count ? t(counts.isClosed ? "links.noAccess" : "links.notRead") : count.since ? t("links.since", { when: date(count.since) }) : t("links.readAt", { when: day(count.at) })} />;
            })}
          </FigureRow>
        )}
        <p className="max-w-[56ch] text-sm text-text-secondary" data-testid="links-status">
          {view.isLooking ? t("links.looking") : view.checkedAt ? t("links.checkedOn", { when: day(view.checkedAt) }) : t("links.notChecked")} {!view.isLooking && view.nextAt && t("links.nextOn", { when: day(view.nextAt) })}
        </p>
      </div>
      {(open.length > 0 || view.gatheredAt) && (
        <Panel variant="plain" title={<span id="places-list" tabIndex={-1}>{t("links.open")}</span>} data-testid="places-open">
          {open.length ? (
            <div className="grid gap-4">
              <ul>{open.slice(0, rows).map(line)}</ul>
              <ShowMore href={`${here}?rows=${rows + LINES}`} next={open[rows] && `read-place-${open[rows].id}`}>{t("links.more", { count: open.length - rows })}</ShowMore>
              {waiting > 0 && open.length <= rows && <p className="text-xs text-muted-foreground">{t("links.waiting", { count: waiting })}</p>}
            </div>
          ) : <p className="max-w-[56ch] text-sm text-text-secondary">{t(counts?.isPartial ? "links.partialList" : "links.nothingOpen")}</p>}
        </Panel>
      )}
      {taken.length > 0 && <Panel variant="plain" title={t("links.taken")} data-testid="places-taken"><ul>{taken.map(line)}</ul></Panel>}
      <div className="grid gap-3">
        {dropped.length > 0 && <Closed title={t("links.dropped")} count={dropped.length}><ul>{dropped.map(line)}</ul></Closed>}
        <WhereFrom>
          <p>{t("links.how")}</p>
          {counts?.isPartial && <p>{t("links.partialList")}</p>}
          {view.unseen > 0 && <p>{t("links.unseen", { count: view.unseen })}</p>}
          <p>{t("links.howChecked")}</p>
          <p>{t("links.howGone")}</p>
          <p>{t("links.ourLimits")}</p>
        </WhereFrom>
      </div>
      {opened ? <PlaceSheet siteId={siteId} one={opened} isLooking={view.isLooking} language={view.language} back={back} words={words} /> : figure && <Behind figure={figure} counts={counts} back={back} words={words} />}
    </div>
  );
}
