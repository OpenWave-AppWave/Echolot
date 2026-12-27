import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { DeltaChip } from "@/components/delta-chip";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { asUnit, Conclusion, NumberLink } from "@/platform/shell/calm";
import { type Pair, type SourceView, WINDOW_DAYS } from "../traffic";
import { Days, dayText, figureHref, type Words, words } from "./figures";
import { pictureOf, readTraffic } from "./read";

const link = "inline-flex min-h-6 items-center underline underline-offset-4";

/** The days a figure counts, and by how much it differs from as many days before. No word of better or worse: nothing here knows what a usual difference is. */
function Period({ pair: { now, before }, words: { t, format } }: { pair: Pair; words: Words }) {
  if (now === null || !before) return <>{t("lastDays", { count: WINDOW_DAYS })}</>;
  const change = Math.round(((now - before) / before) * 100) / 100;
  const text = format.number(change, { style: "percent", signDisplay: "exceptZero" });
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <DeltaChip direction={change > 0 ? "up" : change < 0 ? "down" : "same"} text={text} sentence={text} />
      {/* The chip is the number of this sentence. */}
      <span>{t("overBefore", { change: "" }).trim()}</span>
    </span>
  );
}

/** Why a figure has no number, with the way to get it where a person can do something. */
async function Missing({ siteId, kind, source, collected, words: { t } }: { siteId: string; kind: "gsc" | "ga4"; source: SourceView; collected: number | null; words: Words }) {
  const all = await getTranslations();
  if (collected !== null) return <>{t("collected", { days: collected })}</>;
  if (source.state === "connected") return <>{t(source.until || source.sync.history ? "noData" : "notRead")}</>;
  const name = all(`connections.name.${kind}`);
  return (
    <>
      {t("noData")}{" "}
      <Link href={`/sites/${siteId}/connect?open=google`} className={link}>
        {source.state === "needs_attention" ? <>{all("connections.fix")}<span className="sr-only">: {name}</span></> : <><span aria-hidden>{t("connectOne")}</span><span className="sr-only">{t("connectNamed", { name })}</span></>}
      </Link>
    </>
  );
}

/**
 * What the traffic page says first: how many sessions came from AI, three figures of three sources that are never added up,
 * and one of them by day. `logs`: the figure of the server logs with its days, what is wrong with it, and its own picture for
 * a website without one from Google.
 */
export async function TrafficFirstView({ siteId, logs }: { siteId: string; logs: { figure: ReactNode; period: string | null; trouble: ReactNode[] | null; picture: ReactNode } }) {
  const [w, all, { gsc, ga4, search, analytics, about }] = await Promise.all([words(), getTranslations(), readTraffic(siteId)]);
  const { t, format } = w;
  const [ai, sessions, clicks] = [analytics?.ai.now ?? null, analytics?.sessions.now ?? null, search?.clicks.now ?? null];
  const isKnown = ai !== null && sessions !== null;
  const says = isKnown ? (!sessions ? "nothing" : ai ? "known" : "never") : ga4.state === "connected" ? "none" : "off";
  const days = (key: "periodAnalytics" | "periodSearch", { from, to }: { from: string; to: string }) => t(`beforeZero.${key}`, { from: dayText(from, w), to: dayText(to, w) });
  const periods = [isKnown && days("periodAnalytics", analytics!), clicks !== null && days("periodSearch", search!), logs.period, isKnown && !ai && sessions > 0 && t("fromAi.cookies")].filter(Boolean);
  // Numbers that stand above and no longer follow the website. A source without a number says it in its place.
  const old = ([["ga4", ga4, isKnown], ["gsc", gsc, clicks !== null]] as const).filter(([, { state, until }, isShown]) => isShown && until && state !== "connected").map(([kind, { state, until }]) => (
    <span key={kind}>
      {all(`connections.name.${kind}`)}: {t(state === "needs_attention" ? "lostWith" : "goneWith", { when: dayText(until!, w) })}{" "}
      <Link href={`/sites/${siteId}/connect?open=google`} className={link}>{t(state === "needs_attention" ? "fix" : "connect")}</Link>
    </span>
  ));
  // Numbers that may be of another website.
  const address = about.host + about.basePath;
  const other = [
    isKnown && ga4.matches === false && <span key="ga4-other" className="[overflow-wrap:anywhere]">{all("connections.name.ga4")}: {t("analytics.otherStream", { address })}</span>,
    clicks !== null && gsc.matches === false && <span key="gsc-other" className="[overflow-wrap:anywhere]">{all("connections.name.gsc")}: {all("google.mismatch.gsc", { address })}</span>,
  ].filter(Boolean);
  const trouble = [...other, ...old, ...(logs.trouble ?? [])];
  const picture = pictureOf(analytics, search);
  const drawn = picture === "sessions" ? analytics! : search;
  const name = { sessions: t("fromAiShort"), clicks: t("clicksShort") };
  return (
    <div className="grid grid-cols-1 min-w-0 gap-10" data-testid="traffic-first">
      <div className="grid grid-cols-1 min-w-0 gap-5">
        <Conclusion>{t(`fromAi.${says}`, { hits: ai ?? 0, of: sessions ?? 0 })}</Conclusion>
        <FigureRow primary>
          <Figure
            size="lg" label={name.sessions}
            value={isKnown && (
              <NumberLink metric="ai_sessions" href={figureHref(siteId, "ai_sessions")} label={name.sessions} value={all("analysis.fraction", { hits: ai, of: sessions })}>
                {/* Thousands of sessions do not fit beside the number on a phone. */}
                <span className="whitespace-normal @xl/main:whitespace-nowrap">{all.rich("overview.large.of", { hits: ai, of: sessions, unit: asUnit })}</span>
              </NumberLink>
            ) || null}
            note={isKnown ? <Period pair={analytics!.ai} words={w} /> : <Missing siteId={siteId} kind="ga4" source={ga4} collected={analytics?.collected ?? null} words={w} />}
          />
          <Figure
            size="lg" label={name.clicks}
            value={clicks === null ? null : <NumberLink metric="google_clicks" href={figureHref(siteId, "google_clicks")} label={name.clicks} value={format.number(clicks)} />}
            note={clicks !== null ? <Period pair={search!.clicks} words={w} /> : <Missing siteId={siteId} kind="gsc" source={gsc} collected={search?.collected ?? null} words={w} />}
          />
          {logs.figure}
        </FigureRow>
        {periods.length > 0 && <p className="max-w-[56ch] text-xs text-muted-foreground" data-testid="traffic-days">{periods.join(" ")}</p>}
        {trouble.length > 0 && <StatusLine tone={other.length > 0 || (old.length > 0 && [ga4, gsc].some(({ state }) => state === "needs_attention")) ? "error" : "stale"} items={trouble} className="[&_li]:max-w-[56ch]" />}
      </div>
      {picture && drawn ? (
        <Panel variant="plain" title={name[picture]} description={t("byDay")} data-testid="traffic-picture">
          <Days label={name[picture]} isTitled={false} days={picture === "sessions" ? analytics!.days : search!.clicksDaily} from={drawn.from} to={drawn.to} words={w} />
        </Panel>
      ) : (
        logs.picture
      )}
    </div>
  );
}
