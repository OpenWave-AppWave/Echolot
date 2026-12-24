import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Ledger } from "@/components/ledger";
import { LinkChip } from "@/components/link-chip";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import type { Joined } from "../content/steps";
import { rangeOf } from "../outside/checks";
import { pageNow, type SitePage } from "../page-now";
import { CardSheet } from "./card-sheet";
import { Changes } from "./changes";
import { Part } from "./check-sheet";
import { markOf } from "./mark";
import { PageFacts } from "./page-facts";

const ANSWERED = { yes: "success", partly: "warning", no: "danger" } as const;

/** What the audit knows of one page. `children`: the parts of other features, which stand before the long lists. */
export async function PageAbout({ siteId, page, joined, children }: { siteId: string; page: SitePage; joined: Joined; children: ReactNode }) {
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(pageNow(siteId, page, joined))]);
  if (!now) return null;
  const { about: { timeZone, language }, measured, isStudied, route, state, at, visit, remarks, phrases, google, questions, card, changes, looks } = now;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  /** The runs behind a part may differ, so each part says from when it is. */
  const asOf = (...dates: (Date | null)[]) => { const days = [...new Set(dates.flatMap((one) => (one ? [day(one)] : [])))]; return days.length ? t("questions.asOf", { when: format.list(days) }) : undefined; };
  const none = (text: string) => <p className="text-sm text-text-secondary">{text}</p>;
  return (
    <>
      <p className="min-w-0"><LinkChip href={page.url} newTab={t("register.newTab")}>{page.url}</LinkChip></p>
      <Part title={t("page.remarks")} help={asOf(at.access, at.content, at.outside)}>
        {remarks.length ? (
          <ul className="grid gap-2 text-sm">
            {remarks.map((one) => (
              <li key={one.code} className="flex items-start gap-2">
                <Badge variant={markOf(one)}>{t(`audit.state.${one.state}`)}</Badge>
                <Link href={`/sites/${siteId}?check=${one.code}`} className="min-w-0 underline underline-offset-4">{t(`audit.checks.${one.code}.name`)}</Link>
              </li>
            ))}
          </ul>
        ) : none(t(state === "read" ? "page.noRemarks" : state === "apart" ? "page.fewChecks" : `page.${state}`))}
      </Part>
      <Part title={t("page.answers")} help={asOf(at.content)}>
        {questions.here.length ? (
          <ul className="grid gap-2 text-sm [overflow-wrap:anywhere]">
            {questions.here.map(({ id, question, state }) => (
              <li key={id} className="flex items-start gap-2">
                <Badge variant={ANSWERED[state!]}>{t(`audit.questions.${state!}`)}</Badge>
                <Link href={`/sites/${siteId}/questions?topic=${id}`} lang={language ?? undefined} className="min-w-0 underline underline-offset-4">{question}</Link>
              </li>
            ))}
          </ul>
        ) : none(questions.state === "new" || questions.state === "failed" ? t(`page.${questions.state}`) : !questions.checked ? t("page.noneHeld") : t(questions.state === "read" ? "page.notBest" : "page.notHeld", { count: questions.checked }))}
      </Part>
      <Part title={t("metrics.page_in_google.name")} help={[asOf(google?.at ?? at.outside), t("metrics.page_in_google.what")].filter(Boolean).join(" ")}>
        {google ? (
          <>
            <p className="text-sm">{t("page.googleIn", { count: google.places.length, read: google.read })}</p>
            {google.places.length > 0 && <Ledger rows={google.places.map(({ phrase, rank }) => ({ key: phrase, label: <span lang={language ?? undefined} className="[overflow-wrap:anywhere]">{phrase}</span>, value: t(`audit.range.${rangeOf(rank)}`) }))} />}
          </>
        ) : none(t(phrases === null ? "page.new" : phrases ? "page.phrasesUnread" : "audit.phrase.none"))}
      </Part>
      {children}
      <Part title={t("page.closed")}>
        <Facts items={(["index", "clicks", "bots"] as const).map((key) => ({ key, label: t(`page.${key}`), value: t(key === "bots" ? "page.needsLogs" : "page.needsConsole") }))} />
      </Part>
      <Part title={t("audit.changesTitle")} help={asOf(looks.at)}>
        {changes.length ? <Changes changes={changes} timeZone={timeZone} language={language} /> : none(t(!isStudied ? "page.notWatched" : looks.count > 1 ? "page.noChanges" : looks.count ? "page.readOnce" : state === "failed" ? "page.failed" : "page.new"))}
      </Part>
      <Part title={t("page.read")} help={asOf(at.access)}>
        {route && measured ? <>{state === "failed" && none(t("page.failed"))}<PageFacts route={route} measured={measured} isCarded={!!card} language={language} /></> : (
          <>
            {none(t(state === "new" ? "page.new" : "page.notRead"))}
            {visit && <p className="text-sm">{t("audit.pageSheet.answer")}: {visit.status === null ? t("audit.noData") : t("audit.answeredWith", { status: `${visit.status}` })}</p>}
          </>
        )}
      </Part>
      {card && <><p className="text-xs text-muted-foreground">{t("page.card")} {asOf(at.content)}</p><CardSheet siteId={siteId} page={card} isOurs language={card.reading!.language ?? language} /></>}
    </>
  );
}
