import Link from "next/link";
import { Ledger } from "@/components/ledger";
import { LinkChip } from "@/components/link-chip";
import { Panel } from "@/components/panel";
import { RankBars } from "@/components/rank-bars";
import { code } from "@/platform/db/question-kinds";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import type { Analysis as Data, Mention } from "../analysis/page";
import type { Format, Shown, T } from "./analysis";
import { type Corrected, DomainType } from "./corrections";

export const DOMAINS = 20;
/** Bars compare named things only from three on, and at most twelve can be told apart. */
const BARS = { least: 3, most: 12 };

export const kindOf = ({ rival, type }: Data["domains"]["all"][number], t: T) => (rival ? t("analysis.rival", { name: rival }) : t(type ? `analysis.types.${type}` : "analysis.untyped"));

/** Whom the answers to buying questions cite. */
export function Sources({ data: { domains: { all, own, rows }, report: { us: { host } } }, id: siteId, corrected, here, search, measuredAt, language, t }: Shown & { corrected: Corrected }) {
  const text = (hits: number) => t("analysis.inAnswers", { hits, of: own.of });
  const cited = [
    ...(own.cited ? [{ key: "own", name: host, own: t("analysis.ownSite"), count: own.cited, text: text(own.cited) }] : []),
    ...all.map((one) => ({ key: one.host, name: one.host, detail: kindOf(one, t), count: one.answers, text: text(one.answers) })),
  ].toSorted((a, b) => b.count - a.count);
  const bars = cited.slice(0, BARS.most);
  return (
    <Panel variant="plain" title={t("analysis.sources")} description={`${t("metrics.domain_answers.what")} ${t("analysis.sourcesHelp")}`}>
      <div className="grid gap-4">
        {own.of > 0 && <p className="text-sm">{t("analysis.ownCited", own)} {own.found > 0 && t("analysis.ownFound", { count: own.found })}</p>}
        {bars.length >= BARS.least && <RankBars label={t("analysis.sources")} items={bars} emptyNote={t("analysis.noSources")} />}
        {cited.length > bars.length && <p className="text-sm text-text-secondary">{t("analysis.barsMore", { count: cited.length - bars.length })}</p>}
        {own.of > 0 && <p className="text-xs text-muted-foreground"><FigureLink metric="domain_answers" href={`${here}?figure=domain_answers`} /></p>}
        {all.length === 0 ? (
          <p className="text-sm text-text-secondary">{t("analysis.noSources")}</p>
        ) : (
          <ul className="grid" data-testid="domains">
            {all.slice(0, DOMAINS).map((one) => (
              <li key={one.host} className="grid gap-x-6 gap-y-2 border-b border-border py-3 text-sm @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @2xl:items-center">
                <div className="min-w-0"><LinkChip href={`https://${one.host}/`} newTab={t("register.newTab")}>{one.host}</LinkChip></div>
                <div className="grid">
                  <span className="tabular-nums">{text(one.answers)}</span>
                  <span className="text-text-secondary">{one.placed ? t("analysis.namedIn", { hits: one.named, of: one.placed }) : t("tools.noData")}</span>
                </div>
                {one.rival ? <span className="text-text-secondary @2xl:w-48">{t("analysis.rival", { name: one.rival })}</span> : <DomainType siteId={siteId} host={one.host} type={one.type} corrected={corrected} />}
              </li>
            ))}
          </ul>
        )}
        {all.length > DOMAINS && <p className="text-sm text-text-secondary">{t("analysis.domainsMore", { count: all.length - DOMAINS })}</p>}
      </div>
      {search.figure === "domain_answers" && own.of > 0 && (
        <FigureSheet metric="domain_answers" of={t("analysis.countedIn.answers", { count: `${own.of}` })} measured={measuredAt} back={here}>
          <ul className="grid">
            {rows.map(({ one, hosts }) => (
              <li key={one.id} className="grid gap-1 border-b border-border py-2 text-sm [overflow-wrap:anywhere]">
                <Link href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="underline underline-offset-4">{code(one.position)} <span lang={language}>{one.question}</span></Link>
                <span className="text-xs text-muted-foreground">{t(`answers.platform.${one.platform}`)}, {t("analysis.answerNumber", { number: one.repetition })}</span>
                <span>{hosts.length ? hosts.join(", ") : t("audit.nothing")}</span>
              </li>
            ))}
          </ul>
        </FigureSheet>
      )}
    </Panel>
  );
}

/** What the provider's database says, apart from our own measurement: it counts words in answers it once collected. */
export function Database({ mentions, country, t, format, timeZone }: { mentions: Mention[]; country: string; t: T; format: Format; timeZone: string }) {
  if (!mentions.length) return null;
  const when = format.dateTime(new Date(Math.min(...mentions.map(({ at }) => at.getTime()))), { dateStyle: "medium", timeZone });
  return (
    <Panel variant="plain" title={t("analysis.database")} description={`${t("metrics.database_mentions.what")} ${t("analysis.databaseHelp", { when, country })}`}>
      <div className="grid gap-8" data-testid="database">
        {mentions.map((one) => {
          const [part, platform] = one.part.split(" ") as ["named" | "compared" | "sources" | "search_results", "google" | "chat_gpt"];
          return (
            <section key={one.part} className="grid gap-1">
              <h3 className="text-sm font-medium">{t(`analysis.parts.${part}`, { about: one.about, platform: t(`analysis.databases.${platform}`) })}</h3>
              {one.state === "found" ? <Ledger rows={one.rows.map(({ key, mentions: count }) => ({ key, label: <span className="[overflow-wrap:anywhere]">{key}</span>, value: format.number(count) }))} /> : <p className="text-sm text-text-secondary">{t(`analysis.partState.${one.state}`)}</p>}
            </section>
          );
        })}
      </div>
    </Panel>
  );
}
