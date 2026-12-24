import { useFormatter, useTranslations } from "next-intl";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import { type Judged, ELEMENTS } from "../content/card";
import type { CitedPage, ContentPage } from "../content/material";
import type { READ_CRITERIA } from "../content/prompt";
import { Part } from "./check-sheet";
import { CorrectPoints } from "./correct-points";

const MARK = { 0: "danger", 1: "warning", 2: "success" } as const;
const ELEMENT = { present: "success", broken: "warning", missing: "danger" } as const;

/** One page as it can be cited: every criterion with the sentences behind its points. All sentences are a stranger's text. */
export function CardSheet({ siteId, page, isOurs, language }: { siteId: string; page: ContentPage | CitedPage; /** Only our own pages get a person's points. */ isOurs: boolean; language: string | null }) {
  const [t, format] = [useTranslations("audit"), useFormatter()];
  const reading = page.reading!;
  const { card, lighthouse } = page;
  const said = (text: string) => <q lang={language ?? undefined}>{text}</q>;
  const text = (value: string | null) => (value ? <span lang={language ?? undefined}>{value}</span> : t("nothing"));
  const has = (one: typeof reading.titleHas) => (one ? t("card.has", { length: one.length, service: t(one.service ? "yes" : "no"), city: t(one.city ? "yes" : "no"), number: t(one.number ? "yes" : "no") }) : null);
  const elements = ELEMENTS.map((key) => reading.elements.find((one) => one.key === key) ?? card?.read?.elements.find((one) => one.key === key) ?? { key, state: null, quote: null });
  const failed = [...new Map((lighthouse?.values ?? []).flatMap((one) => one.failed.map((audit) => [audit.id, audit] as const))).values()];
  const seconds = (value: number | null | undefined) => (value == null ? t("noData") : t("card.seconds", { value: format.number(value / 1000, { maximumFractionDigits: 1 }) }));
  const middle = lighthouse?.values.find(({ performance }) => performance === lighthouse.performance);
  return (
    <>
      <Part title={t("card.sum")}>
        {card ? (
          <>
            <p className="text-sm">{t("card.points", { points: card.card.points, all: card.card.judged * 2 })}, {t("card.judged", { count: card.card.judged, all: 12 })}.</p>
            {!card.read && <p className="text-sm text-text-secondary">{t("card.unread")}</p>}
            <ul className="grid" data-testid="criteria">{card.card.criteria.map((one) => <Criterion key={one.key} one={one} said={said} correct={isOurs && one.proposed && card.read ? <CorrectPoints siteId={siteId} cardId={card.id} criterion={one.key as (typeof READ_CRITERIA)[number]} points={one.points} corrected={!!one.corrected} /> : null} />)}</ul>
          </>
        ) : <p className="text-sm text-text-secondary">{t("card.noText")}</p>}
      </Part>
      <Part title={t("card.elements")}>
        <ul className="grid gap-3 text-sm" data-testid="elements">
          {elements.map(({ key, state, quote }) => (
            <li key={key} className="grid gap-1 [overflow-wrap:anywhere]">
              <span className="flex flex-wrap items-center gap-2"><Badge variant={state ? ELEMENT[state] : "neutral"}>{t(state ? `elementStates.${state}` : "state.unknown")}</Badge>{t(`elements.${key}`)}{!reading.elements.some((one) => one.key === key) && state && <span className="text-xs text-muted-foreground">{t("card.byModel")}</span>}</span>
              {quote && <span className="text-text-secondary">{said(quote)}</span>}
            </li>
          ))}
        </ul>
      </Part>
      <Part title={t("card.page")}>
        <Facts
          items={[
            ...(card?.goal ? [{ key: "goal", label: t("card.goal"), value: text(card.goal), wide: true }] : []),
            { key: "title", label: t("pageSheet.title"), value: <>{text(reading.title)}{has(reading.titleHas) && <span className="block text-xs text-muted-foreground">{has(reading.titleHas)}</span>}</>, wide: true },
            { key: "description", label: t("pageSheet.description"), value: <>{text(reading.description)}{has(reading.descriptionHas) && <span className="block text-xs text-muted-foreground">{has(reading.descriptionHas)}</span>}</>, wide: true },
            { key: "words", label: t("compare.length"), value: format.number(reading.words) },
            { key: "types", label: t("pageSheet.types"), value: reading.data.types.join(", ") || t("nothing"), wide: true },
            ...(isOurs ? [
              { key: "facts", label: t("card.factsHere"), value: format.number(reading.facts.here.length) },
              { key: "missing", label: t("card.factsMissing"), value: reading.facts.missing.count ? <ul className="grid gap-1" lang={language ?? undefined}>{reading.facts.missing.examples.map(({ id, value }) => <li key={id}>{value}</li>)}</ul> : t("nothing"), wide: true },
            ] : []),
          ]}
        />
      </Part>
      <Part title={t("card.phone")}>
        {lighthouse ? (
          <>
            <Facts
              items={[
                { key: "performance", label: t("card.performance"), value: lighthouse.performance === null ? t("noData") : t("card.points", { points: lighthouse.performance, all: 100 }) },
                { key: "accessibility", label: t("card.accessibility"), value: lighthouse.accessibility === null ? t("noData") : t("card.points", { points: lighthouse.accessibility, all: 100 }) },
                { key: "lcp", label: t("card.lcp"), value: seconds(middle?.lcp) },
                { key: "cls", label: t("card.cls"), value: middle?.cls == null ? t("noData") : format.number(middle.cls, { maximumFractionDigits: 3 }) },
                { key: "times", label: t("card.measurements"), value: t("card.versions", { count: lighthouse.times, versions: lighthouse.versions.join(", ") }), wide: true },
              ]}
            />
            {failed.length > 0 && (
              <ul className="grid gap-2 text-sm">
                {failed.map(({ id, title, count, examples }) => (
                  <li key={id} className="grid gap-1 [overflow-wrap:anywhere]"><span lang="en">{title}</span>{count > 0 && <span className="text-xs text-muted-foreground">{t("card.places", { count })}{examples[0] && <>: <code>{examples[0]}</code></>}</span>}</li>
                ))}
              </ul>
            )}
          </>
        ) : <p className="text-sm text-text-secondary">{t("card.notMeasured")}</p>}
      </Part>
    </>
  );
}

function Criterion({ one: { key, points, good, bad, why, corrected }, said, correct }: { one: Judged; said: (text: string) => React.ReactNode; correct: React.ReactNode }) {
  const t = useTranslations("audit");
  return (
    <li className="grid gap-1.5 border-b border-border py-3 text-sm [overflow-wrap:anywhere]">
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={points === null ? "neutral" : MARK[points]}>{points === null ? t("card.notJudged") : t("card.points", { points, all: 2 })}</Badge>
        <span className="font-medium">{t(`criteria.${key}`)}</span>
      </span>
      {good && <span><span className="text-muted-foreground">{t("card.good")}</span> {said(good)}</span>}
      {bad && <span><span className="text-muted-foreground">{t("card.bad")}</span> {said(bad)}</span>}
      {why && <span className="text-text-secondary">{t(`why.${why as "no_faq"}`)}</span>}
      {corrected && <span className="text-xs text-muted-foreground">{t("card.corrected")}</span>}
      {correct}
    </li>
  );
}
